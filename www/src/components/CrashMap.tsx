import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { GeoJsonLayer, ScatterplotLayer } from '@deck.gl/layers'
import { WebMercatorViewport, type PickingInfo } from '@deck.gl/core'
import { useQuery } from '@tanstack/react-query'
import { basemapLayer, isDarkTheme, MapAttribution } from '../lib/basemap'
import { bboxOf, containsPoint, inverseMask } from '../lib/geo'
import { useCrashes } from '../lib/crashes'
import { useFocusToZoom } from '../lib/useFocusToZoom'
import { NO_HOVER, useMediaQuery } from '../lib/useMediaQuery'
import {
  dotScale, levelFor, refCount, requestRect, S2_EDGE_M, tierOf, useCrashCells,
  type CrashCell, type Rect, type Tier,
} from '../lib/crashCells'
import { useFocus } from '../pages/shared'
import { fmt } from './CounterGrid'
import { crashMapUrl } from './CrashSection'

const { max } = Math

type Rgb = [number, number, number]
/** crashes.hccs.dev's palette. */
const TIER_COLOR: Record<Tier, Rgb> = { fatal: [215, 30, 30], injury: [245, 150, 20], pdo: [230, 208, 95] }
const TIER_RANK: Record<Tier, number> = { pdo: 0, injury: 1, fatal: 2 }
const TIER_LABEL: Record<Tier, string> = { fatal: 'A death', injury: 'An injury', pdo: 'Property damage only' }
const SELECTED_INK: Rgb = [255, 225, 60]

interface View { longitude: number; latitude: number; zoom: number }

/** "780 ft", "0.3 mi". */
function distance(m: number): string {
  const mi = m / 1609.344
  if (mi >= 0.25) return `${mi.toFixed(1)} mi`
  const ft = m * 3.28084
  return `${Math.round(ft / (ft < 200 ? 10 : 50)) * (ft < 200 ? 10 : 50)} ft`
}

/** "MIDDLESEX COUNTY 602 II" → "Middlesex County 602 II": route numbers, abbreviations ("N.J.") and Roman numerals stay as they are. */
function street(s: string): string {
  return s.split(/\s+/).map((w) => /\d|\.|^(US|NJ|CR|SR|I|II|III|IV|V|VI)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()).join(' ')
}

/** The service's years, from its manifest. Years after `finalThrough` are
 *  preliminary: NJDOT still revises them (late reports, reclassified deaths). */
function useCrashYears(): { span: [number, number]; finalThrough: number } | null {
  const { data } = useQuery({
    queryKey: ['crash-cells-manifest'],
    queryFn: async ({ signal }) => {
      const r = await fetch('https://crashes-cells.hccs.dev/v1/manifest', { signal })
      if (!r.ok) throw new Error(`crash manifest: HTTP ${r.status}`)
      const m = await r.json() as { year_range: [number, number]; final_through: number }
      return { span: m.year_range, finalThrough: m.final_through }
    },
    staleTime: Infinity,
    retry: 2,
  })
  return data ?? null
}

/** "2021–2025", "2023". */
const yearSpan = ([y0, y1]: [number, number]) => y0 === y1 ? `${y0}` : `${y0}–${y1}`

function CellTip({ c, years }: { c: CrashCell; years: [number, number] }) {
  const inj = c.pedInj + c.otherInj
  const where = c.muni?.replace(/\s+(Borough|Township|Town|Village)$/i, '')
  return (
    <>
      {c.street && <strong>{street(c.street)}{c.cross && <> @ {street(c.cross)}</>}</strong>}
      {where && <div>{where}{c.county && `, ${c.county} County`}</div>}
      <div>{fmt(c.total)} crash{c.total === 1 ? '' : 'es'}, {years[0] === years[1] ? years[0] : `${years[0]}–${years[1]}`}</div>
      {c.fatal > 0 && (
        <div className="tip-fatal">
          {fmt(c.fatal)} fatal: {fmt(c.killed)} killed{c.killedPed > 0 && `, ${fmt(c.killedPed)} walking`}
          {c.fatalYears?.length ? ` (${c.fatalYears.join(', ')})` : ''}
        </div>
      )}
      {inj > 0 && <div className="tip-injury">{fmt(inj)} with injuries{c.pedInj > 0 && `, ${fmt(c.pedInj)} to someone walking or biking`}</div>}
      {c.pdo > 0 && <div>{fmt(c.pdo)} property damage only</div>}
    </>
  )
}

/** Every reported crash in and around a place, from crashes.hccs.dev's crash
 *  cells: a dot per small square of the map, sized by its crashes and colored
 *  by the worst of them. Outside the place, dots are faint. */
export default function CrashMap({ jkey }: { jkey: string }) {
  const { feature } = useFocus(jkey)
  const stats = useCrashes()
  const manifest = useCrashYears()
  const [picked, setPicked] = useState<[number, number] | null>(null)
  const years = picked ?? (stats?.years as [number, number] | undefined) ?? null
  const isDark = isDarkTheme()
  const noHover = useMediaQuery(NO_HOVER)

  const canvasRef = useRef<HTMLDivElement>(null)
  const { focused, hint, scrollingPast } = useFocusToZoom(canvasRef)
  const [size, setSize] = useState<[number, number] | null>(null)
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize(el.offsetWidth > 0 && el.offsetHeight > 0 ? [el.offsetWidth, el.offsetHeight] : null))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Frame the place until the camera is moved by hand.
  const [view, setView] = useState<View | null>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (!feature || !size || moved.current) return
    const b = bboxOf(feature)
    const fit = new WebMercatorViewport({ width: size[0], height: size[1] }).fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 20, left: 20, right: 20, bottom: 36 } })
    setView({ longitude: fit.longitude, latitude: fit.latitude, zoom: fit.zoom })
  }, [feature, size])

  // Ask for cells once the camera settles.
  const [settled, setSettled] = useState<View | null>(null)
  useEffect(() => {
    const t = setTimeout(() => setSettled(view), 250)
    return () => clearTimeout(t)
  }, [view])
  const level = settled ? levelFor(settled.zoom, settled.latitude) : 14
  const rect = useMemo<Rect | null>(() => {
    if (!settled || !size) return null
    const b = new WebMercatorViewport({ width: size[0], height: size[1], ...settled }).getBounds() as Rect
    return requestRect(b, level)
  }, [settled, size, level])
  const { data, isFetching, error, refetch } = useCrashCells(level, years ?? [0, 0], years && rect)

  const { cells, ref } = useMemo(() => {
    const all = data?.cells ?? []
    const inside = new Set(feature ? all.filter((c) => containsPoint(feature, c.lon, c.lat)).map((c) => c.id) : [])
    // Worst on top; within a tier, small dots over big ones.
    const sorted = [...all].sort((a, b) => TIER_RANK[tierOf(a)] - TIER_RANK[tierOf(b)] || b.total - a.total)
    const ref = refCount(inside.size ? all.filter((c) => inside.has(c.id)) : all)
    return { cells: sorted.map((c) => ({ ...c, inside: inside.has(c.id) })), ref }
  }, [data, feature])
  const edge = S2_EDGE_M[data?.level ?? level]

  const [tip, setTip] = useState<{ x: number; y: number; c: CrashCell } | null>(null)
  // A tooltip is about a dot under the cursor: new cells, or a moved camera, leave it stale.
  useEffect(() => setTip(null), [cells])
  const onHover = useCallback((info: PickingInfo) => {
    setTip(info.object ? { x: info.x, y: info.y, c: info.object as CrashCell } : null)
  }, [])

  const layers = useMemo(() => {
    const shade: Rgb = isDark ? [14, 16, 26] : [255, 255, 255]
    return [
      basemapLayer(isDark),
      feature && new GeoJsonLayer({ id: 'outside', data: [inverseMask(feature)], filled: true, stroked: false, getFillColor: [...shade, 130] }),
      new ScatterplotLayer<CrashCell & { inside: boolean }>({
        id: 'crash-cells',
        data: cells,
        getPosition: (c) => [c.lon, c.lat],
        radiusUnits: 'meters',
        getRadius: (c) => edge * 0.62 * dotScale(c.total, ref),
        radiusMinPixels: 1.2,
        radiusMaxPixels: 40,
        getFillColor: (c) => [...TIER_COLOR[tierOf(c)], c.inside ? 215 : 60],
        stroked: true,
        lineWidthUnits: 'pixels',
        getLineWidth: (c) => (c.inside ? 0.6 : 0),
        getLineColor: isDark ? [0, 0, 0, 160] : [70, 45, 0, 140],
        pickable: true,
        autoHighlight: true,
        highlightColor: isDark ? [255, 255, 255, 120] : [0, 0, 0, 90],
        updateTriggers: { getRadius: [edge, ref], getLineColor: [isDark] },
      }),
      feature && !isDark && new GeoJsonLayer({ id: 'place-casing', data: [feature], filled: false, stroked: true, getLineColor: [40, 40, 40, 200], lineWidthUnits: 'pixels', getLineWidth: 6 }),
      feature && new GeoJsonLayer({ id: 'place', data: [feature], filled: false, stroked: true, getLineColor: [...SELECTED_INK, 255], lineWidthUnits: 'pixels', getLineWidth: 3 }),
    ]
  }, [isDark, feature, cells, edge, ref])

  const shownYears = data?.years ?? years
  const span = manifest?.span
  const finalThrough = manifest?.finalThrough
  const yearOptions = span ? Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i) : []
  const yearLabel = (y: number) => finalThrough !== undefined && y > finalThrough ? `${y} (prelim.)` : `${y}`
  const prelim: [number, number] | null = shownYears && finalThrough !== undefined && shownYears[1] > finalThrough
    ? [max(shownYears[0], finalThrough + 1), shownYears[1]]
    : null
  const link = crashMapUrl(feature ? bboxOf(feature) : undefined, size?.[0])
  return (
    <div className="crash-map">
      <div className="crash-map-head">
        <strong>Every crash here</strong>
        {years && yearOptions.length > 0 && (
          <span className="crash-years">
            <select aria-label="From" value={years[0]} onChange={(e) => setPicked([+e.target.value, max(+e.target.value, years[1])])}>
              {yearOptions.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}
            </select>
            –
            <select aria-label="To" value={years[1]} onChange={(e) => setPicked([Math.min(years[0], +e.target.value), +e.target.value])}>
              {yearOptions.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}
            </select>
          </span>
        )}
        <a href={link} target="_blank" rel="noreferrer">Open on crashes.hccs.dev</a>
      </div>
      <div className={`map-canvas crash-canvas ${focused ? 'focused' : ''}`} ref={canvasRef}>
        {view && (
          <DeckGL
            viewState={view}
            controller={{ dragRotate: false, touchRotate: false }}
            layers={layers}
            onHover={onHover}
            pickingRadius={4}
            onViewStateChange={({ viewState, interactionState }) => {
              if (scrollingPast()) return
              const vs = viewState as View
              if (interactionState.isDragging || interactionState.isZooming || interactionState.isPanning) {
                moved.current = true
                setTip(null)
              }
              setView({ longitude: vs.longitude, latitude: vs.latitude, zoom: vs.zoom })
            }}
          />
        )}
        {!data && !error && <div className="map-loading">Loading crashes…</div>}
        {error && (
          <div className="crash-error">
            Couldn't load crashes from crashes.hccs.dev. <button onClick={() => refetch()}>Try again</button>
          </div>
        )}
        {data && isFetching && <div className="crash-updating">Updating…</div>}
        {tip && shownYears && (
          <div
            className="map-tip"
            style={tip.x > (size?.[0] ?? 0) - 280
              ? { right: (size?.[0] ?? 0) - tip.x + 14, top: tip.y + 14 }
              : { left: tip.x + 14, top: tip.y + 14 }}
          >
            <CellTip c={tip.c} years={shownYears} />
          </div>
        )}
        <div className={`map-hint ${hint ? 'on' : ''}`} role="status">
          {hint === 'focus' && (noHover ? 'Tap the map to move it with one finger' : 'Click the map to zoom by scrolling')}
          {hint === 'open' && !noHover && 'Scroll to zoom.'}
        </div>
        <MapAttribution />
      </div>
      {shownYears && (
        <div className="map-legend docked crash-legend">
          <div className="lg-title">
            Crashes, {yearSpan(shownYears)}{prelim && (prelim[0] === shownYears[0] ? ' (preliminary)' : ` (${yearSpan(prelim)} preliminary)`)}, with…
          </div>
          <ul className="lg-lines">
            {(['fatal', 'injury', 'pdo'] as Tier[]).map((t) => (
              <li key={t}>
                <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill={`rgb(${TIER_COLOR[t].join(',')})`} /></svg>
                {TIER_LABEL[t]}
              </li>
            ))}
          </ul>
          <div className="lg-note">
            Each dot: crashes in a square about {distance(edge)} wide; bigger is more. From police reports (NJDOT), via <a href="https://crashes.hccs.dev" target="_blank" rel="noreferrer">crashes.hccs.dev</a>.
          </div>
        </div>
      )}
    </div>
  )
}
