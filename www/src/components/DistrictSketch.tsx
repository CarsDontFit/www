import { useId, useMemo } from 'react'
import type { Position } from 'geojson'
import { COLOR_RAMP, colorFor, evenStops } from '../lib/colors'
import { kindOf, polygonsUrl, STATE_FIPS } from '../lib/juris'
import { useRail } from '../lib/transit'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { useJson } from '../lib/useJson'
import { useFocus } from '../pages/shared'

/** `tract_cf_<state>.json` (`hhvs tract-shares`). */
interface TractCf {
  year: number
  /** geoid → [households, car-free households]. */
  tracts: Record<string, [number, number]>
}

/** Tracts with fewer households than this are left unfilled, as on the map: their shares are mostly noise. */
const MIN_HH = 100

/** More stations than this and their names would pile up: dots only. */
const LABELED = 4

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
 * A small static map of one district (or other region): its Census tracts colored by the share of
 * households without a car (the map's scale), among its neighbors, with rail lines and stations.
 * SVG, for the top of a page; the interactive map is further down.
 */
export default function DistrictSketch({ jkey, href }: { jkey: string; href?: string }) {
  const clipId = useId()
  const { feature } = useFocus(jkey)
  const { features } = usePolygons(polygonsUrl(kindOf(jkey)))
  const { features: tracts } = usePolygons(`/data/tract_${STATE_FIPS}_2024.json`)
  const cf = useJson<TractCf>(`/data/tract_cf_${STATE_FIPS}.json`)
  const rail = useRail()
  // The map's tract scale: even, from the 2nd to the 98th percentile.
  const stops = useMemo(() => {
    if (!cf) return null
    const vals = Object.values(cf.tracts).filter(([hh]) => hh >= MIN_HH).map(([hh, n]) => n / hh).sort((a, b) => a - b)
    const at = (q: number) => vals[Math.round(q * (vals.length - 1))]
    return evenStops(at(0.02), at(0.98))
  }, [cf])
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
  const focusBox = boxOf(feature)
  const fill = (id: string | number) => {
    const t = cf?.tracts[String(id)]
    if (!t || !stops || t[0] < MIN_HH) return undefined
    const [r, g, b] = colorFor(t[1] / t[0], stops, true)
    return `rgb(${r},${g},${b})`
  }
  const shaded = (tracts ?? []).filter((f) => overlaps(boxOf(f), focusBox))
  const lines = (rail?.lines ?? []).filter((l) => l.path.some(inFrame))
  const stations = (rail?.stations ?? []).filter((s) => s.in.includes(jkey))
  const svg = (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of the district">
      <defs><clipPath id={clipId}><path d={path(feature)} /></clipPath></defs>
      {neighbors.map((f) => <path key={f.id} d={path(f)} className="ds-neighbor" />)}
      <path d={path(feature)} className="ds-focus" />
      <g clipPath={`url(#${clipId})`} className="ds-tracts">
        {shaded.map((f) => <path key={f.id} d={path(f)} fill={fill(f.id)} />)}
      </g>
      <path d={path(feature)} className="ds-focus-outline" />
      {lines.map((l, i) => <polyline key={i} points={l.path.map(px).join(' ')} className={`ds-line ds-${l.kind}`} />)}
      {stations.map((s) => {
        const [x, y] = px(s.at).split(',').map(Number)
        return (
          <g key={s.name} className="ds-station">
            <circle cx={x} cy={y} r={stations.length > LABELED ? 2.4 : 3.2} />
            {stations.length <= LABELED ? <text x={x + 5} y={y + 3.5}>{s.name}</text> : <title>{s.name}</title>}
          </g>
        )
      })}
      {stops && (
        <g className="ds-legend" transform={`translate(6,${H - 16})`}>
          <title>Households with no car, by Census tract (ACS {cf?.year})</title>
          <rect className="ds-legend-bg" x={-4} y={-4} width={COLOR_RAMP.length * 9 + 46} height={21} rx={3} />
          {COLOR_RAMP.map(([r, g, b], i) => <rect key={i} x={i * 9} y={0} width={9} height={5} fill={`rgb(${r},${g},${b})`} />)}
          <text x={0} y={13}>{Math.round(stops[0] * 100)}%</text>
          <text x={COLOR_RAMP.length * 9} y={13} textAnchor="end">{Math.round(stops.at(-1)! * 100)}%</text>
          <text x={COLOR_RAMP.length * 9 + 4} y={5}>car-free</text>
        </g>
      )}
    </svg>
  )
  return href ? <a className="district-sketch" href={href}>{svg}</a> : <div className="district-sketch">{svg}</div>
}
