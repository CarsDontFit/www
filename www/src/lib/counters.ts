import { STATES } from './states'
import type { GeoLevel } from './types'

/**
 * Per-vehicle annual rates, derived from the NJ figures in the HCCS
 * Q1-2026 offsite deck (`~/c/hccs/safe26`), which divide state totals by
 * ~6.6M registered NJ vehicles. Applied here to ACS household-vehicle
 * counts for any region, so a region's figure = its vehicles × rate.
 */
const NJ_VEHICLES = 6_600_000

export interface CounterSpec {
  key: string
  label: string
  perVehicle: number
  prefix?: string
  suffix?: string
  basis: string
  sources: { label: string; url: string }[]
}

export const COUNTERS: CounterSpec[] = [
  {
    key: 'ownership',
    label: 'Spent on car ownership',
    perVehicle: 12_000,
    prefix: '$',
    basis: '$12K / vehicle / yr',
    sources: [{ label: 'AAA', url: 'https://www.aaa.com/autorepair/articles/breaking-down-the-cost-of-car-ownership' }],
  },
  {
    key: 'interest',
    label: 'Interest paid on car loans',
    perVehicle: 3_000_000_000 / NJ_VEHICLES,
    prefix: '$',
    basis: 'NJ ≈$3B/yr (6.5% APR on $46.5B outstanding) ÷ 6.6M vehicles',
    sources: [{ label: 'NY Fed', url: 'https://www.newyorkfed.org/microeconomics/hhdc' }],
  },
  {
    key: 'gas',
    label: 'Gallons of gasoline burned',
    perVehicle: 3_440_000_000 / NJ_VEHICLES,
    suffix: ' gal',
    basis: 'NJ 3.44B gal/yr ÷ 6.6M vehicles',
    sources: [{ label: 'NJ.com', url: 'https://www.nj.com/business/2026/02/the-real-reason-your-nj-gas-costs-keep-changing-its-not-just-the-price-per-gallon.html?gift=b6bf3872-a3b9-4237-b2c9-c24b308fa9c7' }],
  },
  {
    key: 'totaled',
    label: 'Value of vehicles totaled',
    perVehicle: 1_164_500_000 / NJ_VEHICLES,
    prefix: '$',
    basis: 'NJ ≈85K totaled × ≈$13.7K ACV ÷ 6.6M vehicles',
    sources: [{ label: 'CCC', url: 'https://www.cccis.com/reports/crash-course-2025/q4' }],
  },
]

const MS_PER_YEAR = 365.2425 * 86_400_000

/** Years elapsed between two instants. */
export function yearsBetween(startMs: number, endMs: number): number {
  return Math.max(0, endMs - startMs) / MS_PER_YEAR
}

/** Local-midnight ms for a `YYYY-MM-DD` date. */
export function dateMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

export function ymd(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export type RegionLevel = 'us' | GeoLevel

export interface Region {
  level: RegionLevel
  /** GEOID to look up (empty for `us`). */
  geoid: string
  /** State FIPS, for per-state files and labels. */
  stateFips: string
  /** Parquet holding this region's B08201 rows. */
  url: string
}

/**
 * The most specific selected region: muni (`?m`) > county (`?c`) >
 * state (`?s`) > the whole US.
 */
export function selectedRegion(stateFips: string, countyFips: string, muni: string): Region {
  if (muni) {
    const level: GeoLevel = muni.length === 10 ? 'cousub' : 'place'
    const st = muni.slice(0, 2)
    return { level, geoid: muni, stateFips: st, url: `/data/b08201_5y_${level}_${st}.parquet` }
  }
  if (stateFips && countyFips) {
    return { level: 'county', geoid: stateFips + countyFips, stateFips, url: '/data/b08201_5y_county.parquet' }
  }
  if (stateFips) {
    return { level: 'state', geoid: stateFips, stateFips, url: '/data/b08201_5y_state.parquet' }
  }
  return { level: 'us', geoid: '', stateFips: '', url: '/data/b08201_5y_state.parquet' }
}

export function stateAbbr(fips: string): string {
  return STATES.find((s) => s[0] === fips)?.[1] ?? fips
}
