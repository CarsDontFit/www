import { useEffect, useState } from 'react'

export interface PlaceEntry {
  /** 5-char place FIPS within state. Concat with state FIPS → 7-char place GEOID. */
  p: string
  /** Full place name with type suffix, e.g. "Hoboken city". */
  n: string
  /** Place class FIPS code (C5 = incorporated, U1 = CDP, etc.). */
  c: string
}

export interface CountyEntry {
  /** 3-char county FIPS within state. */
  fips: string
  /** Short county name without "County"/"Parish"/etc. suffix. */
  name: string
  /** Places primarily in this county (multi-county places appear in every county they overlap). */
  places: PlaceEntry[]
}

export type PlacesByCounty = Record<string, { name: string; places: PlaceEntry[] }>

/**
 * Loads the per-state places-by-county index. Returns an array of CountyEntry
 * sorted by county name.
 *
 * Data file: `/data/places_by_county_<state>.json`. See `hhvs places-by-county`.
 */
export function usePlacesByCounty(stateFips: string): {
  counties: CountyEntry[]
  loading: boolean
  error: string | null
} {
  const [data, setData] = useState<CountyEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!stateFips) {
      setData([])
      setLoading(false)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/data/places_by_county_${stateFips}.json`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`)
        const json = (await r.json()) as PlacesByCounty
        if (cancelled) return
        const counties: CountyEntry[] = Object.entries(json)
          .map(([fips, v]) => ({ fips, name: v.name, places: v.places }))
          .sort((a, b) => a.name.localeCompare(b.name))
        setData(counties)
      })
      .catch((e) => {
        if (!cancelled) setError(String(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [stateFips])

  return { counties: data, loading, error }
}
