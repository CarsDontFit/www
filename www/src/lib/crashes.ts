import { useJson } from './useJson'
import { STATE_FIPS } from './juris'

/** `crash_damage_<state>.json` (`hhvs crash-damage`): crash-involved vehicles a year, per jurisdiction. */
export interface CrashDamageFile {
  source: string
  years: [number, number]
  juris: Record<string, { veh: number; dis: number }>
}

/** A place's share of the vehicles disabled in NJ crashes. */
export interface CrashShare {
  /** Disabled vehicles a year, here and statewide. */
  dis: number
  njDis: number
  years: [number, number]
}

export function useCrashShare(jkey: string, st = STATE_FIPS): CrashShare | undefined {
  const file = useJson<CrashDamageFile>(st === '34' ? `/data/crash_damage_${st}.json` : '')
  const here = file?.juris[jkey]
  const nj = file?.juris[`state:${st}`]
  return here && nj ? { dis: here.dis, njDis: nj.dis, years: file.years } : undefined
}
