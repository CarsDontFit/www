import { STATES } from './states'
import type { GeoLevel } from './types'
import type { CrashShare } from './crashes'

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
  /** How `perVehicle` was reached. */
  basis: string
  sources: { label: string; url: string }[]
  /** A place's own annual figure, where there's data for one, replacing vehicles × `perVehicle`. */
  local?: (s: { crashes?: CrashShare }) => { perYear: number; basis: string; sources: { label: string; url: string }[] } | undefined
}

const fmt0 = (v: number) => Math.round(v).toLocaleString('en-US')

const LOAN_INTEREST = 3_000_000_000
const GALLONS = 3_440_000_000
const TOTALED = 85_000
const ACV = 13_700

export const COUNTERS: CounterSpec[] = [
  {
    key: 'ownership',
    label: 'Spent on car ownership',
    perVehicle: 12_000,
    prefix: '$',
    basis: '$12K per vehicle a year',
    sources: [{ label: 'AAA', url: 'https://www.aaa.com/autorepair/articles/breaking-down-the-cost-of-car-ownership' }],
  },
  {
    key: 'interest',
    label: 'Interest paid on car loans',
    perVehicle: LOAN_INTEREST / NJ_VEHICLES,
    prefix: '$',
    basis: `≈$${fmt0(LOAN_INTEREST / NJ_VEHICLES)} per vehicle a year: NJ’s ≈$3B (6.5% APR on $46.5B of car loans) over its 6.6M vehicles`,
    sources: [{ label: 'NY Fed', url: 'https://www.newyorkfed.org/microeconomics/hhdc' }],
  },
  {
    key: 'gas',
    label: 'Gallons of gasoline burned',
    perVehicle: GALLONS / NJ_VEHICLES,
    suffix: ' gal',
    basis: `≈${fmt0(GALLONS / NJ_VEHICLES)} gal per vehicle a year: NJ’s 3.44B over its 6.6M vehicles`,
    sources: [{ label: 'NJ.com', url: 'https://www.nj.com/business/2026/02/the-real-reason-your-nj-gas-costs-keep-changing-its-not-just-the-price-per-gallon.html?gift=b6bf3872-a3b9-4237-b2c9-c24b308fa9c7' }],
  },
  {
    key: 'totaled',
    label: 'Value of vehicles totaled',
    perVehicle: TOTALED * ACV / NJ_VEHICLES,
    prefix: '$',
    basis: `≈$${fmt0(TOTALED * ACV / NJ_VEHICLES)} per vehicle a year: NJ’s ≈85K total losses × ≈$13.7K each, over its 6.6M vehicles`,
    sources: [{ label: 'CCC', url: 'https://www.cccis.com/reports/crash-course-2025/q4' }],
    local: ({ crashes }) => {
      if (!crashes) return undefined
      const n = TOTALED * crashes.dis / crashes.njDis
      const [y0, y1] = crashes.years
      return {
        perYear: n * ACV,
        basis: `≈${fmt0(n)} vehicles a year totaled in crashes here × ≈$13.7K each: NJ’s ≈85K total losses, divided by where vehicles were disabled in crashes (police reports, ${y0}–${y1})`,
        sources: [
          { label: 'CCC', url: 'https://www.cccis.com/reports/crash-course-2025/q4' },
          { label: 'NJDOT via crashes.hccs.dev', url: 'https://crashes.hccs.dev' },
        ],
      }
    },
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
