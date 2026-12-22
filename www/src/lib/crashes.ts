import { useJson } from './useJson'
import { STATE_FIPS } from './juris'

/** Per year, averaged over `years` (`hhvs crash-stats`). */
export interface CrashStats {
  /** Crashes reported to police. */
  n: number
  /** People killed, seriously injured, injured. */
  k: number
  si: number
  i: number
  /** Pedestrians and cyclists killed. */
  pk: number
  bk: number
  /** Crash-involved vehicles, and those with disabling damage. */
  veh: number
  dis: number
}

/** `crashes_<state>.json`: NJDOT police reports, via the crashes project. */
export interface CrashesFile {
  source: string
  years: [number, number]
  juris: Record<string, CrashStats>
}

/** A place's share of the vehicles disabled in NJ crashes. */
export interface CrashShare {
  /** Disabled vehicles a year, here and statewide. */
  dis: number
  njDis: number
  years: [number, number]
}

export function useCrashes(st = STATE_FIPS): CrashesFile | null {
  return useJson<CrashesFile>(st === '34' ? `/data/crashes_${st}.json` : '')
}

export function useCrashShare(jkey: string, st = STATE_FIPS): CrashShare | undefined {
  const file = useCrashes(st)
  const here = file?.juris[jkey]
  const nj = file?.juris[`state:${st}`]
  return here && nj ? { dis: here.dis, njDis: nj.dis, years: file.years } : undefined
}
