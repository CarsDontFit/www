import { useMemo } from 'react'
import type { Position } from 'geojson'
import { kindOf, polygonsUrl } from '../lib/juris'
import { useRail } from '../lib/transit'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { useFocus } from '../pages/shared'

const { cos, max, min, PI } = Math
const W = 220
const H = 150
const PAD = 0.06

type Box = [number, number, number, number]

function rings(f: PolygonFeature): Position[][] {
  const g = f.geometry
  return g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []
}

function boxOf(f: PolygonFeature): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const r of rings(f)) for (const [x, y] of r) {
    x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y)
  }
  return [x0, y0, x1, y1]
}

const overlaps = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/**
 * A small static map of one district (or other region): its outline among its neighbors, with rail
 * lines and stations. Cheap SVG, for the top of a page; the interactive map is further down.
 */
export default function DistrictSketch({ jkey, href }: { jkey: string; href?: string }) {
  const { feature } = useFocus(jkey)
  const { features } = usePolygons(polygonsUrl(kindOf(jkey)))
  const rail = useRail()
  const view = useMemo(() => {
    if (!feature) return null
    const [x0, y0, x1, y1] = boxOf(feature)
    const k = cos(((y0 + y1) / 2) * PI / 180)
    // Fit the district's box (x scaled by cos(lat)) into W×H, with padding.
    const s = min(W * (1 - 2 * PAD) / ((x1 - x0) * k), H * (1 - 2 * PAD) / (y1 - y0))
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
    const px = ([x, y]: Position) => `${(W / 2 + (x - cx) * k * s).toFixed(1)},${(H / 2 - (y - cy) * s).toFixed(1)}`
    const frame: Box = [cx - W / 2 / k / s, cy - H / 2 / s, cx + W / 2 / k / s, cy + H / 2 / s]
    const path = (f: PolygonFeature) => rings(f).map((r) => `M${r.map(px).join('L')}Z`).join('')
    return { px, frame, path }
  }, [feature])
  if (!feature || !view) return <div className="district-sketch pending" />
  const { px, frame, path } = view
  const inFrame = ([x, y]: Position) => x >= frame[0] && x <= frame[2] && y >= frame[1] && y <= frame[3]
  const neighbors = (features ?? []).filter((f) => f.id !== feature.id && overlaps(boxOf(f), frame))
  const lines = (rail?.lines ?? []).filter((l) => l.path.some(inFrame))
  const stations = (rail?.stations ?? []).filter((s) => s.in.includes(jkey))
  const svg = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of the district">
      {neighbors.map((f) => <path key={f.id} d={path(f)} className="ds-neighbor" />)}
      <path d={path(feature)} className="ds-focus" />
      {lines.map((l, i) => <polyline key={i} points={l.path.map(px).join(' ')} className={`ds-line ds-${l.kind}`} />)}
      {stations.map((s) => {
        const [x, y] = px(s.at).split(',').map(Number)
        return (
          <g key={s.name} className="ds-station">
            <circle cx={x} cy={y} r={3.2} />
            <text x={x + 5} y={y + 3.5}>{s.name}</text>
          </g>
        )
      })}
    </svg>
  )
  return href ? <a className="district-sketch" href={href}>{svg}</a> : <div className="district-sketch">{svg}</div>
}
