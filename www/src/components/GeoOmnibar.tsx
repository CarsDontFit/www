import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOmnibarEndpoint } from 'use-kbd'
import type { EndpointPagination, EndpointResponse, OmnibarEntry } from 'use-kbd'
import { useUrlState } from 'use-prms'
import { countyParam, levelParam, muniParam, stateParam } from '../lib/params'
import { STATES, STRONG_MCD_STATES } from '../lib/states'
import type { GeoLevel } from '../lib/types'
import {
  KIND_LABEL, idOf, jurisTitle, kindOf, roleLabel, roleStatus, sortRoles, useElecteds, useJuris,
} from '../lib/electeds'
import { navigate } from '../lib/route'

type CountyRow = [stateFips: string, countyFips: string, name: string]
/** `munis.json` rows: MCDs (`"c"`) in strong-MCD states, places (`"p"`) elsewhere.
 *  Place rows carry their county FIPS list (places can span counties). */
type MuniRow = [geoid: string, level: 'c' | 'p', name: string, typeWord: string, counties?: string[]]

/**
 * Registers the Omnibar's geo + people endpoints:
 *  - "states": all 50 states + DC + PR territories → that state on the map.
 *  - "counties": all ~3,200 US counties; "munis": ~37K municipalities (MCDs
 *    or places, per state). NJ ones open their page (`/nj/…`); elsewhere they
 *    select the region on the map (`?s` / `?c` / `?m`).
 *  - "districts": NJ wards, congressional / legislative / commissioner
 *    districts → their pages.
 *  - "people": NJ elected officials → `/e/<slug>`.
 */
export function GeoOmnibar() {
  const [, setStateFipsRaw] = useUrlState('s', stateParam)
  const [, setCountyFipsRaw] = useUrlState('c', countyParam)
  const [, setMuniRaw] = useUrlState('m', muniParam)
  const [, setLevelRaw] = useUrlState('l', levelParam)
  // Map selections live on the home page: go there first.
  const home = useCallback(() => { if (location.pathname !== '/') navigate('/') }, [])
  const setStateFips = useCallback((v: string) => { home(); setStateFipsRaw(v) }, [home, setStateFipsRaw])
  const setCountyFips = useCallback((v: string) => { home(); setCountyFipsRaw(v) }, [home, setCountyFipsRaw])
  const setMuni = useCallback((v: string) => { home(); setMuniRaw(v) }, [home, setMuniRaw])
  const setLevel = useCallback((v: GeoLevel) => { home(); setLevelRaw(v) }, [home, setLevelRaw])
  const jf = useJuris()
  const el = useElecteds()
  /** The `/nj/…` page for a county / muni GEOID, if there is one. */
  const pageOf = useCallback((kind: 'county' | 'muni', geoid: string) => jf?.juris[`${kind}:${geoid}`]?.path, [jf])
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
        const page = pageOf('county', sf + cf)
        if (page) return navigate(page)
        setStateFips(sf)
        setCountyFips(cf)
        setMuni('')
        setLevel(STRONG_MCD_STATES.has(sf) ? 'cousub' : 'place')
      },
    }))
  ), [counties, stateNameByFips, setStateFips, setCountyFips, setMuni, setLevel, pageOf])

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
          const page = isMcd ? pageOf('muni', geoid) : undefined
          if (page) return navigate(page)
          setStateFips(sf)
          setCountyFips(cf)
          setMuni(geoid)
          setLevel(isMcd ? 'cousub' : 'place')
        },
      }
    })
  ), [munis, countyNameByGeoid, stateAbbrByFips, stateNameByFips, setStateFips, setCountyFips, setMuni, setLevel, pageOf])

  const districtEntries = useMemo<OmnibarEntry[]>(() => (
    Object.entries(jf?.juris ?? {})
      .filter(([k]) => ['ward', 'cd', 'ld', 'cocom'].includes(kindOf(k)))
      .map(([k, j]) => {
        const kind = kindOf(k)
        return {
          id: k,
          label: jurisTitle(jf!.juris, k),
          description: `${KIND_LABEL[kind]} · NJ`,
          group: 'Districts & wards',
          keywords: [...districtNicknames(k), j.name, 'NJ', 'New Jersey'],
          handler: () => navigate(j.path),
        }
      })
  ), [jf])

  const peopleEntries = useMemo<OmnibarEntry[]>(() => (
    Object.entries(el?.people ?? {}).map(([slug, p]) => {
      const roles = sortRoles(p.roles)
      const r = roles[0]
      const former = roleStatus(r) === 'past' ? 'former ' : ''
      const where = r.area ?? (jf?.juris[r.juris] ? jurisTitle(jf.juris, r.juris) : '')
      return {
        id: `person:${slug}`,
        label: p.name,
        description: [former + roleLabel(r), where, p.party].filter(Boolean).join(' · '),
        group: 'People',
        keywords: [...roles.flatMap((x) => [x.office, jf?.juris[x.juris]?.name ?? '', ...districtNicknames(x.juris)]), 'NJ'],
        handler: () => navigate(`/e/${slug}`),
      }
    })
  ), [el, jf])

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
  // NJ-only: rank NJ first regardless of the map's state.
  const districtFilter = useMemo(() => filterFn(districtEntries, ''), [districtEntries])
  const peopleFilter = useMemo(() => filterFn(peopleEntries, ''), [peopleEntries])
  // Before people: "LD31" scores the same for the district and its members, and ties keep this order.
  useOmnibarEndpoint('districts', {
    filter: districtFilter,
    group: 'Districts & wards',
    minQueryLength: 2,
    pageSize: 10,
  })
  useOmnibarEndpoint('people', {
    filter: peopleFilter,
    group: 'People',
    minQueryLength: 2,
    pageSize: 10,
  })

  return null
}

/** What people call a district: "LD31", "LD-31"; "CD8", "CD-8", "NJ8", "NJ-8". */
function districtNicknames(key: string): string[] {
  const kind = kindOf(key)
  if (kind !== 'ld' && kind !== 'cd') return []
  const n = Number(idOf(key).slice(2))
  return (kind === 'ld' ? ['LD'] : ['CD', 'NJ']).flatMap((p) => [`${p}${n}`, `${p}-${n}`])
}

/**
 * Token-AND match over label/description/keywords, ranked: exact label or
 * keyword, then label-prefix, then anywhere. So "jersey city" puts Jersey City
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
      const rank = label === q || e.keywords?.some((k) => k.toLowerCase() === q) ? 0 : label.startsWith(q) ? 1 : label.startsWith(tokens[0]) ? 2 : 3
      const geoid = e.id.slice(e.id.indexOf(':') + 1)
      const preferred = !!preferState && geoid.startsWith(preferState)
      scored.push([rank * 2 + (preferred ? 0 : 1), e])
    }
    scored.sort((a, b) => a[0] - b[0])
    const matches = scored.map(([, e]) => e)
    return { entries: matches.slice(offset, offset + limit), total: matches.length }
  }
}
