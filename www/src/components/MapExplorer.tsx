import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { type BitmapLayerProps, BitmapLayer, GeoJsonLayer, TextLayer } from '@deck.gl/layers'
import { TileLayer } from '@deck.gl/geo-layers'
import { WebMercatorViewport, type PickingInfo } from '@deck.gl/core'
import { stadiaTileUrl, useTouchPitch } from '@rdub/deck-map'
import { useUrlState } from 'use-prms'
import Toggle, { ToggleSet, type ToggleOption } from './Toggle'
import { useJson } from '../lib/useJson'
import { useParquet } from '../lib/useParquet'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { topLevelByGeoYear } from '../lib/transform'
import { bboxOf, findContaining, inverseMask } from '../lib/geo'
import MapInfo, { officialRows, rollupsFor, type DistrictIds, type OfficialRows } from './MapInfo'
import {
  releaseParam,
  levelParam,
  yearParam,
  stateParam,
  countyParam,
  muniParam,
  mapMetricParam,
  mapLevelParam,
  llzParam,
  extrudeParam,
  opacityParam,
  bordersParam,
  heightParam,
  DEFAULT_VIEWPORT,
  type Border,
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
import { STRONG_MCD_STATES } from '../lib/states'
import { seatsFor, useElecteds, type JurisKind } from '../lib/electeds'
import { NARROW, NO_HOVER, useMediaQuery } from '../lib/useMediaQuery'
import { useWheelZoomGate, ZOOM_KEY } from '../lib/useWheelZoomGate'

// States with ward polygons (`hhvs wards`), from 2020 Census voting districts.
const WARD_STATES: ReadonlySet<string> = new Set(['34'])

/** Label anchor for a ward: vertex mean of its largest outer ring. */
function labelPoint(f: PolygonFeature): [number, number] | null {
  const g = f.geometry
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0]) : []
  const ring = rings.reduce<number[][] | null>((a, r) => (!a || r.length > a.length ? r : a), null)
  if (!ring?.length) return null
  let x = 0, y = 0
  for (const [lon, lat] of ring) { x += lon; y += lat }
  return [x / ring.length, y / ring.length]
}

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

/** geoid → metric values for one year of B08201 (+ optional B01003 pop). */
function metricsFrom(b08201: B08201Row[], pop: B01003Row[] | null, year: number): Map<string, RegionMetric> {
  const popByGeoid = new Map<string, number>()
  for (const p of pop ?? []) {
    if (p.year === year && p.population > 0) popByGeoid.set(p.geoid, p.population)
  }
  const out = new Map<string, RegionMetric>()
  for (const p of topLevelByGeoYear(b08201.filter((r) => r.year === year))) {
    if (p.total < MIN_HOUSEHOLDS) continue
    const cfHH = p.byVehicleCount[0] ?? 0
    const v4HH = p.byVehicleCount[4] ?? 0
    const totalVeh = totalVehiclesFromBuckets(p.byVehicleCount)
    const popN = popByGeoid.get(p.geoid)
    out.set(p.geoid, {
      cf: cfHH / p.total,
      v4: v4HH / p.total,
      pcap: popN ? totalVeh / popN : 0,
      cfHH, v4HH, totalVeh, total: p.total, name: p.name,
    })
  }
  return out
}

export interface RegionMetric {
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
const COUNT_OF: Record<MapMetric, (m: RegionMetric) => number> = {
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
    255,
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

/** Regions containing a point, coarse → fine. */
export interface RegionCtx {
  county?: PolygonFeature
  muni?: PolygonFeature
  ward?: PolygonFeature
}

export interface MapFocus {
  /** The region to highlight and frame (`undefined` while loading). */
  feature: PolygonFeature | undefined
  /** Its polygon set is still loading: hold the first fit until it lands. */
  pending: boolean
  /** What the feature is (GEOIDs collide across kinds: SLDU `34033` is also
   *  Salem County). */
  kind: JurisKind
}

export interface MapExplorerProps {
  /** Highlight/frame this region instead of the `?c` / `?m` selection. */
  focus?: MapFocus
  /** Replace the default click behavior (selecting via `?s`/`?c`/`?m`).
   *  `ctx`: the county / muni / ward containing the click, when known. */
  onRegionClick?: (f: PolygonFeature, level: MapLevel, ctx: RegionCtx | null) => void
}

export default function MapExplorer({ focus, onRegionClick }: MapExplorerProps = {}) {
  const [release] = useUrlState('r', releaseParam)
  const [level] = useUrlState('l', levelParam)
  const [stateFips, setStateFips] = useUrlState('s', stateParam)
  const [countyFips, setCountyFips] = useUrlState('c', countyParam)
  const [muni, setMuni] = useUrlState('m', muniParam)
  const [year] = useUrlState('y', yearParam)
  const [metric, setMetric] = useUrlState('mv', mapMetricParam)
  const [mapLevelOverride, setMapLevelOverride] = useUrlState('ml', mapLevelParam)
  const [viewport, setViewport] = useUrlState('llz', llzParam)
  const [extruded, setExtruded] = useUrlState('3d', extrudeParam)
  const [opacity, setOpacity] = useUrlState('op', opacityParam)
  const [borders, setBorders] = useUrlState('b', bordersParam)
  const [heightVh, setHeightVh] = useUrlState('h', heightParam)
  const narrow = useMediaQuery(NARROW)
  const noHover = useMediaQuery(NO_HOVER)
  const [showOpts, setShowOpts] = useState(false)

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

  // Boundary overlays. Muni = MCD in strong-MCD states, place elsewhere
  // (same unit the omnibar/counters use); the selected `?m` muni's level
  // follows its GEOID length.
  const muniLevel = STRONG_MCD_STATES.has(stateFips) ? 'cousub' : 'place'
  const hasWards = WARD_STATES.has(stateFips)
  // Loaded regardless of `?b=`: they also drive the hover cascade and the
  // drawer's rollups. Wards whenever tracts are shown (or their borders are).
  const { features: countyPolys } = usePolygons('/data/county_2024.json')
  const { features: muniPolys } = usePolygons(stateFips ? `/data/${muniLevel}_${stateFips}_2024.json` : '')
  const { features: wardPolys } = usePolygons(
    hasWards && (mapLevel === 'tract' || borders.includes('w')) ? `/data/wards_${stateFips}.json` : '',
  )
  const countyBorders = borders.includes('c') ? countyPolys : null
  const muniBorders = borders.includes('m') ? muniPolys : null
  const wardBorders = borders.includes('w') ? wardPolys : null
  // Hover-drawer rollups: muni- and county-level ACS for the containing
  // regions (5Y — the only release with MCD coverage), NJ's officials, and
  // Hudson's voting districts, which say whose legislative, congressional and
  // commissioner districts a spot is in. Munis also when one is pinned on a
  // coarser map, for the pinned panel.
  const { data: muniRollupRows } = useParquet<B08201Row>(
    stateFips && (mapLevel === 'tract' || (muni && mapLevel === 'county'))
      ? `/data/b08201_5y_${muniLevel}_${stateFips}.parquet`
      : '',
  )
  const { data: countyRollupRows } = useParquet<B08201Row>(
    mapLevel === 'tract' || mapLevel === 'cousub' || mapLevel === 'place' ? '/data/b08201_5y_county.parquet' : '',
  )
  const { features: districts } = usePolygons(stateFips === '34' ? '/data/districts_34017.json' : '')
  const electeds = useElecteds()
  const officialsOf = useCallback((key: string): OfficialRows => officialRows(seatsFor(electeds, key)), [electeds])
  const countyById = useMemo(() => new Map((countyPolys ?? []).map((f) => [f.id, f])), [countyPolys])
  const selMuniLevel = muni.length === 10 ? 'cousub' : 'place'
  const { features: selMuniPolys } = usePolygons(muni ? `/data/${selMuniLevel}_${muni.slice(0, 2)}_2024.json` : '')
  const selMuni = useMemo(() => selMuniPolys?.filter((f) => f.id === muni) ?? null, [selMuniPolys, muni])
  // The selected region (muni, else county; `?m` / `?c`, shared with the
  // counters and chart): highlighted (outside faded), and framed by the first
  // load and "reset view", so the map agrees with the counters. None = the
  // whole state. `selPending` = selected, but its polygon isn't loaded yet.
  const selFeature = focus ? focus.feature : muni ? selMuni?.[0] : countyFips && stateFips ? countyById.get(stateFips + countyFips) : undefined
  const selBBox = useMemo(() => (selFeature ? bboxOf(selFeature) : null), [selFeature])
  const selPending = focus ? focus.pending : muni ? !selMuni : !!(countyFips && stateFips && !countyPolys)
  const wardLabels = useMemo(
    () => (wardBorders ?? []).flatMap((f) => {
      const p = labelPoint(f)
      const w = String(f.properties?.NAME ?? '').replace(/^.* Ward /, '')
      return p ? [{ p, w }] : []
    }),
    [wardBorders],
  )

  // Auto-fit viewport on first polygon load for a given URL — but don't
  // override if the user has already moved the map (we track which URLs
  // we've fitted to).
  const canvasRef = useRef<HTMLDivElement>(null)
  const wheelHint = useWheelZoomGate(canvasRef)
  const fittedUrls = useRef<Set<string>>(new Set())
  // A page loaded with an explicit `?llz=` keeps that camera: skip the
  // first auto-fit (later level/state changes still re-fit).
  const skipFirstFit = useRef(new URLSearchParams(location.search).has('llz'))
  // Latest viewport, readable from effects/handlers without making them
  // re-run — lets the fit-bounds logic re-frame lng/lat/zoom while
  // preserving the user's pitch/bearing.
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport

  // Map height lives in `?h=<vh>` (absent = the CSS default). The canvas
  // is `resize: vertical`; a drag leaves an inline px height, which we
  // convert to vh and push to the URL. Window resizes also fire the
  // observer, but leave no inline px height, so they're ignored.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    el.style.height = heightVh === undefined ? '' : `${heightVh}vh`
  }, [heightVh])
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (!el.style.height.endsWith('px')) return
      const vh = Math.round(parseFloat(el.style.height) / window.innerHeight * 100)
      el.style.height = `${vh}vh`
      setHeightVh(vh)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [setHeightVh])
  /** Frame `b` in the canvas, keeping pitch/bearing. False if it can't. */
  const fitTo = useCallback((b: readonly number[]) => {
    const el = canvasRef.current
    if (!el || el.offsetWidth <= 0 || el.offsetHeight <= 0) return false
    try {
      const fit = new WebMercatorViewport({ width: el.offsetWidth, height: el.offsetHeight })
        .fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 20 })
      setViewport({
        ...viewportRef.current,
        longitude: fit.longitude,
        latitude: fit.latitude,
        zoom: fit.zoom,
      })
      return true
    } catch (e) {
      console.warn('fitBounds failed', e)
      return false
    }
  }, [setViewport])
  // Fit each newly loaded polygon set; the first fit frames the selection.
  const firstFit = useRef(true)
  // Sub-state maps only: framing a county on the nationwide states map is odd.
  const fitSel = mapLevel !== 'state'
  useEffect(() => {
    if (!polys || !bbox || !canvasRef.current) return
    if (fittedUrls.current.has(urls.polygons)) return
    if (firstFit.current && fitSel && selPending) return
    fittedUrls.current.add(urls.polygons)
    const first = firstFit.current
    firstFit.current = false
    if (skipFirstFit.current) {
      skipFirstFit.current = false
      return
    }
    fitTo(first && fitSel && selBBox ? selBBox : bbox)
  }, [polys, bbox, urls.polygons, fitTo, fitSel, selPending, selBBox])

  /** Map of geoid → metric values for the current (year, release). */
  const metricByGeoid = useMemo(
    () => (b08201 ? metricsFrom(b08201, pop, effectiveYear) : null),
    [b08201, pop, effectiveYear],
  )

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

  const [hover, setHover] = useState<{ f: PolygonFeature; lon: number; lat: number } | null>(null)
  const onHover = useCallback((info: PickingInfo) => {
    const f = info.object as PolygonFeature | undefined
    if (f && info.coordinate) {
      setHover((h) => (h?.f.id === f.id ? h : { f, lon: info.coordinate![0], lat: info.coordinate![1] }))
    } else {
      setHover(null)
    }
  }, [])

  // Ward ≈ Σ tract × (share of the tract's housing units inside the ward),
  // from 2020 blocks (`hhvs wards` → `ward_tracts_<st>.json`). ACS has no
  // ward-level tables, and tracts don't nest in wards.
  const wardTracts = useJson<Record<string, [string, number][]>>(
    mapLevel === 'tract' && hasWards ? `/data/ward_tracts_${stateFips}.json` : '',
  )
  // Tract → the ward holding most of its housing. Fallback for cursors over
  // a tract's water (waterfront tracts run out to the state line; wards are
  // land-only).
  const tractWard = useMemo(() => {
    const best = new Map<string, [string, number]>()
    for (const [ward, pairs] of Object.entries(wardTracts ?? {})) {
      for (const [tract, w] of pairs) {
        const b = best.get(tract)
        if (!b || w > b[1]) best.set(tract, [ward, w])
      }
    }
    return best
  }, [wardTracts])

  // Hover cascade: the regions containing the hovered feature, coarse →
  // fine, down to (not including) the map's own level. County comes from
  // the GEOID where it's embedded; muni/ward by point-in-polygon at the
  // cursor (tracts don't nest in munis/wards in the GEOID).
  const hoverCtx = useMemo(() => {
    if (!hover) return null
    const { f, lon, lat } = hover
    const ctx: RegionCtx = {}
    if (mapLevel === 'state') return ctx
    if (mapLevel !== 'county') {
      ctx.county = f.id.length >= 5 && mapLevel !== 'place'
        ? countyById.get(f.id.slice(0, 5))
        : findContaining(countyPolys, lon, lat) ?? undefined
    }
    if (mapLevel === 'tract') {
      ctx.muni = findContaining(muniPolys, lon, lat) ?? undefined
      if (ctx.muni && wardPolys) {
        const mid = ctx.muni.id
        const inMuni = wardPolys.filter((w) => w.properties?.MUNI === mid)
        const fallback = tractWard.get(f.id)?.[0]
        ctx.ward = findContaining(inMuni, lon, lat)
          ?? (inMuni.length && fallback ? inMuni.find((w) => w.id === fallback) : undefined)
          ?? undefined
      }
    }
    return ctx
  }, [hover, mapLevel, countyById, countyPolys, muniPolys, wardPolys, tractWard])

  const zoomStep = Math.round(viewport.zoom * 2) / 2
  const layers = useMemo(() => {
    const basemap = new TileLayer<string>({
      id: `basemap-${isDark ? 'dark' : 'light'}`,
      data: tileUrl,
      minZoom: 0,
      maxZoom: 19,
      tileSize: 256,
      renderSubLayers: (props) => {
        const { boundingBox } = props.tile
        // The sub-layer props carry the tile's URL as `data`; `image` takes it.
        return new BitmapLayer(props as unknown as Partial<BitmapLayerProps>, {
          data: undefined,
          image: props.data,
          bounds: [boundingBox[0][0], boundingBox[0][1], boundingBox[1][0], boundingBox[1][1]],
        })
      },
    })
    // Outline-only overlays, light on the dark basemap and dark on light.
    const ink: [number, number, number] = isDark ? [235, 238, 245] : [20, 24, 36]
    // Borders fade/thin out as you zoom out: at state scale hundreds of muni
    // outlines would otherwise swamp the fill. 0 at z≤7, 1 at z≥11.
    const zf = Math.max(0, Math.min(1, (zoomStep - 7) / 4))
    const zAlpha = (a: number) => Math.round(a * (0.35 + 0.65 * zf))
    const zWidth = (w: number) => w * (0.4 + 0.6 * zf)
    const outline = (id: string, data: PolygonFeature[] | null, color: [number, number, number, number], width: number) =>
      data && data.length > 0 && new GeoJsonLayer({
        id,
        data,
        stroked: true,
        filled: false,
        pickable: false,
        getLineColor: color,
        lineWidthUnits: 'pixels',
        getLineWidth: width,
      })
    // While hovering, a border set recedes (faint, thin) and the region
    // containing the cursor is redrawn on top, bright and thick.
    const borderSet = (
      id: string,
      data: PolygonFeature[] | null,
      color: [number, number, number, number],
      width: number,
      active: PolygonFeature | undefined,
    ) => hover
      ? [
          outline(id, data, [color[0], color[1], color[2], zAlpha(70)], zWidth(width * 0.7)),
          active && outline(`${id}-active`, [active], [color[0], color[1], color[2], 255], width * 2.2),
        ]
      : [outline(id, data, [color[0], color[1], color[2], zAlpha(color[3])], zWidth(width))]
    const activeMuni = hoverCtx?.muni ?? (hover && (mapLevel === 'cousub' || mapLevel === 'place') ? hover.f : undefined)
    const activeCounty = hoverCtx?.county ?? (hover && mapLevel === 'county' ? hover.f : undefined)
    // One translucent inverse mask per containing region: outside the
    // county gets every mask, inside county/outside muni one fewer, etc.
    const shade: [number, number, number] = isDark ? [14, 16, 26] : [255, 255, 255]
    // The selection stays lit: everything outside it is shaded.
    const selMask = fitSel && selFeature && new GeoJsonLayer({
      id: 'selected-mask',
      data: [inverseMask(selFeature)],
      filled: true,
      stroked: false,
      pickable: false,
      getFillColor: [...shade, 110],
    })
    const masks = hover ? [hoverCtx?.county, hoverCtx?.muni, hoverCtx?.ward, hover.f]
      .filter((f): f is PolygonFeature => !!f)
      .map((f, i) => new GeoJsonLayer({
        id: `hover-mask-${i}`,
        data: [inverseMask(f)],
        filled: true,
        stroked: false,
        pickable: false,
        getFillColor: [...shade, i === 0 ? 70 : 55],
      })) : []
    const hoverOutline = hover && new GeoJsonLayer({
      id: 'hover-outline',
      data: [hover.f],
      filled: false,
      stroked: true,
      pickable: false,
      getLineColor: isDark ? [255, 255, 255, 255] : [0, 0, 0, 255],
      lineWidthUnits: 'pixels',
      getLineWidth: 2.5,
    })
    const overlays = [
      selMask,
      ...masks,
      ...(borders.includes('w') ? borderSet('borders-ward', wardBorders, [255, 170, 60, 230], 1.5, hoverCtx?.ward) : []),
      borders.includes('w') && wardBorders && viewport.zoom >= 12 && new TextLayer({
        id: 'ward-labels',
        data: wardLabels,
        getPosition: (d: { p: [number, number] }) => d.p,
        getText: (d: { w: string }) => d.w,
        getSize: 15,
        getColor: [255, 190, 90, 255],
        fontWeight: 700,
        outlineWidth: 3,
        outlineColor: [0, 0, 0, 200],
        fontSettings: { sdf: true },
      }),
      ...(borders.includes('m') ? borderSet('borders-muni', muniBorders, [...ink, 200], 1.6, activeMuni) : []),
      ...(borders.includes('c') ? borderSet('borders-county', countyBorders, [...ink, 230], 2.5, activeCounty) : []),
      fitSel && selFeature && outline('selected', [selFeature], [255, 225, 60, 255], 3),
      hoverOutline,
    ].filter(Boolean)
    if (!polys || !metricByGeoid) return [basemap, ...overlays]
    return [
      basemap,
      new GeoJsonLayer({
        id: `polygons-${mapLevel}`,
        data: polys,
        pickable: true,
        stroked: true,
        filled: true,
        opacity: opacity / 100,
        extruded,
        wireframe: extruded,
        getFillColor: (f) => {
          const v = valueOf(f as PolygonFeature)
          if (v === null) return [0, 0, 0, 0]
          return colorFor(v, domain[0], domain[1], GREEN_IS_HIGH[metric])
        },
        getElevation: (f) => extruded ? elevationOf(f as PolygonFeature) : 0,
        // Dark, recessive borders — at tract grain white outlines drown
        // out the fill, so keep them faint and thin there.
        getLineColor: [12, 14, 22, mapLevel === 'tract' ? 70 : 130],
        lineWidthMinPixels: mapLevel === 'tract' ? 0.4 : 0.8,
        updateTriggers: {
          getFillColor: [metric, metricByGeoid, domain],
          getElevation: [extruded, metric, metricByGeoid, domain, densityHi],
        },
      }),
      ...overlays,
    ]
  }, [polys, metricByGeoid, metric, valueOf, domain, extruded, elevationOf, densityHi, opacity, mapLevel, isDark, tileUrl, borders, countyBorders, muniBorders, wardBorders, wardLabels, fitSel, selFeature, viewport.zoom >= 12, zoomStep, hover, hoverCtx])


  // Click a region to drive the detail chart below: set the shared state,
  // and county where the GEOID carries it (county/tract/cousub embed
  // SSCCC; state and place GEOIDs don't, so clear county there).
  const onClick = useCallback((info: PickingInfo) => {
    const f = info.object as PolygonFeature | undefined
    if (!f?.id) {
      // Empty map (off-state, water): unpin. Region pages own their focus.
      if (!onRegionClick && (countyFips || muni)) {
        setCountyFips('')
        setMuni('')
      }
      return
    }
    if (onRegionClick) {
      onRegionClick(f, mapLevel, hover?.f.id === f.id ? hoverCtx : null)
      return
    }
    setStateFips(f.id.slice(0, 2))
    const carriesCounty = mapLevel === 'county' || mapLevel === 'cousub' || mapLevel === 'tract'
    setCountyFips(carriesCounty ? f.id.slice(2, 5) : '')
    // MCD/place clicks select that municipality (scopes the counters).
    setMuni(mapLevel === 'cousub' || mapLevel === 'place' ? f.id : '')
  }, [setStateFips, setCountyFips, setMuni, countyFips, muni, mapLevel, onRegionClick, hover, hoverCtx])

  const tooltipMetric = hover ? metricByGeoid?.get(hover.f.id) : undefined

  const rollupYear = yearsFor('5Y').includes(effectiveYear) ? effectiveYear : yearsFor('5Y').at(-1)!
  const muniRollup = useMemo(
    () => (muniRollupRows ? metricsFrom(muniRollupRows, null, rollupYear) : null),
    [muniRollupRows, rollupYear],
  )
  const countyRollup = useMemo(
    () => (countyRollupRows ? metricsFrom(countyRollupRows, null, rollupYear) : null),
    [countyRollupRows, rollupYear],
  )
  const wardMetricFor = useCallback((wardId: string | undefined) => {
    const pairs = wardId && wardTracts?.[wardId]
    if (!pairs || !metricByGeoid) return null
    const acc: RegionMetric = { cf: 0, v4: 0, pcap: 0, cfHH: 0, v4HH: 0, totalVeh: 0, total: 0, name: '' }
    for (const [tract, w] of pairs) {
      const m = metricByGeoid.get(tract)
      if (!m) continue
      acc.cfHH += m.cfHH * w; acc.v4HH += m.v4HH * w; acc.totalVeh += m.totalVeh * w; acc.total += m.total * w
    }
    if (!acc.total) return { metric: null, n: pairs.length }
    const r = (v: number) => Math.round(v)
    return {
      metric: { ...acc, cfHH: r(acc.cfHH), v4HH: r(acc.v4HH), totalVeh: r(acc.totalVeh), total: r(acc.total), cf: acc.cfHH / acc.total, v4: acc.v4HH / acc.total },
      n: pairs.length,
    }
  }, [wardTracts, metricByGeoid])
  const wardRollup = useMemo(() => wardMetricFor(hoverCtx?.ward?.id), [wardMetricFor, hoverCtx])
  const district = useMemo(() => {
    if (!hover || !districts) return null
    // Over water (see `tractWard`), look up from inside the hovered ward.
    const wp = hoverCtx?.ward && labelPoint(hoverCtx.ward)
    const d = findContaining(districts, hover.lon, hover.lat) ?? (wp ? findContaining(districts, wp[0], wp[1]) : null)
    return (d?.properties as unknown as DistrictIds | undefined) ?? null
  }, [hover, hoverCtx, districts])
  const rollups = hover ? rollupsFor({
    ward: hoverCtx?.ward && { id: hoverCtx.ward.id, name: String(hoverCtx.ward.properties?.NAME ?? '') },
    wardMetric: wardRollup?.metric ?? null,
    wardTracts: wardRollup?.n ?? 0,
    muni: hoverCtx?.muni && { id: hoverCtx.muni.id, name: String(hoverCtx.muni.properties?.NAME ?? '') },
    muniMetric: (hoverCtx?.muni && muniRollup?.get(hoverCtx.muni.id)) || null,
    county: hoverCtx?.county && { id: hoverCtx.county.id, name: `${hoverCtx.county.properties?.NAME} County` },
    countyMetric: (hoverCtx?.county && countyRollup?.get(hoverCtx.county.id)) || null,
    district,
    officials: officialsOf,
  }) : []

  const hoverOfficials = hover && mapLevel === 'county' ? officialsOf(`county:${hover.f.id}`)
    : hover && mapLevel === 'cousub' ? officialsOf(`muni:${hover.f.id}`)
    : []

  // Nothing hovered: the drawer shows the pinned region (stats from the map's
  // own level, else the ward / muni / county rollups) and the regions
  // containing it. Districts (CD / LD / commissioner) get just their name.
  const pinnedInfo = useMemo(() => {
    if (!fitSel || !selFeature || selPending) return null
    const { id } = selFeature
    // Home-page pins are a muni (`?m`) or county (`?c`); pages say what they focus.
    const kind: JurisKind = focus ? focus.kind : muni ? 'muni' : 'county'
    const isWard = kind === 'ward'
    const muniId = isWard ? selFeature.properties?.MUNI as string | undefined : undefined
    const ward = isWard ? wardMetricFor(id) : null
    const levelMatches = (kind === 'county' && mapLevel === 'county') || (kind === 'muni' && mapLevel === muniLevel)
    const metric = (
      isWard ? ward?.metric && { ...ward.metric, name: String(selFeature.properties?.NAME ?? '') }
      : levelMatches ? metricByGeoid?.get(id)
      : kind === 'county' ? countyRollup?.get(id)
      : kind === 'muni' ? muniRollup?.get(id)
      : undefined
    ) ?? undefined
    const title = metric?.name.split(/[;,]/)[0] || String(selFeature.properties?.NAME ?? '')
    const muniF = isWard ? muniPolys?.find((m) => m.id === muniId) : undefined
    const cousubId = muniId ?? (kind === 'muni' && id.length === 10 ? id : undefined)
    const p = !cousubId && kind === 'muni' ? labelPoint(selFeature) : null
    const county = cousubId
      ? countyById.get(cousubId.slice(0, 5))
      : p ? findContaining(countyPolys, p[0], p[1]) ?? undefined : undefined
    const rollups = rollupsFor({
      wardMetric: null, wardTracts: 0,
      muni: muniF && { id: muniF.id, name: String(muniF.properties?.NAME ?? '') },
      muniMetric: (muniF && muniRollup?.get(muniF.id)) || null,
      county: county && { id: county.id, name: `${county.properties?.NAME} County` },
      countyMetric: (county && countyRollup?.get(county.id)) || null,
      district: null,
      officials: officialsOf,
    })
    return { title, metric, officials: officialsOf(`${kind}:${id}`), rollups }
  }, [fitSel, selFeature, selPending, focus, muni, mapLevel, muniLevel, wardMetricFor, metricByGeoid, countyRollup, muniRollup, muniPolys, countyById, countyPolys, officialsOf])
  const pinnedHint = onRegionClick ? undefined : `Pinned · ${noHover ? 'tap' : 'click'} an empty spot on the map to clear`
  const info = hover
    ? { title: tooltipMetric?.name.split(/[;,]/)[0], metric: tooltipMetric, officials: hoverOfficials, rollups, pinned: undefined }
    : pinnedInfo
      ? { ...pinnedInfo, pinned: pinnedHint }
      : { title: undefined, metric: undefined, officials: [], rollups: [], pinned: undefined }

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
        <div className={`map-wheel-hint ${wheelHint ? 'on' : ''}`} aria-hidden>
          {ZOOM_KEY} + scroll to zoom the map
        </div>
        {!narrow && (
          <MapInfo
            {...info}
            hint={noHover ? 'Tap a region for details' : 'Hover a region for details'}
          />
        )}
        <div className="map-attribution">
          © <a href="https://stadiamaps.com/" target="_blank" rel="noreferrer">Stadia Maps</a>
          {' '}© <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a>
          {' '}© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
        </div>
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
      {narrow && (
        <MapInfo
          docked
          {...info}
          hint="Tap a region for details"
        />
      )}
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
        {narrow && (
          <button className="reset-view opts-toggle" type="button" onClick={() => setShowOpts((o) => !o)}>
            {showOpts ? 'fewer options ▴' : 'more options ▾'}
          </button>
        )}
        {(!narrow || showOpts) && <>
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
        <label className="select-row opacity-control" title="Region-layer opacity — lower it to see the basemap underneath">
          <span className="toggle-prefix">opacity</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
          <span className="opacity-value">{opacity}%</span>
        </label>
        <ToggleSet<Border>
          prefix="borders"
          options={[
            { value: 'c', label: 'county', tooltip: 'County outlines' },
            { value: 'm', label: 'muni', tooltip: 'Municipal outlines (the selected muni is always highlighted)' },
            {
              value: 'w',
              label: 'ward',
              tooltip: hasWards
                ? 'Municipal wards (Hudson: county 2022 redistricting; elsewhere 2020 Census voting districts)'
                : 'Ward outlines are only available for NJ',
              disabled: !hasWards,
            },
          ]}
          values={borders}
          onChange={setBorders}
        />
        </>}
        {heightVh !== undefined && (
          <button
            className="reset-view reset-height"
            type="button"
            onClick={() => setHeightVh(undefined)}
            title="Reset map height to the default"
          >↕ reset height</button>
        )}
        <button
          className="reset-view"
          type="button"
          onClick={() => {
            // Re-frame the selection, else the polygon set, else nationwide.
            const b = (fitSel && selBBox) || bbox
            if (!(b && fitTo(b))) setViewport(DEFAULT_VIEWPORT)
          }}
          title="Fit map to the selected region (or all of the current data)"
        >reset view</button>
      </div>
    </div>
  )
}
