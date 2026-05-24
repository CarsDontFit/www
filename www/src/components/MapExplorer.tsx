import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { BitmapLayer, GeoJsonLayer } from '@deck.gl/layers'
import { TileLayer } from '@deck.gl/geo-layers'
import { WebMercatorViewport, type PickingInfo } from '@deck.gl/core'
import { stadiaTileUrl, useTouchPitch } from '@rdub/deck-map'
import { useUrlState } from 'use-prms'
import Toggle, { type ToggleOption } from './Toggle'
import { useParquet } from '../lib/useParquet'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { topLevelByGeoYear } from '../lib/transform'
import {
  releaseParam,
  levelParam,
  yearParam,
  stateParam,
  countyParam,
  mapMetricParam,
  mapLevelParam,
  llzParam,
  extrudeParam,
  DEFAULT_VIEWPORT,
  type MapMetric,
  type MapLevel,
} from '../lib/params'
import { yearsFor } from '../lib/years'
import {
  totalVehiclesFromBuckets,
  type B08201Row,
  type B01003Row,
  type Release,
  type GeoLevel,
} from '../lib/types'

const MAP_METRIC_OPTIONS: ToggleOption<MapMetric>[] = [
  { value: 'cf',   label: 'car-free', tooltip: '% of households with 0 vehicles' },
  { value: 'v4',   label: '4+ veh',   tooltip: '% of households with 4+ vehicles' },
  { value: 'pcap', label: 'cars/cap', tooltip: 'Total vehicles per capita' },
]

const MAP_LEVEL_OPTIONS: ToggleOption<MapLevel>[] = [
  { value: 'state',  label: 'State',  tooltip: '50 states + DC — a nationwide hook' },
  { value: 'county', label: 'County', tooltip: 'US counties (TIGER 2024)' },
  { value: 'cousub', label: 'MCD',    tooltip: 'Minor civil divisions for the selected state' },
  { value: 'place',  label: 'Place',  tooltip: 'Incorporated places + CDPs for the selected state' },
  { value: 'tract',  label: 'Tract',  tooltip: 'Census tracts for the selected state — finest grain' },
]

const MAP_DIM_OPTIONS: ToggleOption<boolean>[] = [
  { value: false, label: '2D', tooltip: 'Flat choropleth' },
  { value: true,  label: '3D', tooltip: 'Extrude each region by its value' },
]

/** Metres of extrusion at the top of the density scale (3D mode). */
const ELEVATION_SCALE = 45000

/**
 * Minimum households for a region to be mapped. Below this the ACS estimate
 * is dominated by sampling noise — e.g. special-use tracts of a dozen
 * households reading "100% car-free". In nationwide 2024 5Y tract data,
 * exact-100% values appear in every household band below 100 (and the
 * total-HH margin of error exceeds half the estimate); at >=100 they vanish.
 * Sub-threshold regions render unfilled, like zero-household tracts.
 */
const MIN_HOUSEHOLDS = 100

interface CountyMetric {
  cf: number       // rate, 0..1
  v4: number       // rate, 0..1
  pcap: number     // ratio, ~0..3
  cfHH: number     // # car-free households
  v4HH: number     // # households with 4+ vehicles
  totalVeh: number // total vehicles
  total: number    // # households
  name: string
}

/**
 * The count whose total a region's 3D extrusion *volume* should track —
 * height ∝ count / land-area. Color still shows the rate (see below).
 */
const COUNT_OF: Record<MapMetric, (m: CountyMetric) => number> = {
  cf:   (m) => m.cfHH,
  v4:   (m) => m.v4HH,
  pcap: (m) => m.totalVeh,
}

/** Legend label for the count a metric's 3D height encodes. */
const COUNT_LABEL: Record<MapMetric, string> = {
  cf:   'car-free households',
  v4:   '4+-vehicle households',
  pcap: 'vehicles',
}

// Red→green ramp (RdYlGn). Green is the project's "good" end — fewer
// household vehicles — so high car-free maps green, while high 4+veh /
// vehicles-per-person map red (see GREEN_IS_HIGH).
const COLOR_RAMP: readonly [number, number, number][] = [
  [215,  48,  39],  // red
  [252, 141,  89],  // orange
  [254, 224, 139],  // pale yellow
  [217, 239, 139],  // pale yellow-green
  [145, 207,  96],  // yellow-green
  [ 26, 152,  80],  // green
]

/** Whether the green end of the ramp is the metric's high value. */
const GREEN_IS_HIGH: Record<MapMetric, boolean> = {
  cf:   true,   // more car-free households → green
  v4:   false,  // more 4+-vehicle households → red
  pcap: false,  // more vehicles per person → red
}

/** CSS gradient for the legend bar, oriented lo→hi for the metric. */
function rampCss(greenHigh: boolean): string {
  const stops = greenHigh ? COLOR_RAMP : [...COLOR_RAMP].reverse()
  return `linear-gradient(to right, ${stops
    .map(([r, g, b]) => `rgb(${r},${g},${b})`)
    .join(', ')})`
}

/** Short legend titles per metric. */
const METRIC_LABEL: Record<MapMetric, string> = {
  cf:   '% car-free',
  v4:   '% with 4+ vehicles',
  pcap: 'vehicles / person',
}

/** Format a metric value for the legend / labels. */
function fmtMetric(metric: MapMetric, v: number): string {
  return metric === 'pcap' ? v.toFixed(2) : `${(v * 100).toFixed(0)}%`
}

/** Map a value within [lo,hi] onto COLOR_RAMP → RGBA. */
function colorFor(
  value: number,
  lo: number,
  hi: number,
  greenHigh: boolean,
): [number, number, number, number] {
  let t = hi > lo ? Math.max(0, Math.min(1, (value - lo) / (hi - lo))) : 0.5
  if (!greenHigh) t = 1 - t
  const seg = t * (COLOR_RAMP.length - 1)
  const i = Math.min(COLOR_RAMP.length - 2, Math.floor(seg))
  const f = seg - i
  const [r1, g1, b1] = COLOR_RAMP[i]
  const [r2, g2, b2] = COLOR_RAMP[i + 1]
  return [
    Math.round(r1 + (r2 - r1) * f),
    Math.round(g1 + (g2 - g1) * f),
    Math.round(b1 + (b2 - b1) * f),
    214,
  ]
}

/** Default map level when no `?ml=` override:
 *  - state selected → 'tract' (finest grain, the natural map default)
 *  - no state       → 'state'  (50-state national choropleth — the hook)
 */
function defaultMapLevel(_level: GeoLevel, stateFips: string): MapLevel {
  return stateFips ? 'tract' : 'state'
}

/** Compute parquet + polygon URLs for one (level, state, release). */
function urlsFor(mapLevel: MapLevel, stateFips: string, release: Release, needPop: boolean) {
  const rel = release.toLowerCase()
  if (mapLevel === 'cousub' || mapLevel === 'place' || mapLevel === 'tract') {
    return {
      polygons: `/data/${mapLevel}_${stateFips}_2024.json`,
      b08201:   `/data/b08201_${rel}_${mapLevel}_${stateFips}.parquet`,
      b01003:   needPop ? `/data/b01003_${rel}_${mapLevel}_${stateFips}.parquet` : '',
    }
  }
  // `state` and `county` are nationwide-coverage levels.
  return {
    polygons: `/data/${mapLevel}_2024.json`,
    b08201:   `/data/b08201_${rel}_${mapLevel}.parquet`,
    b01003:   needPop ? `/data/b01003_${rel}_${mapLevel}.parquet` : '',
  }
}

export default function MapExplorer() {
  const [release] = useUrlState('r', releaseParam)
  const [level] = useUrlState('l', levelParam)
  const [stateFips, setStateFips] = useUrlState('s', stateParam)
  const [, setCountyFips] = useUrlState('c', countyParam)
  const [year] = useUrlState('y', yearParam)
  const [metric, setMetric] = useUrlState('mv', mapMetricParam)
  const [mapLevelOverride, setMapLevelOverride] = useUrlState('ml', mapLevelParam)
  const [viewport, setViewport] = useUrlState('llz', llzParam)
  const [extruded, setExtruded] = useUrlState('3d', extrudeParam)

  // Two-finger touch-drag → pitch (deck.gl's own gesture loses to pinch on
  // mobile). Pushes pitch through the same `llz`-synced setter.
  const isPitchingRef = useTouchPitch({ viewState: viewport, setViewState: setViewport })

  // Map level: explicit `?ml=` override, else follow bar's `?l=`.
  // Sub-state levels need a state; fall back to `state` (the national hook).
  let mapLevel: MapLevel = mapLevelOverride ?? defaultMapLevel(level, stateFips)
  if (!stateFips && (mapLevel === 'cousub' || mapLevel === 'place' || mapLevel === 'tract')) {
    mapLevel = 'state'
  }

  // 1Y has no MCD/tract coverage; force 5Y for sub-county levels.
  const effectiveRelease: Release =
    mapLevel === 'cousub' || mapLevel === 'tract' ? '5Y' : release
  const availableYears = yearsFor(effectiveRelease)
  const effectiveYear = availableYears.includes(year)
    ? year
    : availableYears[availableYears.length - 1]

  const urls = urlsFor(mapLevel, stateFips, effectiveRelease, metric === 'pcap')
  const { data: b08201, loading: dataLoading, error } = useParquet<B08201Row>(urls.b08201)
  const { data: pop } = useParquet<B01003Row>(urls.b01003)
  const { features: polys, bbox, loading: polysLoading } = usePolygons(urls.polygons)

  // Auto-fit viewport on first polygon load for a given URL — but don't
  // override if the user has already moved the map (we track which URLs
  // we've fitted to).
  const canvasRef = useRef<HTMLDivElement>(null)
  const fittedUrls = useRef<Set<string>>(new Set())
  // Latest viewport, readable from effects/handlers without making them
  // re-run — lets the fit-bounds logic re-frame lng/lat/zoom while
  // preserving the user's pitch/bearing.
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  // Persist the user's drag-resized canvas height in sessionStorage so
  // it survives reloads within the same tab.
  const [hasStoredHeight, setHasStoredHeight] = useState<boolean>(
    () => sessionStorage.getItem('hhvs:mapHeight') !== null,
  )
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const stored = sessionStorage.getItem('hhvs:mapHeight')
    const h = stored ? Number(stored) : NaN
    if (Number.isFinite(h) && h >= 240) el.style.height = `${h}px`
    // ResizeObserver fires once on subscribe (initial mount) and then
    // for every size change. Skip the initial fire so we only persist
    // truly user-driven drags.
    let initial = true
    const ro = new ResizeObserver(([entry]) => {
      if (initial) { initial = false; return }
      const newH = entry?.contentRect?.height
      if (!newH) return
      sessionStorage.setItem('hhvs:mapHeight', String(Math.round(newH)))
      setHasStoredHeight(true)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const resetHeight = () => {
    const el = canvasRef.current
    if (!el) return
    el.style.height = ''
    sessionStorage.removeItem('hhvs:mapHeight')
    setHasStoredHeight(false)
  }
  useEffect(() => {
    if (!polys || !bbox || !canvasRef.current) return
    if (fittedUrls.current.has(urls.polygons)) return
    fittedUrls.current.add(urls.polygons)
    const { offsetWidth, offsetHeight } = canvasRef.current
    if (offsetWidth <= 0 || offsetHeight <= 0) return
    try {
      const fit = new WebMercatorViewport({ width: offsetWidth, height: offsetHeight })
        .fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 20 })
      setViewport({
        ...viewportRef.current,
        longitude: fit.longitude,
        latitude: fit.latitude,
        zoom: fit.zoom,
      })
    } catch (e) {
      console.warn('fitBounds failed', e)
    }
  }, [polys, bbox, urls.polygons, setViewport])

  /** Map of geoid → metric values for the current (year, release). */
  const metricByGeoid = useMemo(() => {
    if (!b08201) return null
    const popByGeoid = new Map<string, number>()
    if (pop) {
      for (const p of pop) {
        if (p.year === effectiveYear && p.population > 0) popByGeoid.set(p.geoid, p.population)
      }
    }
    const out = new Map<string, CountyMetric>()
    const rows = b08201.filter((r) => r.year === effectiveYear)
    for (const p of topLevelByGeoYear(rows)) {
      if (p.total < MIN_HOUSEHOLDS) continue
      const cfHH = p.byVehicleCount[0] ?? 0
      const v4HH = p.byVehicleCount[4] ?? 0
      const cf = cfHH / p.total
      const v4 = v4HH / p.total
      const totalVeh = totalVehiclesFromBuckets(p.byVehicleCount)
      const popN = popByGeoid.get(p.geoid)
      const pcap = popN ? totalVeh / popN : 0
      out.set(p.geoid, { cf, v4, pcap, cfHH, v4HH, totalVeh, total: p.total, name: p.name })
    }
    return out
  }, [b08201, pop, effectiveYear])

  const valueOf = useCallback((f: PolygonFeature) => {
    const m = metricByGeoid?.get(f.id)
    return m ? m[metric] : null
  }, [metricByGeoid, metric])

  // Robust color domain (2nd–98th percentile of the visible values) so
  // the ramp spans the actual data spread, whatever the metric/state.
  const domain = useMemo<[number, number]>(() => {
    if (!metricByGeoid) return [0, 1]
    const vals: number[] = []
    for (const m of metricByGeoid.values()) {
      const v = m[metric]
      if (!Number.isFinite(v)) continue
      if (metric === 'pcap' && v <= 0) continue  // 0 = missing population
      vals.push(v)
    }
    if (vals.length < 2) return [0, 1]
    vals.sort((a, b) => a - b)
    const at = (q: number) =>
      vals[Math.min(vals.length - 1, Math.max(0, Math.round(q * (vals.length - 1))))]
    const lo = at(0.02)
    const hi = at(0.98)
    return hi > lo ? [lo, hi] : [lo, lo + 1e-6]
  }, [metricByGeoid, metric])

  // 3D extrusion. Height ∝ count / land-area, so a prism's *volume* is
  // ~proportional to the count itself (car-free households, etc.) — a tiny
  // 100%-car-free tract no longer towers. Robust scale = 98th percentile
  // of that density. If polygons lack ALAND (not yet rebuilt), `densityHi`
  // stays 0 and we fall back to rate-as-height.
  const densityHi = useMemo<number>(() => {
    if (!extruded || !metricByGeoid || !polys) return 0
    const countOf = COUNT_OF[metric]
    const ds: number[] = []
    for (const f of polys) {
      const m = metricByGeoid.get(f.id)
      const area = f.properties?.ALAND
      if (m && area && area > 0) ds.push(countOf(m) / area)
    }
    if (ds.length < 2) return 0
    ds.sort((a, b) => a - b)
    return ds[Math.round(0.98 * (ds.length - 1))]
  }, [extruded, metricByGeoid, polys, metric])

  const elevationOf = useCallback((f: PolygonFeature): number => {
    const m = metricByGeoid?.get(f.id)
    if (!m) return 0
    if (densityHi > 0) {
      const area = f.properties?.ALAND ?? 0
      if (area <= 0) return 0
      const density = COUNT_OF[metric](m) / area
      return Math.min(1, density / densityHi) * ELEVATION_SCALE
    }
    // Fallback (no land-area data): extrude by the rate.
    const [lo, hi] = domain
    const t = hi > lo ? Math.max(0, Math.min(1, (m[metric] - lo) / (hi - lo))) : 0
    return t * ELEVATION_SCALE
  }, [metricByGeoid, metric, domain, densityHi])

  // Toggle 3D and tilt the camera to match — flat view when leaving 3D,
  // a default pitch when entering (keeping any pitch the user already set).
  const setDimension = useCallback((on: boolean) => {
    setExtruded(on)
    setViewport({
      ...viewport,
      pitch: on ? (viewport.pitch && viewport.pitch > 10 ? viewport.pitch : 50) : 0,
      bearing: on ? viewport.bearing : 0,
    })
  }, [setExtruded, setViewport, viewport])

  // A directly-loaded `?3d=1` (no pitch in `llz`) would otherwise render
  // flat — apply a default pitch once on mount so extrusion is visible.
  const pitchInit = useRef(false)
  useEffect(() => {
    if (pitchInit.current) return
    pitchInit.current = true
    if (extruded && !viewport.pitch) setViewport({ ...viewport, pitch: 50 })
  }, [extruded, viewport, setViewport])

  // Theme detection for the basemap: re-read on render. (Cheap.)
  const isDark = (() => {
    const t = document.documentElement.getAttribute('data-theme')
    if (t === 'light') return false
    if (t === 'dark') return true
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })()
  const stadiaKey = (import.meta.env.VITE_STADIA_KEY as string | undefined) ?? ''
  const tileUrl = stadiaTileUrl(isDark ? 'dark' : 'light', { apiKey: stadiaKey || undefined })

  const layers = useMemo(() => {
    const basemap = new TileLayer<string>({
      id: `basemap-${isDark ? 'dark' : 'light'}`,
      data: tileUrl,
      minZoom: 0,
      maxZoom: 19,
      tileSize: 256,
      renderSubLayers: (props) => {
        const { boundingBox } = props.tile
        return new BitmapLayer(props, {
          data: undefined,
          image: props.data,
          bounds: [boundingBox[0][0], boundingBox[0][1], boundingBox[1][0], boundingBox[1][1]],
        })
      },
    })
    if (!polys || !metricByGeoid) return [basemap]
    return [
      basemap,
      new GeoJsonLayer({
        id: `polygons-${mapLevel}`,
        data: polys,
        pickable: true,
        stroked: true,
        filled: true,
        extruded,
        wireframe: extruded,
        getFillColor: (f: PolygonFeature) => {
          const v = valueOf(f)
          if (v === null) return [0, 0, 0, 0]
          return colorFor(v, domain[0], domain[1], GREEN_IS_HIGH[metric])
        },
        getElevation: extruded ? elevationOf : 0,
        // Dark, recessive borders — at tract grain white outlines drown
        // out the fill, so keep them faint and thin there.
        getLineColor: [12, 14, 22, mapLevel === 'tract' ? 70 : 130],
        lineWidthMinPixels: mapLevel === 'tract' ? 0.4 : 0.8,
        updateTriggers: {
          getFillColor: [metric, metricByGeoid, domain],
          getElevation: [extruded, metric, metricByGeoid, domain, densityHi],
        },
      }),
    ]
  }, [polys, metricByGeoid, metric, valueOf, domain, extruded, elevationOf, densityHi, mapLevel, isDark, tileUrl])

  const [hover, setHover] = useState<{ x: number; y: number; f: PolygonFeature } | null>(null)
  const onHover = useCallback((info: PickingInfo) => {
    if (info.object && info.x !== undefined && info.y !== undefined) {
      setHover({ x: info.x, y: info.y, f: info.object as PolygonFeature })
    } else {
      setHover(null)
    }
  }, [])

  // Click a region to drive the detail chart below: set the shared state,
  // and county where the GEOID carries it (county/tract/cousub embed
  // SSCCC; state and place GEOIDs don't, so clear county there).
  const onClick = useCallback((info: PickingInfo) => {
    const f = info.object as PolygonFeature | undefined
    if (!f?.id) return
    setStateFips(f.id.slice(0, 2))
    const carriesCounty = mapLevel === 'county' || mapLevel === 'cousub' || mapLevel === 'tract'
    setCountyFips(carriesCounty ? f.id.slice(2, 5) : '')
  }, [setStateFips, setCountyFips, mapLevel])

  const tooltipMetric = hover ? metricByGeoid?.get(hover.f.id) : undefined

  if (error) return <div className="error">Error: {error}</div>

  return (
    <div className="map-explorer">
      <div className="map-canvas" ref={canvasRef}>
        <DeckGL
          viewState={viewport}
          controller={{ touchRotate: true }}
          layers={layers}
          onHover={onHover}
          onClick={onClick}
          onViewStateChange={({ viewState }) => {
            if (isPitchingRef.current) return  // touch-pitch owns the camera mid-gesture
            const vs = viewState as { longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number }
            setViewport({
              longitude: vs.longitude,
              latitude: vs.latitude,
              zoom: vs.zoom,
              pitch: vs.pitch,
              bearing: vs.bearing,
            })
          }}
        />
        {(dataLoading || polysLoading) && (
          <div className="map-loading">Loading…</div>
        )}
        {hover && tooltipMetric && (
          <div className="map-tooltip" style={{ left: hover.x + 12, top: hover.y + 12 }}>
            <div className="tt-name">{tooltipMetric.name}</div>
            <div className="tt-row"><span>car-free</span><span>{(tooltipMetric.cf * 100).toFixed(1)}% · {tooltipMetric.cfHH.toLocaleString()}</span></div>
            <div className="tt-row"><span>4+ veh</span><span>{(tooltipMetric.v4 * 100).toFixed(1)}% · {tooltipMetric.v4HH.toLocaleString()}</span></div>
            <div className="tt-row"><span>vehicles</span><span>{tooltipMetric.totalVeh.toLocaleString()}</span></div>
            {tooltipMetric.pcap > 0 && (
              <div className="tt-row"><span>veh/person</span><span>{tooltipMetric.pcap.toFixed(2)}</span></div>
            )}
            <div className="tt-row"><span>total HH</span><span>{tooltipMetric.total.toLocaleString()}</span></div>
          </div>
        )}
        {metricByGeoid && polys && (
          <div className="map-legend">
            <span className="lg-title">{METRIC_LABEL[metric]}</span>
            <span className="lg-lo">{fmtMetric(metric, domain[0])}</span>
            <span className="lg-bar" style={{ background: rampCss(GREEN_IS_HIGH[metric]) }} />
            <span className="lg-hi">{fmtMetric(metric, domain[1])}</span>
            {extruded && (
              <span className="lg-height">▲ {COUNT_LABEL[metric]}</span>
            )}
          </div>
        )}
      </div>
      <div className="map-toolbar">
        <Toggle
          prefix="level"
          options={MAP_LEVEL_OPTIONS}
          value={mapLevel}
          onChange={(v) => {
            // Clear the override when picking the bar's current level, so
            // future bar-level changes propagate to the map automatically.
            setMapLevelOverride(v === defaultMapLevel(level, stateFips) ? undefined : v)
          }}
        />
        <Toggle
          prefix="metric"
          options={MAP_METRIC_OPTIONS}
          value={metric}
          onChange={setMetric}
        />
        <Toggle
          prefix="view"
          options={MAP_DIM_OPTIONS}
          value={extruded}
          onChange={setDimension}
        />
        {hasStoredHeight && (
          <button
            className="reset-view reset-height"
            type="button"
            onClick={resetHeight}
            title="Reset map height (clear stored size)"
          >↕ reset height</button>
        )}
        <button
          className="reset-view"
          type="button"
          onClick={() => {
            // Re-fit to current polygon bounds, or fall back to nationwide.
            if (bbox && canvasRef.current) {
              const { offsetWidth, offsetHeight } = canvasRef.current
              try {
                const fit = new WebMercatorViewport({ width: offsetWidth, height: offsetHeight })
                  .fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 20 })
                setViewport({
                  ...viewportRef.current,
                  longitude: fit.longitude,
                  latitude: fit.latitude,
                  zoom: fit.zoom,
                })
                return
              } catch { /* fall through */ }
            }
            setViewport(DEFAULT_VIEWPORT)
          }}
          title="Fit map to current data"
        >reset view</button>
      </div>
    </div>
  )
}
