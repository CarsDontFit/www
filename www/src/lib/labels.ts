import type { WebMercatorViewport } from '@deck.gl/core'
import type { Position } from 'geojson'
import { bboxOf } from './geo'
import type { PolygonFeature } from './usePolygons'

/** Screen rectangle, in pixels. */
export interface Rect { x: number; y: number; w: number; h: number }

/** A region to label, with the sizes its label can take, largest first. */
export interface LabelSpec {
  id: string
  feature: PolygonFeature
  sizes: { w: number; h: number }[]
}

export interface PlacedLabel {
  id: string
  /** Index into `sizes`. */
  size: number
  at: [lon: number, lat: number]
}

const GRID = 16
/** Candidate spots tried per size, roomiest first. */
const TRIES = 40
/** How far in from a label's edges (as a share of its size) the points that must be inside its region are. A
 *  label's padding and corners can overhang the border. */
const INSET = 0.1

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function ringsOf(f: PolygonFeature): Position[][] {
  const g = f.geometry
  return g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []
}

/** Even-odd over all rings, so holes and separate parts both work. */
function inside(rings: number[][][], x: number, y: number): boolean {
  let hit = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]
      const [xj, yj] = ring[j]
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
    }
  }
  return hit
}

/** Distance to the nearest edge, squared. */
function edgeDist2(rings: number[][][], x: number, y: number): number {
  let best = Infinity
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j]
      const dx = ring[i][0] - ax, dy = ring[i][1] - ay
      const len2 = dx * dx + dy * dy
      const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0
      best = Math.min(best, (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2)
    }
  }
  return best
}

/**
 * Where each region's label goes: the roomiest spot in the part of it that's
 * in view, clear of `obstacles` (the panel, the legend) and earlier labels, at
 * the largest size that fits (nearly) inside the region. The smallest size may stick
 * out of its region. Regions too small for that get none.
 */
export function placeLabels(specs: LabelSpec[], vp: WebMercatorViewport, obstacles: Rect[]): PlacedLabel[] {
  const placed: PlacedLabel[] = []
  const taken = [...obstacles]
  for (const { id, feature, sizes } of specs) {
    const least = sizes.at(-1)!
    const [w, s, e, n] = bboxOf(feature)
    const corners = [[w, s], [w, n], [e, s], [e, n]].map((c) => vp.project(c))
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1])
    if (Math.max(...xs) - Math.min(...xs) < least.w * 0.8 || Math.max(...ys) - Math.min(...ys) < least.h) continue
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(vp.width, Math.max(...xs))
    const y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(vp.height, Math.max(...ys))
    if (x1 - x0 < least.w / 2 || y1 - y0 < least.h / 2) continue

    const rings = ringsOf(feature).map((r) => r.map((p) => vp.project([p[0], p[1]])))
    const spots: { x: number; y: number; room: number }[] = []
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const x = x0 + (x1 - x0) * (i + 0.5) / GRID, y = y0 + (y1 - y0) * (j + 0.5) / GRID
        if (!inside(rings, x, y)) continue
        const room = Math.min(Math.sqrt(edgeDist2(rings, x, y)), x, vp.width - x, y, vp.height - y)
        spots.push({ x, y, room })
      }
    }
    spots.sort((a, b) => b.room - a.room)

    const fit = (size: { w: number; h: number }, last: boolean) => spots.slice(0, last ? spots.length : TRIES).find(({ x, y }) => {
      const r = { x: x - size.w / 2, y: y - size.h / 2, w: size.w, h: size.h }
      if (r.x < 2 || r.y < 2 || r.x + r.w > vp.width - 2 || r.y + r.h > vp.height - 2) return false
      if (taken.some((t) => overlaps(r, t))) return false
      return last || [INSET, 0.5, 1 - INSET].every((u) => [INSET, 1 - INSET].every((v) =>
        inside(rings, r.x + u * r.w, r.y + v * r.h)))
    })
    for (const [i, size] of sizes.entries()) {
      const spot = fit(size, i === sizes.length - 1)
      if (!spot) continue
      taken.push({ x: spot.x - size.w / 2, y: spot.y - size.h / 2, w: size.w, h: size.h })
      const [lon, lat] = vp.unproject([spot.x, spot.y])
      placed.push({ id, size: i, at: [lon, lat] })
      break
    }
  }
  return placed
}
