import { useMemo } from 'react'
import { useJson } from './useJson'
import { STATE_FIPS, type ElectedsFile, type JurisFile } from './juris'

export * from './juris'

export function useJuris(st = STATE_FIPS) {
  return useJson<JurisFile>(`/data/juris_${st}.json`)
}

export function useElecteds(st = STATE_FIPS) {
  return useJson<ElectedsFile>(`/data/electeds_${st}.json`)
}

/** Path → key index. */
export function useJurisByPath(file: JurisFile | null) {
  return useMemo(() => new Map(Object.entries(file?.juris ?? {}).map(([k, j]) => [j.path, k])), [file])
}
