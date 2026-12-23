import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { S2CellId, S2LatLng } from 'nodes2ts'

const { cos, floor, ceil, log2, max, min, PI, pow, round, sqrt } = Math

/** crashes.hccs.dev's crash-cells service: NJ crashes counted by S2 cell, for
 *  a level, years and an area. Its response format is what this module (and
 *  `specs/` in the crashes repo) agree on. */
const CELLS_API = 'https://crashes-cells.hccs.dev/v1/cells'
/** The level-4 S2 cells New Jersey spans: the service reads one file per shard. */
const NJ_SHARDS = '89b,89d'
/** Past this many cells, the service rolls up to a coarser level (and says which). */
const MAX_CELLS = 12_000

/** Average S2 cell edge in meters, by level (https://s2geometry.io/resources/s2cell_statistics.html). */
export const S2_EDGE_M: Record<number, number> = {
  10: 7656, 11: 3828, 12: 1914, 13: 957, 14: 478, 15: 239, 16: 120, 17: 60, 18: 30,
}
const MIN_LEVEL = 11
const MAX_LEVEL = 18
/** About how wide a cell should be on screen, in pixels. */
const TARGET_PX = 9

/** Meters per pixel at `zoom` and `lat` (deck.gl's 512-pixel world). */
export function metersPerPixel(zoom: number, lat: number): number {
  return 40_075_016.686 * cos(lat * PI / 180) / (512 * pow(2, zoom))
}

/** The finest level whose cells are at least `TARGET_PX` wide on screen. */
export function levelFor(zoom: number, lat: number): number {
  const mpp = metersPerPixel(zoom, lat)
  for (let l = MAX_LEVEL; l > MIN_LEVEL; l--) if (S2_EDGE_M[l] >= TARGET_PX * mpp) return l
  return MIN_LEVEL
}

export type Rect = [number, number, number, number]

/** `r` grown by a quarter on each side, then snapped out to a grid about 24
 *  cells wide, so small pans ask for the same area (one cached response). */
export function requestRect(r: Rect, level: number): Rect {
  const step = pow(2, round(log2(S2_EDGE_M[level] * 24 / 111_000)))
  const [w, s, e, n] = r
  const dx = (e - w) / 4
  const dy = (n - s) / 4
  return [floor((w - dx) / step) * step, floor((s - dy) / step) * step, ceil((e + dx) / step) * step, ceil((n + dy) / step) * step]
}

export interface CrashCell {
  id: string
  lon: number
  lat: number
  /** Crashes: fatal, injuring a pedestrian or cyclist, injuring others, and the rest (property damage). */
  fatal: number
  pedInj: number
  otherInj: number
  pdo: number
  total: number
  /** People killed, and pedestrians among them. */
  killed: number
  killedPed: number
  fatalYears?: number[]
  street?: string
  cross?: string
  muni?: string
  county?: string
}

interface CellRow {
  cellid: string
  n_fatal: number
  n_inj_ped: number
  n_inj_other: number
  n_pdo: number
  n_killed?: number
  n_killed_ped?: number
  fatal_years?: number[]
  sld_name?: string
  cross_sld_name?: string
  mun?: string
  county?: string
}

interface CellsResponse {
  res: number
  year_range: [number, number]
  data_version: string
  cells: CellRow[]
}

export interface CrashCells {
  /** The level served: coarser than asked when the area had too many cells. */
  level: number
  years: [number, number]
  cells: CrashCell[]
}

function center(token: string): [number, number] {
  const ll = S2LatLng.fromPoint(S2CellId.fromToken(token).toPoint())
  return [ll.lngDegrees, ll.latDegrees]
}

async function fetchCells(level: number, years: [number, number], rect: Rect, signal: AbortSignal): Promise<CrashCells> {
  const [w, s, e, n] = rect
  const params = new URLSearchParams({
    cells: NJ_SHARDS,
    res: String(level),
    years: `${years[0]}-${years[1]}`,
    polygon: [w, s, e, s, e, n, w, n].map((x) => +x.toFixed(5)).join(','),
    maxCells: String(MAX_CELLS),
    labels: 'full',
  })
  const r = await fetch(`${CELLS_API}?${params}`, { signal })
  if (!r.ok) throw new Error(`crash cells: HTTP ${r.status}`)
  const body = await r.json() as CellsResponse
  return {
    level: body.res,
    years: body.year_range,
    cells: body.cells.map((c) => {
      const [lon, lat] = center(c.cellid)
      return {
        id: c.cellid,
        lon,
        lat,
        fatal: c.n_fatal,
        pedInj: c.n_inj_ped,
        otherInj: c.n_inj_other,
        pdo: c.n_pdo,
        total: c.n_fatal + c.n_inj_ped + c.n_inj_other + c.n_pdo,
        killed: c.n_killed ?? 0,
        killedPed: c.n_killed_ped ?? 0,
        fatalYears: c.fatal_years,
        street: c.sld_name,
        cross: c.cross_sld_name,
        muni: c.mun,
        county: c.county,
      }
    }),
  }
}

/** Crash cells at `level` for `years` within `rect`; the last response stays up while the next loads. */
export function useCrashCells(level: number, years: [number, number], rect: Rect | null) {
  return useQuery({
    queryKey: ['crash-cells', level, years[0], years[1], rect],
    queryFn: ({ signal }) => fetchCells(level, years, rect!, signal),
    enabled: !!rect,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    // The service sometimes answers 500 for a minute or two.
    retry: 2,
  })
}

/** Severity tier: what colors a cell. */
export type Tier = 'fatal' | 'injury' | 'pdo'
export const tierOf = (c: CrashCell): Tier => c.fatal ? 'fatal' : c.pedInj + c.otherInj ? 'injury' : 'pdo'

/** A high percentile of cells' crash counts: dot sizes are relative to it. */
export function refCount(cells: CrashCell[], q = 0.98): number {
  if (!cells.length) return 1
  const t = cells.map((c) => c.total).sort((a, b) => a - b)
  return max(1, t[min(t.length - 1, floor(q * t.length))])
}

export const dotScale = (total: number, ref: number) => sqrt(min(total / ref, 1.6))
