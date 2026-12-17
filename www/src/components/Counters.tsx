import { useEffect, useMemo, useState } from 'react'
import { useUrlState } from 'use-prms'
import { useParquet } from '../lib/useParquet'
import { topLevelByGeoYear } from '../lib/transform'
import { countyParam, muniParam, stateParam } from '../lib/params'
import { selectedRegion, stateAbbr } from '../lib/counters'
import { CounterGrid, CounterRange, jan1, standardPresets, useCounterRange } from './CounterGrid'
import { STATES } from '../lib/states'
import { totalVehiclesFromBuckets, type B08201Row } from '../lib/types'

type CountyRow = [stateFips: string, countyFips: string, name: string]

let countyNamesPromise: Promise<Map<string, string>> | null = null
function loadCountyNames(): Promise<Map<string, string>> {
  countyNamesPromise ??= fetch('/data/counties.json')
    .then((r) => r.json() as Promise<CountyRow[]>)
    .then((rows) => new Map(rows.map(([sf, cf, name]) => [sf + cf, name])))
  return countyNamesPromise
}

/** Drop the trailing ", <State>" and MCD/place type word from a Census name. */
function shortName(name: string): string {
  const head = name.split(',')[0].trim()
  return head.replace(/\s+(city|town|township|borough|village|CDP)$/i, '')
}

export default function Counters() {
  const [stateFips, setStateFips] = useUrlState('s', stateParam)
  const [countyFips, setCountyFips] = useUrlState('c', countyParam)
  const [muni, setMuni] = useUrlState('m', muniParam)
  const region = selectedRegion(stateFips, countyFips, muni)
  const { data, loading } = useParquet<B08201Row>(region.url)

  const [countyNames, setCountyNames] = useState<Map<string, string> | null>(null)
  useEffect(() => { loadCountyNames().then(setCountyNames).catch(() => {}) }, [])

  const stats = useMemo(() => {
    if (!data) return null
    const rows = region.level === 'us'
      // 50 states + DC; skip PR (72) so "US" matches the usual national totals.
      ? data.filter((r) => r.geoid !== '72')
      : data.filter((r) => r.geoid === region.geoid)
    if (!rows.length) return null
    const year = Math.max(...rows.map((r) => r.year))
    const pivot = topLevelByGeoYear(rows.filter((r) => r.year === year))
    const households = pivot.reduce((s, p) => s + p.total, 0)
    const vehicles = pivot.reduce((s, p) => s + totalVehiclesFromBuckets(p.byVehicleCount), 0)
    const carFree = pivot.reduce((s, p) => s + (p.byVehicleCount[0] ?? 0), 0)
    const name = region.level === 'us' ? 'United States' : pivot[0].name
    return { year, households, vehicles, carFree, name }
  }, [data, region.level, region.geoid])

  const range = useCounterRange(jan1())

  // Breadcrumb: US › state › county › muni, each clickable to zoom out.
  const crumbs: { label: string; onClick?: () => void }[] = [
    { label: 'US', onClick: () => { setMuni(''); setCountyFips(''); setStateFips('') } },
  ]
  if (region.level !== 'us') {
    crumbs.push({
      label: STATES.find((s) => s[0] === region.stateFips)?.[2] ?? stateAbbr(region.stateFips),
      onClick: () => { setMuni(''); setCountyFips('') },
    })
  }
  const crumbCounty = region.level === 'county'
    ? region.geoid
    : region.level === 'cousub' ? region.geoid.slice(0, 5) : ''
  if (crumbCounty) {
    crumbs.push({
      label: `${countyNames?.get(crumbCounty) ?? crumbCounty.slice(2)} County`,
      onClick: () => setMuni(''),
    })
  }
  if (region.level === 'cousub' || region.level === 'place') {
    crumbs.push({ label: stats ? shortName(stats.name) : '…' })
  }
  crumbs[crumbs.length - 1].onClick = undefined

  return (
    <div className="counters">
      <div className="counters-head">
        <nav className="crumbs">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span className="sep">›</span>}
              {c.onClick
                ? <button type="button" onClick={c.onClick}>{c.label}</button>
                : <strong>{c.label}</strong>}
            </span>
          ))}
        </nav>
        <CounterRange range={range} presets={standardPresets()} />
      </div>
      {loading && !stats && <div className="loading">Loading…</div>}
      {stats && (
        <CounterGrid
          stats={{ households: stats.households, vehicles: stats.vehicles, carFree: stats.carFree, year: stats.year }}
          years={range.years}
        />
      )}
    </div>
  )
}
