import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { type BitmapLayerProps, BitmapLayer, GeoJsonLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { TileLayer } from '@deck.gl/geo-layers'
import { WebMercatorViewport, type PickingInfo } from '@deck.gl/core'
import { stadiaTileUrl, useTouchPitch } from '@rdub/deck-map'
import { useUrlState } from 'use-prms'
import Toggle, { ToggleSet, type ToggleOption } from './Toggle'
import { useJson } from '../lib/useJson'
import { useParquet } from '../lib/useParquet'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { topLevelByGeoYear } from '../lib/transform'
import { bboxOf, containsPoint, findContaining, inverseMask } from '../lib/geo'
import { withMapSettings } from '../lib/route'
import { useBus, useRail, useRouteInfo, useTransit, type BusFile, type RailFile, type RailKind, type Station, type Transit } from '../lib/transit'
import MapInfo, { containingBands, officialRows, type Band, type BandStats, type Hovered, type OfficialRows } from './MapInfo'
import MapLabels, { type MapLabel } from './MapLabels'
import MapLegend, { type LineKey, type Rgb } from './MapLegend'
import {
  releaseParam,
  levelParam,
  yearParam,
  stateParam,
  countyParam,
  muniParam,
  mapColorParam,
  mapLevelParam,
  llzParam,
  extrudeParam,
  opacityParam,
  bordersParam,
  heightParam,
  DEFAULT_VIEWPORT,
  type Border,
  type DistrictLevel,
  type MapColor,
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
import { polygonsUrl, seatsFor, useElecteds, useJuris, type JurisKind } from '../lib/electeds'
import { NARROW, NO_HOVER, useMediaQuery } from '../lib/useMediaQuery'
import { openFromMap, useFocusToZoom } from '../lib/useFocusToZoom'
import { COLOR_RAMP, colorFor } from '../lib/colors'

/** Kinds of region, coarse → fine. Hovering lights up only what's finer than
 *  the selection: a district's counties and a town's county extend past it. */
const FINENESS: Record<JurisKind | MapLevel, number> = {
  state: 0, county: 1, cd: 1, ld: 1, cocom: 1, muni: 2, cousub: 2, place: 2, ward: 3, tract: 4, bg: 5,
}

/** Panel band for the region under the cursor, by map level. */
const HOVER_KIND: Record<MapLevel, Hovered['kind']> = {
  state: 'state', county: 'county', cousub: 'muni', place: 'unit', tract: 'unit', bg: 'unit', ld: 'ld', cd: 'cd',
}

const isDistrict = (k: string): k is DistrictLevel => k === 'ld' || k === 'cd'

/** Census tracts and block groups: below towns, without pages of their own. */
const isFine = (l: MapLevel) => l === 'tract' || l === 'bg'

/** B25044 by block group: only the latest 5-year release is built (`hhvs block-groups`). */
const BG_YEARS = [2024]

const isTransit = (m: MapColor): m is 'rail' | 'freq' => m === 'rail' || m === 'freq'

/** Lines each level of map starts with: its own, and what helps place it. */
const LEVEL_LINES: Record<MapLevel, Border[]> = {
  state: [], county: ['c'], cousub: ['c', 'm'], place: ['c', 'm'], tract: ['c', 'm'], bg: ['c', 'm'], ld: ['l'], cd: ['d'],
}

/** Lines shown until the user picks: the level's, plus the page's own kind of
 *  district on finer maps; rail when the colors are about transit; and on a
 *  place's or district's own page (in NJ), its trains and buses. */
function defaultLines(level: MapLevel, focus: JurisKind | undefined, color: MapColor, nj: boolean): Border[] {
  const out = [...LEVEL_LINES[level]]
  if (focus && isDistrict(focus) && FINENESS[level] > FINENESS[focus]) out.push(focus === 'ld' ? 'l' : 'd')
  if (isTransit(color) || (focus && nj)) out.push('r')
  if (focus && nj) out.push('u')
  return out
}

const sameSet = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x))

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

const MAP_COLOR_OPTIONS: ToggleOption<MapColor>[] = [
  { value: 'cf',   label: 'car-free', tooltip: '% of households with 0 vehicles' },
  { value: 'v4',   label: '4+ veh',   tooltip: '% of households with 4+ vehicles' },
  { value: 'pcap', label: 'cars/cap', tooltip: 'Total vehicles per capita' },
  { value: 'rail', label: 'near rail', tooltip: '% of homes within ½ mile of a rail station (NJ)' },
  { value: 'freq', label: 'frequent bus', tooltip: '% of homes within ¼ mile of a stop with 4+ buses an hour at midday (NJ)' },
  { value: 'distinct', label: 'distinct', tooltip: 'No data: a different color for each district (LD and CD levels)' },
]

const MAP_LEVEL_OPTIONS: ToggleOption<MapLevel>[] = [
  { value: 'state',  label: 'State',  tooltip: '50 states + DC — a nationwide hook' },
  { value: 'county', label: 'County', tooltip: 'US counties (TIGER 2024)' },
  { value: 'cousub', label: 'MCD',    tooltip: 'Minor civil divisions for the selected state' },
  { value: 'place',  label: 'Place',  tooltip: 'Incorporated places + CDPs for the selected state' },
  { value: 'tract',  label: 'Tract',  tooltip: 'Census tracts for the selected state' },
  { value: 'bg',     label: 'Block group', tooltip: 'Census block groups (NJ): the finest grain the ACS gives car ownership for, a few hundred homes each. ACS 2020–2024 only; noisier than tracts' },
  { value: 'ld',     label: 'LD',     tooltip: "New Jersey's 40 legislative districts: one senator and two Assembly members each" },
  { value: 'cd',     label: 'CD',     tooltip: "New Jersey's 12 congressional districts" },
]

const MAP_DIM_OPTIONS: ToggleOption<boolean>[] = [
  { value: false, label: '2D', tooltip: 'Flat choropleth' },
  { value: true,  label: '3D', tooltip: 'Extrude each region by its value' },
]

/** District outlines, as in their panel bands. */
const LD_INK: Rgb = [70, 190, 175]
const CD_INK: Rgb = [235, 120, 160]
const WARD_INK: Rgb = [255, 170, 60]
const SELECTED_INK: Rgb = [255, 225, 60]

const RAIL_KEYS: Record<RailKind, LineKey> = {
  rail: { label: 'Commuter rail', color: [60, 120, 255], width: 3, dot: true },
  light: { label: 'Light rail', color: [60, 200, 255], width: 2.5, dot: true },
  metro: { label: 'PATH, PATCO', color: [175, 110, 255], width: 2.5, dot: true },
}

// Magenta: apart from the choropleth's red-to-green and the other lines' colors.
const BUS_INK: Rgb = [225, 70, 215]
const BUS_KEYS: LineKey[] = [
  { label: 'Bus routes (wider: more buses)', color: BUS_INK, width: 2 },
  { label: 'Bus stops (white: 4+ an hour at midday)', color: BUS_INK, width: 2, dot: true },
]
type BusLine = BusFile['lines'][number]
type BusStop = BusFile['stops'][number]
type RailLine = RailFile['lines'][number]

type Box = [w: number, s: number, e: number, n: number]
const pathBox = (path: [number, number][]): Box => {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of path) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
  return [w, s, e, n]
}
const overlaps = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/** Hovering (or tapping) a line or stop: what it is, by the cursor. */
interface TransitTip { x: number; y: number; title: string; rows: string[] }
const TRANSIT_LAYERS = new Set(['rail-lines', 'rail-stations', 'bus-lines', 'bus-stops'])
const RAIL_KIND_NAME: Record<RailKind, string> = { rail: 'NJ TRANSIT commuter rail', light: 'NJ TRANSIT light rail', metro: 'Rapid transit' }
const fmtN = (n: number) => n.toLocaleString('en-US')

function transitTip(info: PickingInfo, routes: ReturnType<typeof useRouteInfo>, frequentPerHour: number): TransitTip | null {
  const { x, y, object: o, layer } = info
  if (!o || !layer) return null
  switch (layer.id) {
    case 'rail-lines': {
      const l = o as RailLine
      return { x, y, title: l.name, rows: [RAIL_KIND_NAME[l.kind], ...(l.trips ? [`${fmtN(l.trips)} trains a weekday, both ways`] : [])] }
    }
    case 'rail-stations': {
      const st = o as Station
      return { x, y, title: st.name, rows: [`${st.operator} station`, ...(st.trips ? [`${fmtN(st.trips)} trains a weekday`] : [])] }
    }
    case 'bus-lines': {
      const l = o as BusLine
      const r = routes?.[l.route]
      return {
        x, y, title: `Bus ${l.route}${r ? `: ${r.name}` : ''}`,
        rows: r ? [
          `${fmtN(r.trips)} buses a weekday, both ways`,
          ...(r.riders ? [`≈${fmtN(Math.round(r.riders / 10) * 10)} riders a weekday (${r.year})`] : []),
        ] : [],
      }
    }
    case 'bus-stops': {
      const [, , perHour, trips] = o as BusStop
      return {
        x, y, title: perHour >= frequentPerHour ? 'Frequent bus stop' : 'Bus stop',
        rows: [`${fmtN(trips)} buses a weekday`, `${perHour % 1 ? perHour.toFixed(1) : perHour} an hour at midday`],
      }
    }
  }
  return null
}

/** One region at each level, for titles and hints. */
const LEVEL_NOUN: Record<MapLevel, string> = {
  state: 'state', county: 'county', cousub: 'town', place: 'place', tract: 'Census tract', bg: 'block group',
  ld: 'legislative district', cd: 'congressional district',
}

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
  transit?: Transit
}

/** The value a region is colored by. */
const metricOf = (m: RegionMetric, metric: MapMetric): number | undefined =>
  isTransit(metric) ? m.transit?.[metric] : m[metric]

/**
 * The count whose total a region's 3D extrusion *volume* should track —
 * height ∝ count / land-area. Color still shows the rate (see below).
 */
const COUNT_OF: Record<MapMetric, (m: RegionMetric) => number> = {
  cf:   (m) => m.cfHH,
  v4:   (m) => m.v4HH,
  pcap: (m) => m.totalVeh,
  rail: (m) => m.total * (m.transit?.rail ?? 0),
  freq: (m) => m.total * (m.transit?.freq ?? 0),
}

/** Legend label for the count a metric's 3D height encodes. */
const COUNT_LABEL: Record<MapMetric, string> = {
  cf:   'car-free households',
  v4:   '4+-vehicle households',
  pcap: 'vehicles',
  rail: 'households near rail',
  freq: 'households near a frequent bus',
}

/** Fills for `distinct`: told apart at map opacity, and none reads as good or bad. */
const DISTINCT: readonly [number, number, number][] = [
  [92, 124, 196], [196, 138, 74], [78, 160, 150], [168, 104, 176], [150, 150, 92], [190, 104, 122],
]

/** A palette index per feature, unlike any neighbor's (greedy; districts need ≤ 6). */
function distinctColors(adjacent: number[][]): number[] {
  const out: number[] = []
  adjacent.forEach((ns, i) => {
    const taken = new Set(ns.map((n) => out[n]))
    const free = DISTINCT.map((_, c) => c).filter((c) => !taken.has(c))
    // Spread the palette rather than always reusing the first free color.
    out[i] = free.length ? free[i % free.length] : i % DISTINCT.length
  })
  return out
}

/** Whether the green end of the ramp is the metric's high value. */
const GREEN_IS_HIGH: Record<MapMetric, boolean> = {
  cf:   true,   // more car-free households → green
  v4:   false,  // more 4+-vehicle households → red
  pcap: false,  // more vehicles per person → red
  rail: true,
  freq: true,
}

/** CSS gradient for the legend bar, oriented lo→hi for the metric. */
function rampCss(greenHigh: boolean): string {
  const stops = greenHigh ? COLOR_RAMP : [...COLOR_RAMP].reverse()
  return `linear-gradient(to right, ${stops
    .map(([r, g, b]) => `rgb(${r},${g},${b})`)
    .join(', ')})`
}

/** Legend titles per metric. */
const METRIC_LABEL: Record<MapMetric, string> = {
  cf:   'Households with no car',
  v4:   'Households with 4+ vehicles',
  pcap: 'Vehicles per person',
  rail: 'Homes within ½ mile of rail',
  freq: 'Homes within ¼ mile of a frequent bus',
}

/** Format a metric value for the legend / labels. */
function fmtMetric(metric: MapMetric, v: number): string {
  return metric === 'pcap' ? v.toFixed(2) : `${(v * 100).toFixed(v > 0 && v < 0.0995 ? 1 : 0)}%`
}


/** Default map level when no `?ml=` override:
 *  - state selected (or any place's or district's page) → 'tract' (finest
 *    grain; on a page, the rest of the state is shaded, so the place's own
 *    tracts stand out)
 *  - no state       → 'state'  (50-state national choropleth — the hook)
 */
function defaultMapLevel(_level: GeoLevel, stateFips: string): MapLevel {
  return stateFips ? 'tract' : 'state'
}

/** Compute parquet + polygon URLs for one (level, state, release). */
function urlsFor(mapLevel: MapLevel, stateFips: string, release: Release, needPop: boolean) {
  const rel = release.toLowerCase()
  // District totals come from `juris_34.json`: ACS doesn't publish them by LD.
  if (isDistrict(mapLevel)) return { polygons: polygonsUrl(mapLevel), b08201: '', b01003: '' }
  if (mapLevel === 'bg') {
    return {
      polygons: `/data/bg_${stateFips}_2024.json`,
      b08201:   `/data/b25044_5y_bg_${stateFips}.parquet`,
      b01003:   needPop ? `/data/b01003_5y_bg_${stateFips}.parquet` : '',
    }
  }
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
  const [colorBy, setColorBy] = useUrlState('mv', mapColorParam)
  const [mapLevelOverride, setMapLevelOverride] = useUrlState('ml', mapLevelParam)
  const [viewport, setViewport] = useUrlState('llz', llzParam)
  const [extruded, setExtruded] = useUrlState('3d', extrudeParam)
  const [opacity, setOpacity] = useUrlState('op', opacityParam)
  const [bordersOverride, setBorders] = useUrlState('b', bordersParam)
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
  if (!stateFips && (mapLevel === 'cousub' || mapLevel === 'place' || isFine(mapLevel))) {
    mapLevel = 'state'
  }
  if (mapLevel === 'bg' && stateFips !== '34') mapLevel = 'tract'
  if (isDistrict(mapLevel) && stateFips !== '34') mapLevel = defaultMapLevel(level, stateFips)
  const distinct = colorBy === 'distinct' && isDistrict(mapLevel)
  const hasTransit = stateFips === '34' && mapLevel !== 'state' && mapLevel !== 'place'
  const metric: MapMetric = colorBy === 'distinct' || (isTransit(colorBy) && !hasTransit) ? 'cf' : colorBy
  const defaultBorders = useMemo(() => defaultLines(mapLevel, focus?.kind, metric, stateFips === '34'), [mapLevel, focus?.kind, metric, stateFips])
  const borders = bordersOverride ?? defaultBorders

  // 1Y has no MCD/tract coverage; force 5Y for sub-county levels.
  const effectiveRelease: Release =
    mapLevel === 'cousub' || isFine(mapLevel) ? '5Y' : release
  const availableYears = mapLevel === 'bg' ? BG_YEARS : yearsFor(effectiveRelease)
  const effectiveYear = availableYears.includes(year)
    ? year
    : availableYears[availableYears.length - 1]

  const urls = urlsFor(mapLevel, stateFips, effectiveRelease, metric === 'pcap')
  const { data: b08201, loading: dataLoading, error } = useParquet<B08201Row>(urls.b08201)
  const { data: pop } = useParquet<B01003Row>(urls.b01003)
  const { features: polys, bbox, adjacent, loading: polysLoading } = usePolygons(urls.polygons)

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
    hasWards && (isFine(mapLevel) || borders.includes('w')) ? `/data/wards_${stateFips}.json` : '',
  )
  const countyBorders = borders.includes('c') ? countyPolys : null
  const muniBorders = borders.includes('m') ? muniPolys : null
  const wardBorders = borders.includes('w') ? wardPolys : null
  // Info panel: muni- and county-level ACS for the containing regions (5Y —
  // the only release with MCD coverage), and NJ's officials and districts.
  // Munis also when one is pinned on a coarser map, for its own band.
  const { data: muniRollupRows } = useParquet<B08201Row>(
    stateFips && (isFine(mapLevel) || (muni && mapLevel === 'county'))
      ? `/data/b08201_5y_${muniLevel}_${stateFips}.parquet`
      : '',
  )
  const { data: countyRollupRows } = useParquet<B08201Row>(
    isFine(mapLevel) || mapLevel === 'cousub' || mapLevel === 'place' ? '/data/b08201_5y_county.parquet' : '',
  )
  const inNJ = stateFips === '34' && mapLevel !== 'state'
  const { features: ldPolys } = usePolygons(inNJ ? '/data/sldu_34_2024.json' : '')
  const { features: cdPolys } = usePolygons(inNJ ? '/data/cd_34_2024.json' : '')
  const { features: cocomPolys } = usePolygons(inNJ ? '/data/cocom_34.json' : '')
  const electeds = useElecteds()
  const juris = useJuris()?.juris
  const transitOf = useTransit(stateFips === '34', mapLevel === 'bg')
  const rail = useRail(stateFips === '34' && borders.includes('r'))
  const bus = useBus(stateFips === '34' && borders.includes('u'))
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
  // Home-page pins are a muni (`?m`) or county (`?c`); pages say what they focus.
  const selKind: JurisKind = focus ? focus.kind : muni ? 'muni' : 'county'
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
  const { focused, hint, justFocused, scrollingPast } = useFocusToZoom(canvasRef)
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
    // The Aleutians cross the antimeridian, so the U.S. "spans" the world.
    if (b[2] - b[0] > 180) {
      setViewport({ ...viewportRef.current, ...DEFAULT_VIEWPORT })
      return true
    }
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
  /** What "the whole map" means: the state's counties, though the county file
   *  is nationwide. */
  const levelBBox = useMemo(() => {
    const own = mapLevel === 'county' && stateFips ? polys?.filter((f) => f.id.startsWith(stateFips)) : undefined
    if (!own?.length) return bbox
    const bs = own.map(bboxOf)
    return [0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...bs.map((b) => b[i])))
  }, [mapLevel, stateFips, polys, bbox])
  // Fit each newly loaded polygon set; the first fit frames the selection.
  const firstFit = useRef(true)
  // Sub-state maps only: framing a county on the nationwide states map is odd.
  const fitSel = mapLevel !== 'state'
  // The last automatic framing: while the camera is still there, a resized canvas re-frames the same bounds.
  const autoFit = useRef<{ b: readonly number[]; llz: string } | null>(null)
  // Bumped when the canvas changes size, so a framing that found no canvas size can retry.
  const [sizeTick, setSizeTick] = useState(0)
  const llzOf = (v: { longitude: number; latitude: number; zoom: number }) => `${v.longitude.toFixed(4)} ${v.latitude.toFixed(4)} ${v.zoom.toFixed(2)}`
  const frame = useCallback((b: readonly number[]) => {
    if (!fitTo(b)) return false
    autoFit.current = { b, llz: '' }
    return true
  }, [fitTo])
  useEffect(() => {
    // Note the camera the framing produced (it lands in `viewport` a render later).
    if (autoFit.current && !autoFit.current.llz) autoFit.current.llz = llzOf(viewport)
  }, [viewport])
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    let size = `${el.offsetWidth}x${el.offsetHeight}`
    const ro = new ResizeObserver(() => {
      const now = `${el.offsetWidth}x${el.offsetHeight}`
      if (now === size) return
      size = now
      setSizeTick((t) => t + 1)
      const a = autoFit.current
      if (a?.llz && a.llz === llzOf(viewportRef.current)) frame(a.b)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [frame])
  useEffect(() => {
    if (!polys || !levelBBox || !canvasRef.current) return
    if (fittedUrls.current.has(urls.polygons)) return
    if (firstFit.current && fitSel && selPending) return
    const first = firstFit.current
    if (skipFirstFit.current) {
      skipFirstFit.current = false
    } else if (!frame(first && fitSel && selBBox ? selBBox : levelBBox)) {
      // The canvas has no size yet: `sizeTick` retries.
      return
    }
    fittedUrls.current.add(urls.polygons)
    firstFit.current = false
  }, [polys, levelBBox, urls.polygons, frame, fitSel, selPending, selBBox, sizeTick])

  /** Map of geoid → metric values for the current (year, release). */
  const acsByGeoid = useMemo(() => {
    if (!isDistrict(mapLevel)) return b08201 ? metricsFrom(b08201, pop, effectiveYear) : null
    if (!juris) return null
    const prefix = `${mapLevel}:`
    return new Map(Object.entries(juris).filter(([k]) => k.startsWith(prefix)).map(([k, j]): [string, RegionMetric] => [
      k.slice(prefix.length),
      {
        cf: j.cf / j.hh, v4: j.v4 / j.hh, pcap: j.veh / j.pop,
        cfHH: j.cf, v4HH: j.v4, totalVeh: j.veh, total: j.hh, name: j.name,
      },
    ]))
  }, [mapLevel, juris, b08201, pop, effectiveYear])
  const metricByGeoid = useMemo(() => acsByGeoid && new Map([...acsByGeoid].map(([id, m]): [string, RegionMetric] => [
    id, { ...m, transit: transitOf(isFine(mapLevel) ? id : `${HOVER_KIND[mapLevel]}:${id}`) },
  ])), [acsByGeoid, transitOf, mapLevel])

  /** Feature id → fill, when coloring districts apart. */
  const distinctById = useMemo(() => {
    if (!distinct || !polys || !adjacent) return null
    const colors = distinctColors(adjacent)
    return new Map(polys.map((f, i) => [f.id, DISTINCT[colors[i]]]))
  }, [distinct, polys, adjacent])

  const valueOf = useCallback((f: PolygonFeature) => {
    const m = metricByGeoid?.get(f.id)
    return (m && metricOf(m, metric)) ?? null
  }, [metricByGeoid, metric])

  // The values COLOR_RAMP's colors stand for, from the whole level (not just
  // what's in view: a color should mean the same thing wherever you pan).
  // Car ownership is skewed, with most places bunched at the car-heavy end, so
  // on an even scale nearly all of NJ's districts or towns look the same: those
  // get an equal share of regions between each pair of colors. Tracts (mostly
  // noise at that end), states, and transit shares get an even scale.
  const byRank = !isFine(mapLevel) && mapLevel !== 'state' && !isTransit(metric)
  const stops = useMemo<number[]>(() => {
    const even = (lo: number, hi: number) => COLOR_RAMP.map((_, i) => lo + (hi - lo) * i / (COLOR_RAMP.length - 1))
    if (!metricByGeoid) return even(0, 1)
    const vals: number[] = []
    for (const m of metricByGeoid.values()) {
      const v = metricOf(m, metric)
      if (v === undefined || !Number.isFinite(v)) continue
      if (metric === 'pcap' && v <= 0) continue  // 0 = missing population
      vals.push(v)
    }
    if (vals.length < 2) return even(0, 1)
    vals.sort((a, b) => a - b)
    const at = (q: number) =>
      vals[Math.min(vals.length - 1, Math.max(0, Math.round(q * (vals.length - 1))))]
    const ranked = even(0.02, 0.98).map(at)
    if (byRank && ranked.every((v, i) => !i || v > ranked[i - 1])) return ranked
    const lo = ranked[0]
    return even(lo, Math.max(ranked.at(-1)!, lo + 1e-6))
  }, [metricByGeoid, metric, byRank])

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
    const lo = stops[0], hi = stops.at(-1)!
    return Math.max(0, Math.min(1, ((metricOf(m, metric) ?? lo) - lo) / (hi - lo))) * ELEVATION_SCALE
  }, [metricByGeoid, metric, stops, densityHi])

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

  /** The selection, where the map frames it (not on the nationwide map). */
  const sel = fitSel ? selFeature : undefined
  /** The map's own regions are no finer than the selection (all the districts,
   *  on one's page): ones outside it are its peers, shown in full. */
  const peers = !!sel && FINENESS[mapLevel] <= FINENESS[selKind]
  const overSel = (f: PolygonFeature) => !!sel && f.id === sel.id && HOVER_KIND[mapLevel] === selKind
  const [hover, setHover] = useState<{ f: PolygonFeature; lon: number; lat: number; outside: boolean } | null>(null)
  const [tip, setTip] = useState<TransitTip | null>(null)
  const routeInfo = useRouteInfo(!!bus)
  const onHover = useCallback((info: PickingInfo) => {
    // Over a line or stop: say what it is, and keep the region's details (it's still under the cursor).
    if (info.layer && TRANSIT_LAYERS.has(info.layer.id)) {
      setTip(transitTip(info, routeInfo, bus?.frequentPerHour ?? 4))
      return
    }
    setTip(null)
    const f = info.object as PolygonFeature | undefined
    if (f && info.coordinate) {
      const [lon, lat] = info.coordinate
      const outside = !!sel && !containsPoint(sel, lon, lat)
      setHover((h) => (h?.f.id === f.id && h.outside === outside ? h : { f, lon, lat, outside }))
    } else {
      setHover(null)
    }
  }, [sel, routeInfo, bus])

  // Ward ≈ Σ tract × (share of the tract's housing units inside the ward),
  // from 2020 blocks (`hhvs wards` → `ward_tracts_<st>.json`). ACS has no
  // ward-level tables, and tracts don't nest in wards.
  const wardTracts = useJson<Record<string, [string, number][]>>(
    isFine(mapLevel) && hasWards ? `/data/ward_tracts_${stateFips}.json` : '',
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
    if (mapLevel === 'state' || isDistrict(mapLevel)) return ctx
    if (mapLevel !== 'county') {
      ctx.county = f.id.length >= 5 && mapLevel !== 'place'
        ? countyById.get(f.id.slice(0, 5))
        : findContaining(countyPolys, lon, lat) ?? undefined
    }
    if (isFine(mapLevel)) {
      ctx.muni = findContaining(muniPolys, lon, lat) ?? undefined
      if (ctx.muni && wardPolys) {
        const mid = ctx.muni.id
        const inMuni = wardPolys.filter((w) => w.properties?.MUNI === mid)
        const fallback = tractWard.get(f.id.slice(0, 11))?.[0]
        ctx.ward = findContaining(inMuni, lon, lat)
          ?? (inMuni.length && fallback ? inMuni.find((w) => w.id === fallback) : undefined)
          ?? undefined
      }
    }
    return ctx
  }, [hover, mapLevel, countyById, countyPolys, muniPolys, wardPolys, tractWard])

  const zoomStep = Math.round(viewport.zoom * 2) / 2
  // Outline-only overlays are light on the dark basemap and dark on light.
  const ink = useMemo<Rgb>(() => (isDark ? [235, 238, 245] : [20, 24, 36]), [isDark])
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
    // With a selection, hovering lights up only finer regions inside it.
    const lights = (kind: JurisKind | MapLevel) =>
      !!hover && (!sel || (!hover.outside && FINENESS[kind] > FINENESS[selKind]))
    // While hovering, a border set recedes (faint, thin) and the region
    // containing the cursor is redrawn on top, bright and thick.
    const borderSet = (
      id: string,
      data: PolygonFeature[] | null,
      color: [number, number, number, number],
      width: number,
      kind: JurisKind,
      active: PolygonFeature | undefined,
    ) => lights(kind)
      ? [
          outline(id, data, [color[0], color[1], color[2], zAlpha(70)], zWidth(width * 0.7)),
          active && outline(`${id}-active`, [active], [color[0], color[1], color[2], 255], width * 2.2),
        ]
      : [outline(id, data, [color[0], color[1], color[2], zAlpha(color[3])], zWidth(width))]
    const activeMuni = hoverCtx?.muni ?? (hover && (mapLevel === 'cousub' || mapLevel === 'place') ? hover.f : undefined)
    const activeCounty = hoverCtx?.county ?? (hover && mapLevel === 'county' ? hover.f : undefined)
    // One translucent inverse mask per containing region: outside the
    // county gets every mask, inside county/outside muni one fewer, etc.
    // Fainter inside a selection, which should stay readable as a whole.
    const shade: [number, number, number] = isDark ? [14, 16, 26] : [255, 255, 255]
    // The selection stays lit: everything outside it is shaded.
    const selMask = sel && new GeoJsonLayer({
      id: 'selected-mask',
      data: [inverseMask(sel)],
      filled: true,
      stroked: false,
      pickable: false,
      getFillColor: [...shade, peers ? 45 : 170],
    })
    const masks = [
      lights('county') && hoverCtx?.county,
      lights('muni') && hoverCtx?.muni,
      lights('ward') && hoverCtx?.ward,
      lights(mapLevel) && hover?.f,
    ]
      .filter((f): f is PolygonFeature => !!f)
      .map((f, i) => new GeoJsonLayer({
        id: `hover-mask-${i}`,
        data: [inverseMask(f)],
        filled: true,
        stroked: false,
        pickable: false,
        getFillColor: [...shade, (i === 0 ? 70 : 55) * (sel ? 0.6 : 1)],
      }))
    const faint = !!hover?.outside && !peers
    const hoverOutline = hover && new GeoJsonLayer({
      id: 'hover-outline',
      data: [hover.f],
      filled: false,
      stroked: true,
      pickable: false,
      getLineColor: [...(isDark ? [255, 255, 255] : [0, 0, 0]), faint ? 150 : 255] as [number, number, number, number],
      lineWidthUnits: 'pixels',
      getLineWidth: faint ? 1.2 : peers ? 4 : 2.5,
    })
    const overlays = [
      selMask,
      ...masks,
      ...(borders.includes('w') ? borderSet('borders-ward', wardBorders, [...WARD_INK, 230], 1.5, 'ward', hoverCtx?.ward) : []),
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
      ...(borders.includes('m') ? borderSet('borders-muni', muniBorders, [...ink, 200], 1.6, 'muni', activeMuni) : []),
      ...(borders.includes('c') ? borderSet('borders-county', countyBorders, [...ink, 230], 2.5, 'county', activeCounty) : []),
      // District lines over the county / muni ones they mostly follow.
      // A district level's own lines are plain edges between its regions; over another level they need their own color.
      ...([['l', 'ld', ldPolys, LD_INK], ['d', 'cd', cdPolys, CD_INK]] as const).flatMap(([b, kind, polys, color]) => {
        if (!borders.includes(b) || !polys) return []
        const own = mapLevel === kind
        return [outline(`borders-${kind}`, polys, own ? [...ink, 190] : [...color, 255], zWidth(own ? 2 : 2.6))]
      }),
      bus && new PathLayer<BusLine>({
        id: 'bus-lines',
        data: bus.lines,
        pickable: true,
        autoHighlight: true,
        highlightColor: [255, 255, 255, 230],
        getPath: (d) => d.path,
        // Opaque: overlapping translucent routes read as a second, brighter pink.
        getColor: [...BUS_INK, 255],
        // 1px for a few buses a day, ~3.5px for 300+.
        getWidth: (d) => 0.8 + Math.log10(1 + d.trips) * 1.1,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      bus && zoomStep >= 13 && new ScatterplotLayer<BusStop>({
        id: 'bus-stops',
        data: bus.stops,
        pickable: true,
        getPosition: (d) => [d[0], d[1]],
        getFillColor: (d) => (d[2] >= bus.frequentPerHour ? [255, 255, 255, 255] : [...BUS_INK, 255]),
        getLineColor: [...BUS_INK, 255],
        stroked: true,
        radiusUnits: 'pixels',
        lineWidthUnits: 'pixels',
        getRadius: zoomStep >= 15 ? 3.5 : 2.5,
        getLineWidth: 1,
        updateTriggers: { getRadius: zoomStep },
      }),
      rail && new PathLayer<{ kind: RailKind; path: [number, number][] }>({
        id: 'rail-lines',
        data: rail.lines,
        pickable: true,
        autoHighlight: true,
        highlightColor: [255, 255, 255, 230],
        getPath: (d) => d.path,
        getColor: (d) => [...RAIL_KEYS[d.kind].color, 255],
        getWidth: (d) => RAIL_KEYS[d.kind].width,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      rail && zoomStep >= 9 && new ScatterplotLayer<Station>({
        id: 'rail-stations',
        data: rail.stations,
        pickable: true,
        getPosition: (d) => d.at,
        getFillColor: [255, 255, 255, 255],
        getLineColor: (d) => [...RAIL_KEYS[d.kind].color, 255],
        stroked: true,
        radiusUnits: 'pixels',
        lineWidthUnits: 'pixels',
        getRadius: zoomStep >= 11 ? 4.5 : 3,
        getLineWidth: zoomStep >= 11 ? 2 : 1.5,
        updateTriggers: { getRadius: zoomStep, getLineWidth: zoomStep },
      }),
      rail && zoomStep >= 12 && new TextLayer<Station>({
        id: 'rail-station-names',
        data: rail.stations,
        getPosition: (d) => d.at,
        getText: (d) => d.name,
        getSize: 12,
        getPixelOffset: [0, -13],
        getColor: [255, 255, 255, 255],
        fontFamily: 'system-ui, sans-serif',
        fontWeight: 600,
        outlineWidth: 4,
        outlineColor: [20, 30, 60, 230],
        fontSettings: { sdf: true },
      }),
      hoverOutline,
      // Yellow needs a dark edge to show on the light map.
      sel && !isDark && outline('selected-casing', [sel], [40, 40, 40, 200], 6),
      sel && outline('selected', [sel], [...SELECTED_INK, 255], 3),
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
          if (distinctById) return [...distinctById.get((f as PolygonFeature).id)!, 255]
          const v = valueOf(f as PolygonFeature)
          if (v === null) return [0, 0, 0, 0]
          return colorFor(v, stops, GREEN_IS_HIGH[metric])
        },
        getElevation: (f) => extruded ? elevationOf(f as PolygonFeature) : 0,
        // Dark, recessive borders — at tract grain white outlines drown
        // out the fill, so keep them faint and thin there.
        getLineColor: [12, 14, 22, isFine(mapLevel) ? 70 : 130],
        lineWidthMinPixels: isFine(mapLevel) ? 0.4 : 0.8,
        updateTriggers: {
          getFillColor: [metric, metricByGeoid, stops, distinctById],
          getElevation: [extruded, metric, metricByGeoid, stops, densityHi],
        },
      }),
      ...overlays,
    ]
  }, [polys, metricByGeoid, metric, valueOf, stops, extruded, elevationOf, densityHi, opacity, mapLevel, isDark, ink, tileUrl, borders, rail, bus, countyBorders, muniBorders, wardBorders, wardLabels, ldPolys, cdPolys, distinctById, sel, selKind, peers, viewport.zoom >= 12, zoomStep, hover, hoverCtx])


  // Click a region to drive the detail chart below: set the shared state,
  // and county where the GEOID carries it (county/tract/cousub embed
  // SSCCC; state and place GEOIDs don't, so clear county there).
  const onClick = useCallback((info: PickingInfo) => {
    if (justFocused()) return
    // A tap on a line or stop says what it is (there's no hover on touch screens).
    if (info.layer && TRANSIT_LAYERS.has(info.layer.id)) {
      setTip(transitTip(info, routeInfo, bus?.frequentPerHour ?? 4))
      return
    }
    const f = info.object as PolygonFeature | undefined
    if (!f?.id) {
      // Empty map (off-state, water): unpin. Region pages own their focus.
      if (!onRegionClick && (countyFips || muni)) {
        setCountyFips('')
        setMuni('')
      }
      return
    }
    // A district's page, from any map.
    const page = isDistrict(mapLevel) && juris?.[`${mapLevel}:${f.id}`]?.path
    if (page) return openFromMap(withMapSettings(page))
    // On a district's page, outside the district, the map shows its neighbors' labels: open the one clicked in.
    if (focus && sel && isDistrict(selKind) && info.coordinate) {
      const [lon, lat] = info.coordinate
      const polys = selKind === 'ld' ? ldPolys : selKind === 'cd' ? cdPolys : cocomPolys
      const there = !containsPoint(sel, lon, lat) && findContaining(polys, lon, lat)
      const next = there && juris?.[`${selKind}:${there.id}`]?.path
      if (next) return openFromMap(withMapSettings(next))
    }
    if (onRegionClick) {
      onRegionClick(f, mapLevel, hover?.f.id === f.id ? hoverCtx : null)
      return
    }
    setStateFips(f.id.slice(0, 2))
    const carriesCounty = mapLevel === 'county' || mapLevel === 'cousub' || isFine(mapLevel)
    setCountyFips(carriesCounty ? f.id.slice(2, 5) : '')
    // MCD/place clicks select that municipality (scopes the counters).
    setMuni(mapLevel === 'cousub' || mapLevel === 'place' ? f.id : '')
  }, [setStateFips, setCountyFips, setMuni, countyFips, muni, mapLevel, onRegionClick, hover, hoverCtx, juris, justFocused, focus, sel, selKind, ldPolys, cdPolys, cocomPolys, routeInfo, bus])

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
  /** Stats for any NJ jurisdiction, ward and district estimates included. */
  const jurisStats = useCallback((key: string): BandStats | null => {
    const j = juris?.[key]
    return j?.hh ? { cf: j.cf / j.hh, v4: j.v4 / j.hh, total: j.hh, totalVeh: j.veh } : null
  }, [juris])

  const hoverKind = HOVER_KIND[mapLevel]
  const hovered: Hovered | undefined = hover && !overSel(hover.f) ? {
    kind: hoverKind,
    title: tooltipMetric?.name.split(/[;,]/)[0]
      ?? `${mapLevel === 'tract' ? 'Census Tract ' : ''}${hover.f.properties?.NAME ?? hover.f.id}`,
    metric: tooltipMetric,
    transit: tooltipMetric?.transit,
    members: isDistrict(hoverKind) ? seatsFor(electeds, `${hoverKind}:${hover.f.id}`) : undefined,
    officials: hoverKind === 'unit' ? [] : officialsOf(`${hoverKind}:${hover.f.id}`),
    outside: hover.outside && !peers,
  } : undefined

  const selKey = sel && `${selKind}:${sel.id}`
  const hoverBands = useMemo(() => {
    if (!hover || !hoverCtx) return []
    const { county, muni, ward } = hoverCtx
    const wardRollup = wardMetricFor(ward?.id)
    // Over a tract's water (see `tractWard`), look districts up from inside its ward or itself.
    const inland = labelPoint(ward ?? hover.f)
    const districtId = (polys: PolygonFeature[] | null) => !isFine(mapLevel) ? undefined
      : (findContaining(polys, hover.lon, hover.lat) ?? (inland ? findContaining(polys, ...inland) : null))?.id
    return containingBands({
      ward: ward && { id: ward.id, name: String(ward.properties?.NAME ?? '') },
      wardStats: wardRollup?.metric,
      wardTracts: wardRollup?.n,
      muni: muni && { id: muni.id, name: String(muni.properties?.NAME ?? '') },
      muniStats: muni && muniRollup?.get(muni.id),
      county: county && { id: county.id, name: `${county.properties?.NAME} County` },
      countyStats: county && countyRollup?.get(county.id),
      districts: { cocom: districtId(cocomPolys), ld: districtId(ldPolys), cd: districtId(cdPolys) },
      districtStats: jurisStats,
      officials: officialsOf,
      selected: selKey,
    })
  }, [hover, hoverCtx, mapLevel, wardMetricFor, muniRollup, countyRollup, cocomPolys, ldPolys, cdPolys, jurisStats, officialsOf, selKey])

  // The selection's band, and the regions containing it (shown when nothing's hovered).
  const selected = useMemo(() => {
    if (!sel || selPending) return null
    const { id } = sel
    const isWard = selKind === 'ward'
    const ward = isWard ? wardMetricFor(id) : null
    const levelMatches = (selKind === 'county' && mapLevel === 'county') || (selKind === 'muni' && mapLevel === muniLevel)
    const metric = isWard ? ward?.metric
      : levelMatches ? metricByGeoid?.get(id)
      : selKind === 'county' ? countyRollup?.get(id)
      : selKind === 'muni' ? muniRollup?.get(id)
      : undefined
    const key = `${selKind}:${id}`
    const band: Band = {
      kind: selKind,
      label: juris?.[key]?.name ?? (metric?.name.split(/[;,]/)[0] || String(sel.properties?.NAME ?? '')),
      stats: metric ?? jurisStats(key),
      note: ward ? `≈ from ${ward.n} tract${ward.n === 1 ? '' : 's'}` : undefined,
      transit: transitOf(key),
      officials: officialsOf(key),
      members: isDistrict(selKind) ? seatsFor(electeds, key) : undefined,
    }
    const muniId = isWard ? sel.properties?.MUNI : undefined
    const muniF = isWard ? muniPolys?.find((m) => m.id === muniId) : undefined
    const cousubId = muniId ?? (selKind === 'muni' && id.length === 10 ? id : undefined)
    const p = !cousubId && selKind === 'muni' ? labelPoint(sel) : null
    const county = cousubId
      ? countyById.get(cousubId.slice(0, 5))
      : p ? findContaining(countyPolys, p[0], p[1]) ?? undefined : undefined
    const bands = containingBands({
      muni: muniF && { id: muniF.id, name: String(muniF.properties?.NAME ?? '') },
      muniStats: muniF && muniRollup?.get(muniF.id),
      county: county && { id: county.id, name: `${county.properties?.NAME} County` },
      countyStats: county && countyRollup?.get(county.id),
      officials: officialsOf,
      selected: key,
    })
    return { band, bands }
  }, [sel, selPending, selKind, mapLevel, muniLevel, wardMetricFor, metricByGeoid, countyRollup, muniRollup, muniPolys, countyById, countyPolys, officialsOf, electeds, transitOf, juris, jurisStats])
  const info = {
    selected: selected?.band,
    hovered,
    bands: hovered ? hoverBands : selected?.bands ?? [],
    unpinHint: onRegionClick ? undefined : `Pinned · ${noHover ? 'tap' : 'click'} an empty spot on the map to clear`,
  }

  // Names on the map: its own regions', and any districts outlined over them.
  const labels = useMemo<MapLabel[]>(() => {
    const value = (id: string) => {
      const m = distinct ? undefined : metricByGeoid?.get(id)
      const v = m && metricOf(m, metric)
      return v === undefined ? undefined : fmtMetric(metric, v)
    }
    const districts = (['ld', 'cd'] as const).flatMap((kind) => {
      const own = mapLevel === kind
      if (!own && !borders.includes(kind === 'ld' ? 'l' : 'd')) return []
      return ((kind === 'ld' ? ldPolys : cdPolys) ?? []).map((feature): MapLabel => {
        const n = String(Number(feature.id.slice(2)))
        const key = `${kind}:${feature.id}`
        return {
          id: key, feature, kind,
          name: `${kind.toUpperCase()}-${n}`,
          short: n,
          value: own ? value(feature.id) : undefined,
          seats: own ? seatsFor(electeds, key) : undefined,
        }
      })
    })
    const named = mapLevel === 'county' || mapLevel === 'cousub' || mapLevel === 'place'
      ? (polys ?? []).filter((f) => !stateFips || f.id.startsWith(stateFips)).map((feature): MapLabel => ({
          id: feature.id, feature, name: String(feature.properties?.NAME ?? ''), value: value(feature.id),
        }))
      : []
    return [...districts, ...named]
  }, [mapLevel, borders, ldPolys, cdPolys, polys, stateFips, electeds, distinct, metricByGeoid, metric])

  // What's on screen, for the legend: lines with nothing in view get no key.
  const inView = useMemo<Box | null>(() => {
    const el = canvasRef.current
    if (!el?.offsetWidth || !el.offsetHeight) return null
    const { longitude, latitude, zoom } = viewport
    return new WebMercatorViewport({ width: el.offsetWidth, height: el.offsetHeight, longitude, latitude, zoom }).getBounds() as Box
  }, [viewport, sizeTick])
  const railBoxes = useMemo(() => rail?.lines.map((l) => [l.kind, pathBox(l.path)] as const), [rail])
  const busBoxes = useMemo(() => bus?.lines.map((l) => pathBox(l.path)), [bus])
  const shown = useMemo(() => {
    const any = (bs: Box[] | undefined) => !inView || !!bs?.some((b) => overlaps(b, inView))
    return {
      rail: new Set((railBoxes ?? []).filter(([, b]) => any([b])).map(([k]) => k)),
      bus: any(busBoxes),
      stops: !!bus && zoomStep >= 13 && (!inView || bus.stops.some(([x, y]) => overlaps([x, y, x, y], inView))),
    }
  }, [inView, railBoxes, busBoxes, bus, zoomStep])

  // What the lines are, in the order they're drawn, top first. Not the selection's outline, nor the edges of the
  // map's own regions: those explain themselves.
  const lineKeys = useMemo<LineKey[]>(() => {
    const on = (b: Border) => borders.includes(b)
    return [
      ...(on('r') && rail ? (Object.keys(RAIL_KEYS) as RailKind[]).filter((k) => shown.rail.has(k)).map((k) => RAIL_KEYS[k]) : []),
      on('u') && shown.bus && BUS_KEYS[0],
      on('u') && shown.stops && BUS_KEYS[1],
      on('l') && ldPolys && mapLevel !== 'ld' && { label: 'Legislative districts (LD)', color: LD_INK, width: 2.5 },
      on('d') && cdPolys && mapLevel !== 'cd' && { label: 'Congressional districts (CD)', color: CD_INK, width: 2.5 },
      on('c') && countyPolys && mapLevel !== 'county' && { label: 'Counties', color: ink, width: 2.5 },
      on('m') && muniPolys && mapLevel !== 'cousub' && { label: 'Towns and cities', color: ink, width: 1.2 },
      on('w') && wardPolys && { label: 'Wards', color: WARD_INK, width: 1.5 },
    ].filter((k): k is LineKey => !!k)
  }, [borders, rail, ldPolys, cdPolys, countyPolys, muniPolys, wardPolys, ink, mapLevel, shown])

  if (error) return <div className="error">Error: {error}</div>

  // A phone, or a map in half the page: details and the legend go under the map, and options fold away.
  const cramped = (canvasRef.current?.offsetWidth ?? Infinity) < 700
  const dock = narrow || cramped
  const noun = LEVEL_NOUN[mapLevel]
  const tap = noHover ? 'Tap' : 'Click'
  const opens = isDistrict(mapLevel) || onRegionClick ? 'open it' : 'select it'
  const legend = metricByGeoid && polys && (
    <MapLegend
      docked={dock}
      title={distinct ? `Each ${noun}` : `${METRIC_LABEL[metric]}, by ${noun}`}
      ticks={distinct ? undefined : stops.map((v) => fmtMetric(metric, v))}
      gradient={rampCss(GREEN_IS_HIGH[metric])}
      note={distinct ? 'Colors only tell neighbors apart'
        : <>
            {metric === 'freq' && <div>Frequent: 4+ an hour at midday</div>}
            {extruded && <div>Height: {COUNT_LABEL[metric]}</div>}
          </>}
      lines={lineKeys}
    />
  )

  return (
    <div className="map-explorer">
      <div className={`map-canvas ${focused ? 'focused' : ''}`} ref={canvasRef}>
        <DeckGL
          viewState={viewport}
          controller={{ touchRotate: true }}
          layers={layers}
          onHover={onHover}
          onClick={onClick}
          pickingRadius={4}
          onViewStateChange={({ viewState }) => {
            if (isPitchingRef.current || scrollingPast()) return  // touch-pitch owns the camera mid-gesture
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
        {tip && (
          <div
            className="map-tip"
            style={tip.x > (canvasRef.current?.offsetWidth ?? 0) - 300
              ? { right: (canvasRef.current?.offsetWidth ?? 0) - tip.x + 14, top: tip.y + 14 }
              : { left: tip.x + 14, top: tip.y + 14 }}
          >
            <strong>{tip.title}</strong>
            {tip.rows.map((r) => <div key={r}>{r}</div>)}
          </div>
        )}
        <MapLabels labels={labels} viewport={viewport} first={isDistrict(selKind) && sel ? `${selKind}:${sel.id}` : sel?.id} />
        <div className={`map-hint ${hint ? 'on' : ''}`} role="status">
          {hint === 'focus' && (noHover ? 'Tap the map to move it with one finger' : 'Click the map to zoom by scrolling')}
          {hint === 'open' && `${noHover ? '' : 'Scroll to zoom. '}${tap} a ${isFine(mapLevel) && onRegionClick ? 'place' : noun} to ${opens}.`}
        </div>
        {!dock && (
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
        {!dock && legend}
      </div>
      {dock && legend}
      {dock && (
        <MapInfo
          docked
          {...info}
          hint="Tap a region for details"
        />
      )}
      <div className="map-toolbar">
        <Toggle
          prefix="level"
          options={MAP_LEVEL_OPTIONS.map((o) => (isDistrict(o.value) || o.value === 'bg' ? { ...o, disabled: stateFips !== '34' } : o))}
          value={mapLevel}
          onChange={(v) => {
            // Clear the override when picking the bar's current level, so
            // future bar-level changes propagate to the map automatically.
            setMapLevelOverride(v === defaultMapLevel(level, stateFips) ? undefined : v)
          }}
        />
        {dock && (
          <button className="reset-view opts-toggle" type="button" onClick={() => setShowOpts((o) => !o)}>
            {showOpts ? 'fewer options ▴' : 'more options ▾'}
          </button>
        )}
        {(!dock || showOpts) && <>
        <Toggle
          prefix="color"
          options={MAP_COLOR_OPTIONS.map((o) => ({
            ...o,
            disabled: o.value === 'distinct' ? !isDistrict(mapLevel) : isTransit(o.value) && !hasTransit,
          }))}
          value={distinct ? 'distinct' : metric}
          onChange={setColorBy}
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
          prefix="lines"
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
            { value: 'l', label: 'LD', tooltip: 'NJ legislative districts', disabled: stateFips !== '34' },
            { value: 'd', label: 'CD', tooltip: 'NJ congressional districts', disabled: stateFips !== '34' },
            { value: 'r', label: 'rail', tooltip: 'NJ TRANSIT rail and light rail, PATH and PATCO', disabled: stateFips !== '34' },
            { value: 'u', label: 'bus', tooltip: 'NJ TRANSIT bus routes (wider: more buses a day); stops when zoomed in, white where 4+ buses an hour stop at midday', disabled: stateFips !== '34' },
          ]}
          values={borders}
          onChange={(v) => setBorders(sameSet(v, defaultBorders) ? undefined : v)}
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
            const b = (fitSel && selBBox) || levelBBox
            if (!(b && frame(b))) setViewport(DEFAULT_VIEWPORT)
          }}
          title="Fit map to the selected region (or all of the current data)"
        >reset view</button>
      </div>
    </div>
  )
}
