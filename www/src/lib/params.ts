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

// ?mv=cf|v4|pc (default cf → omitted)
// Map-view metric: which value to color the choropleth by.
export type MapMetric = 'cf' | 'v4' | 'pcap'
export const mapMetricParam = codeParam<MapMetric>('cf', [
  ['cf', 'cf'],
  ['v4', 'v4'],
  ['pcap', 'pc'],
])

// ?ml=c|cs|p|t — explicit map polygon level. When unset, the map
// follows the bar chart's `?l=` (with a state→county fallback for
// sub-state levels without a state selected). Bar can't render
// tracts (too many) so tract is a map-only option.
export type MapLevel = 'state' | 'county' | 'cousub' | 'place' | 'tract'
export const mapLevelParam: Param<MapLevel | undefined> = {
  encode: (v) => {
    if (!v) return undefined
    return ({ state: 's', county: 'c', cousub: 'cs', place: 'p', tract: 't' } as const)[v]
  },
  decode: (e) => {
    if (!e) return undefined
    return ({ s: 'state', c: 'county', cs: 'cousub', p: 'place', t: 'tract' } as const)[e]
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

// County FIPS (3-char, within state) for cousub/place filtering.
// Defaults to '017' = Hudson County, NJ — the project's home county.
// `?c=all` is the explicit "no county filter", so the clean default
// URL stays bare while still letting you opt out.
export const countyParam: Param<string> = {
  encode: (v) => (v === '017' ? undefined : v === '' ? 'all' : v),
  decode: (e) => (e === undefined ? '017' : e === 'all' ? '' : e),
}
