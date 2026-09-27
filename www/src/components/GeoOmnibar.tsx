import { useEffect, useMemo, useState } from 'react'
import { useOmnibarEndpoint } from 'use-kbd'
import type { EndpointPagination, EndpointResponse, OmnibarEntry } from 'use-kbd'
import { useUrlState } from 'use-prms'
import { muniParam, stateParam } from '../lib/params'
import { STATES, STRONG_MCD_STATES } from '../lib/states'
import type { GeoLevel } from '../lib/types'

interface GeoOmnibarProps {
  setStateFips: (v: string) => void
  setCountyFips: (v: string) => void
  setLevel: (v: GeoLevel) => void
}

type CountyRow = [stateFips: string, countyFips: string, name: string]
/** `munis.json` rows: MCDs (`"c"`) in strong-MCD states, places (`"p"`) elsewhere.
 *  Place rows carry their county FIPS list (places can span counties). */
type MuniRow = [geoid: string, level: 'c' | 'p', name: string, typeWord: string, counties?: string[]]

/**
 * Registers three Omnibar endpoints:
 *  - "states": all 50 states + DC + PR territories. Selecting one navigates
 *    to that state's place/MCD view (auto-picked by `STRONG_MCD_STATES`).
 *  - "counties": all ~3,200 US counties. Selecting one drills to its
 *    place/MCD view filtered to that county.
 *  - "munis": ~37K municipalities (MCDs or places, per state). Selecting one
 *    also sets `?m`, which scopes the counters to it.
 *
 * No router — entries are action entries that mutate URL params via
 * the setters from the Explorer's `useUrlState` hooks.
 */
export function GeoOmnibar({ setStateFips, setCountyFips, setLevel }: GeoOmnibarProps) {
  const [, setMuni] = useUrlState('m', muniParam)
  // Rank the currently selected state's matches first (NJ by default).
  const [curState] = useUrlState('s', stateParam)
  // Static state list
  const stateEntries = useMemo<OmnibarEntry[]>(() => (
    STATES.map(([fips, abbr, name]) => ({
      id: `state:${fips}`,
      label: name,
      description: `${abbr} · ${fips}`,
      group: 'States',
      keywords: [abbr],
      handler: () => {
        setStateFips(fips)
        setCountyFips('')
        setMuni('')
        setLevel(STRONG_MCD_STATES.has(fips) ? 'cousub' : 'place')
      },
    }))
  ), [setStateFips, setCountyFips, setMuni, setLevel])

  // Lazily load all-counties index (74KB)
  const [counties, setCounties] = useState<CountyRow[]>([])
  useEffect(() => {
    let cancelled = false
    fetch('/data/counties.json')
      .then((r) => r.json() as Promise<CountyRow[]>)
      .then((rows) => { if (!cancelled) setCounties(rows) })
      .catch(() => { /* offline: skip county autocomplete */ })
    return () => { cancelled = true }
  }, [])

  const stateNameByFips = useMemo(() => (
    Object.fromEntries(STATES.map(([fips, , name]) => [fips, name]))
  ), [])

  const countyEntries = useMemo<OmnibarEntry[]>(() => (
    counties.map(([sf, cf, name]) => ({
      id: `county:${sf}${cf}`,
      label: `${name} County`,
      description: stateNameByFips[sf] ?? `state ${sf}`,
      group: 'Counties',
      keywords: [stateNameByFips[sf] ?? '', sf, cf],
      handler: () => {
        setStateFips(sf)
        setCountyFips(cf)
        setMuni('')
        setLevel(STRONG_MCD_STATES.has(sf) ? 'cousub' : 'place')
      },
    }))
  ), [counties, stateNameByFips, setStateFips, setCountyFips, setMuni, setLevel])

  // Lazily load the municipality index (~1.3MB, ~340KB gzipped)
  const [munis, setMunis] = useState<MuniRow[]>([])
  useEffect(() => {
    let cancelled = false
    fetch('/data/munis.json')
      .then((r) => r.json() as Promise<MuniRow[]>)
      .then((rows) => { if (!cancelled) setMunis(rows) })
      .catch(() => { /* offline: skip muni autocomplete */ })
    return () => { cancelled = true }
  }, [])

  const countyNameByGeoid = useMemo(() => (
    new Map(counties.map(([sf, cf, name]) => [sf + cf, name]))
  ), [counties])
  const stateAbbrByFips = useMemo(() => (
    Object.fromEntries(STATES.map(([fips, abbr]) => [fips, abbr]))
  ), [])

  const muniEntries = useMemo<OmnibarEntry[]>(() => (
    munis.map(([geoid, lvl, name, typeWord, placeCounties]) => {
      const sf = geoid.slice(0, 2)
      const isMcd = lvl === 'c'
      const cf = isMcd ? geoid.slice(2, 5) : ''
      const countyNames = (isMcd ? [cf] : placeCounties ?? [])
        .map((c) => countyNameByGeoid.get(sf + c))
        .filter((c): c is string => !!c)
      const abbr = stateAbbrByFips[sf] ?? sf
      const where = countyNames.length === 0 ? abbr
        : countyNames.length === 1 ? `${countyNames[0]} County, ${abbr}`
        : `${countyNames[0]} +${countyNames.length - 1} counties, ${abbr}`
      return {
        id: `muni:${geoid}`,
        label: name,
        description: [typeWord, where].filter(Boolean).join(' · '),
        group: 'Municipalities',
        keywords: [typeWord, ...countyNames, abbr, stateNameByFips[sf] ?? ''],
        handler: () => {
          setStateFips(sf)
          setCountyFips(cf)
          setMuni(geoid)
          setLevel(isMcd ? 'cousub' : 'place')
        },
      }
    })
  ), [munis, countyNameByGeoid, stateAbbrByFips, stateNameByFips, setStateFips, setCountyFips, setMuni, setLevel])

  const stateFilter = useMemo(() => filterFn(stateEntries, curState), [stateEntries, curState])
  const countyFilter = useMemo(() => filterFn(countyEntries, curState), [countyEntries, curState])
  const muniFilter = useMemo(() => filterFn(muniEntries, curState), [muniEntries, curState])

  useOmnibarEndpoint('states', {
    filter: stateFilter,
    group: 'States',
    minQueryLength: 1,
    pageSize: 10,
  })
  useOmnibarEndpoint('counties', {
    filter: countyFilter,
    group: 'Counties',
    minQueryLength: 1,
    pageSize: 20,
  })
  useOmnibarEndpoint('munis', {
    filter: muniFilter,
    group: 'Municipalities',
    minQueryLength: 2,
    pageSize: 20,
  })

  return null
}

/**
 * Token-AND match over label/description/keywords, ranked: exact label,
 * then label-prefix, then anywhere. So "jersey city" puts Jersey City
 * first, and "franklin somerset" narrows to Somerset County's Franklin.
 * Within a rank, entries in `preferState` (by the GEOID in their `id`) win.
 */
function filterFn(entries: OmnibarEntry[], preferState: string) {
  return (query: string, { offset, limit }: EndpointPagination): EndpointResponse => {
    const q = query.toLowerCase().trim()
    if (!q) return { entries: entries.slice(offset, offset + limit), total: entries.length }
    const tokens = q.split(/\s+/)
    const scored: [number, OmnibarEntry][] = []
    for (const e of entries) {
      const label = e.label.toLowerCase()
      const hay = [label, e.description?.toLowerCase() ?? '', ...(e.keywords ?? []).map((k) => k.toLowerCase())].join(' ')
      if (!tokens.every((t) => hay.includes(t))) continue
      const rank = label === q ? 0 : label.startsWith(q) ? 1 : label.startsWith(tokens[0]) ? 2 : 3
      const geoid = e.id.slice(e.id.indexOf(':') + 1)
      const preferred = !!preferState && geoid.startsWith(preferState)
      scored.push([rank * 2 + (preferred ? 0 : 1), e])
    }
    scored.sort((a, b) => a[0] - b[0])
    const matches = scored.map(([, e]) => e)
    return { entries: matches.slice(offset, offset + limit), total: matches.length }
  }
}
