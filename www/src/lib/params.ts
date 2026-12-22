import { codeParam } from 'use-prms'
import type { Param } from 'use-prms'
import type { Release, GeoLevel } from './types'

export type Theme = 'dark' | 'light' | 'system'
// ?T=l|s (default 'dark' → omitted). Matches the pre-paint script in
// `index.html` so first-paint never flashes the wrong theme.
export const themeParam = codeParam<Theme>('dark', [
  ['dark', 'd'],
  ['light', 'l'],
  ['system', 's'],
])

// ?r=1y / 5y (default 5y → omitted from URL)
export const releaseParam = codeParam<Release>('5Y', [
  ['5Y', '5y'],
  ['1Y', '1y'],
])

// ?l=s / c / p / cs (default state → omitted)
export const levelParam = codeParam<GeoLevel>('cousub', [
  ['cousub', 'cs'],
  ['state', 's'],
  ['county', 'c'],
  ['place', 'p'],
])

// ?mv=cf|v4|pc|r|fb|id (default cf → omitted)
// Map-view metric: which value to color the choropleth by. `rail` / `freq` (NJ)
// are the share of homes near a rail station / a frequent bus. `distinct`
// (district levels only) shows no value: each district just differs from its
// neighbors.
export type MapMetric = 'cf' | 'v4' | 'pcap' | 'rail' | 'freq'
export type MapColor = MapMetric | 'distinct'
export const mapColorParam = codeParam<MapColor>('cf', [
  ['cf', 'cf'],
  ['v4', 'v4'],
  ['pcap', 'pc'],
  ['rail', 'r'],
  ['freq', 'fb'],
  ['distinct', 'id'],
])

// ?ml=c|cs|p|t|ld|cd — explicit map polygon level. When unset, the map
// follows the bar chart's `?l=` (with a state→county fallback for
// sub-state levels without a state selected). Bar can't render
// tracts (too many) so tract is a map-only option, as are NJ's legislative and
// congressional districts (the default on those districts' own pages).
export type DistrictLevel = 'ld' | 'cd'
export type MapLevel = 'state' | 'county' | 'cousub' | 'place' | 'tract' | 'bg' | DistrictLevel
export const mapLevelParam: Param<MapLevel | undefined> = {
  encode: (v) => {
    if (!v) return undefined
    return ({ state: 's', county: 'c', cousub: 'cs', place: 'p', tract: 't', bg: 'bg', ld: 'ld', cd: 'cd' } as const)[v]
  },
  decode: (e) => {
    if (!e) return undefined
    return ({ s: 'state', c: 'county', cs: 'cousub', p: 'place', t: 'tract', bg: 'bg', ld: 'ld', cd: 'cd' } as const)[e]
  },
}

// ?llz=<lat> <lon> <zoom>[ <pitch> <bearing>] viewport state for the map view.
// Spaces are URL-encoded as `+`. Format mirrors `crashes`/JCT for muscle memory.
export interface Viewport {
  longitude: number
  latitude: number
  zoom: number
  pitch?: number
  bearing?: number
}
export const DEFAULT_VIEWPORT: Viewport = { longitude: -96, latitude: 38, zoom: 3.4 }
export const llzParam: Param<Viewport> = {
  encode: (v) => {
    if (
      v.longitude === DEFAULT_VIEWPORT.longitude &&
      v.latitude === DEFAULT_VIEWPORT.latitude &&
      v.zoom === DEFAULT_VIEWPORT.zoom &&
      !v.pitch && !v.bearing
    ) return undefined
    const parts = [v.latitude.toFixed(4), v.longitude.toFixed(4), v.zoom.toFixed(2)]
    if (v.pitch || v.bearing) {
      parts.push((v.pitch ?? 0).toFixed(0))
      parts.push((v.bearing ?? 0).toFixed(0))
    }
    return parts.join(' ')
  },
  decode: (e) => {
    if (!e) return DEFAULT_VIEWPORT
    const parts = e.split(/\s+/).map(Number)
    if (parts.length < 3 || parts.some(Number.isNaN)) return DEFAULT_VIEWPORT
    return {
      latitude: parts[0],
      longitude: parts[1],
      zoom: parts[2],
      pitch: parts[3],
      bearing: parts[4],
    }
  },
}

// ?3d — extruded 3D choropleth on the map (default off → omitted)
export const extrudeParam: Param<boolean> = {
  encode: (v) => (v ? '1' : undefined),
  decode: (e) => e === '1',
}

// ?v=p / n / pc (default p → omitted from URL)
//   pct  = stacked % (each bar is bucket-share-of-households)
//   count = stacked counts (each bar is # households)
//   pcap = sorted single bar (total vehicles per capita, joined from B01003)
export type ViewMode = 'pct' | 'count' | 'pcap'
export const viewParam = codeParam<ViewMode>('pct', [
  ['pct', 'p'],
  ['count', 'n'],
  ['pcap', 'pc'],
])

// ?o=cf|t|v4 (default cf — % car-free, descending)
export type SortMode = 'cf' | 't' | 'v4'
export const sortParam = codeParam<SortMode>('cf', [
  ['cf', 'cf'],
  ['t',  't'],
  ['v4', 'v4'],
])

// Year (numeric), default 2024 (latest published)
export const yearParam: Param<number> = {
  encode: (v) => (v === 2024 ? undefined : String(v)),
  decode: (e) => (e ? Number(e) : 2024),
}

// State FIPS prefix (2 chars, or '' for all). Default 34 = NJ.
export const stateParam: Param<string> = {
  encode: (v) => (v === '34' ? undefined : v || ''),
  decode: (e) => (e === undefined ? '34' : e),
}

// County FIPS (3-char, within state) for cousub/place filtering, and the
// counters' / map's selected county. Default '' = the whole state.
export const countyParam: Param<string> = {
  encode: (v) => v || undefined,
  decode: (e) => e ?? '',
}

// ?m=<geoid> — selected municipality (MCD `SSCCCNNNNN` or place `SSNNNNN`).
// Most specific selection; drives the counters. Default '' = none.
export const muniParam: Param<string> = {
  encode: (v) => v || undefined,
  decode: (e) => e ?? '',
}

// ?op=<0..100> — map region-layer opacity, in percent (default 65 → omitted).
export const DEFAULT_OPACITY = 65
export const opacityParam: Param<number> = {
  encode: (v) => (v === DEFAULT_OPACITY ? undefined : String(v)),
  decode: (e) => {
    const n = e === undefined ? NaN : Number(e)
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : DEFAULT_OPACITY
  },
}

// ?b=<letters> — lines drawn over the choropleth: c = county, m = municipality;
// NJ only: w = ward, l / d = legislative / congressional district, r = rail,
// u = bus. `-` = none. Omitted = the default for the map's level.
export type Border = 'c' | 'm' | 'w' | 'l' | 'd' | 'r' | 'u'
export const BORDERS: Border[] = ['c', 'm', 'w', 'l', 'd', 'r', 'u']
export const bordersParam: Param<Border[] | undefined> = {
  encode: (v) => v && (BORDERS.filter((b) => v.includes(b)).join('') || '-'),
  decode: (e) => (e === undefined ? undefined : BORDERS.filter((b) => e.includes(b))),
}

// ?h=<vh> — map canvas height in viewport-height units, set by dragging the
// canvas's resize handle. Absent = the CSS default (`.map-canvas`).
export const heightParam: Param<number | undefined> = {
  encode: (v) => (v === undefined ? undefined : String(v)),
  decode: (e) => {
    const n = e === undefined ? NaN : Number(e)
    return Number.isFinite(n) && n >= 20 && n <= 100 ? n : undefined
  },
}

// ?since=YYYY-MM-DD / ?until=YYYY-MM-DD — the counters' date range.
// `since` defaults to Jan 1 of the current year (YTD); `until` defaults to
// now (live ticking). '' = default, omitted from the URL.
const ymdParam: Param<string> = {
  encode: (v) => v || undefined,
  decode: (e) => (e && /^\d{4}-\d{2}-\d{2}$/.test(e) ? e : ''),
}
export const sinceParam = ymdParam
export const untilParam = ymdParam
