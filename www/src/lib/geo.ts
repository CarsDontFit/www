import type { Feature, Geometry, Polygon, Position } from 'geojson'

export type BBox = [number, number, number, number]
const bboxes = new WeakMap<Feature, BBox>()

function outerRings(g: Geometry): Position[][] {
  if (g.type === 'Polygon') return [g.coordinates[0]]
  if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p[0])
  return []
}

/** [minLon, minLat, maxLon, maxLat] of `f`'s outer rings (cached per feature). */
export function bboxOf(f: Feature): BBox {
  let b = bboxes.get(f)
  if (b) return b
  b = [Infinity, Infinity, -Infinity, -Infinity]
  for (const ring of outerRings(f.geometry)) {
    for (const [x, y] of ring) {
      if (x < b[0]) b[0] = x
      if (y < b[1]) b[1] = y
      if (x > b[2]) b[2] = x
      if (y > b[3]) b[3] = y
    }
  }
  bboxes.set(f, b)
  return b
}

function inRing(x: number, y: number, ring: Position[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Point-in-(Multi)Polygon, honoring holes; bbox-prechecked (cached per feature). */
export function containsPoint(f: Feature, x: number, y: number): boolean {
  const b = bboxOf(f)
  if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false
  const g = f.geometry
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
  return polys.some(([outer, ...holes]) => inRing(x, y, outer) && !holes.some((h) => inRing(x, y, h)))
}

export function findContaining<F extends Feature>(features: F[] | null | undefined, x: number, y: number): F | null {
  return features?.find((f) => containsPoint(f, x, y)) ?? null
}

const interiors = new WeakMap<Feature, [number, number]>()

/** A point well inside `f`'s largest part, for a label (cached per feature):
 *  of a grid over it, the one farthest from any vertex. */
export function interiorPoint(f: Feature): [number, number] | null {
  const hit = interiors.get(f)
  if (hit) return hit
  const ring = outerRings(f.geometry).reduce<Position[]>((a, b) => (b.length > a.length ? b : a), [])
  if (ring.length < 4) return null
  const xs = ring.map(([x]) => x)
  const ys = ring.map(([, y]) => y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const N = 14
  let best: [number, number] | null = null
  let bestD = 0
  for (let i = 1; i < N; i++) {
    for (let j = 1; j < N; j++) {
      const x = x0 + ((x1 - x0) * i) / N
      const y = y0 + ((y1 - y0) * j) / N
      if (!inRing(x, y, ring)) continue
      const d = ring.reduce((m, [a, b]) => Math.min(m, (a - x) ** 2 + (b - y) ** 2), Infinity)
      if (d > bestD) [best, bestD] = [[x, y], d]
    }
  }
  if (best) interiors.set(f, best)
  return best
}

/** A world-covering polygon with `f`'s outer rings as holes: filling it
 *  dims everything *outside* `f`. */
export function inverseMask(f: Feature): Feature<Polygon> {
  const world: Position[] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [world, ...outerRings(f.geometry)] },
  }
}
