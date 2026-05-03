import { useEffect, useMemo, useState } from 'react'
import { useOmnibarEndpoint } from 'use-kbd'
import type { EndpointPagination, EndpointResponse, OmnibarEntry } from 'use-kbd'
import { STATES, STRONG_MCD_STATES } from '../lib/states'
import type { GeoLevel } from '../lib/types'

interface GeoOmnibarProps {
  setStateFips: (v: string) => void
  setCountyFips: (v: string) => void
  setLevel: (v: GeoLevel) => void
}

type CountyRow = [stateFips: string, countyFips: string, name: string]

/**
 * Registers two Omnibar endpoints:
 *  - "states": all 50 states + DC + PR territories. Selecting one navigates
 *    to that state's place/MCD view (auto-picked by `STRONG_MCD_STATES`).
 *  - "counties": all ~3,200 US counties. Selecting one drills to its
 *    place/MCD view filtered to that county.
 *
 * No router — entries are action entries that mutate URL params via
 * the setters from the Explorer's `useUrlState` hooks.
 */
export function GeoOmnibar({ setStateFips, setCountyFips, setLevel }: GeoOmnibarProps) {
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
        setLevel(STRONG_MCD_STATES.has(fips) ? 'cousub' : 'place')
      },
    }))
  ), [setStateFips, setCountyFips, setLevel])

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
        setLevel(STRONG_MCD_STATES.has(sf) ? 'cousub' : 'place')
      },
    }))
  ), [counties, stateNameByFips, setStateFips, setCountyFips, setLevel])

  const stateFilter = useMemo(() => filterFn(stateEntries), [stateEntries])
  const countyFilter = useMemo(() => filterFn(countyEntries), [countyEntries])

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

  return null
}

function filterFn(entries: OmnibarEntry[]) {
  return (query: string, { offset, limit }: EndpointPagination): EndpointResponse => {
    const q = query.toLowerCase().trim()
    if (!q) return { entries: entries.slice(offset, offset + limit), total: entries.length }
    const matches = entries.filter((e) =>
      e.label.toLowerCase().includes(q) ||
      (e.description?.toLowerCase().includes(q)) ||
      (e.keywords?.some((k) => k.toLowerCase().includes(q)))
    )
    return { entries: matches.slice(offset, offset + limit), total: matches.length }
  }
}
