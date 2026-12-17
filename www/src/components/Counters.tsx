import { useEffect, useMemo, useState } from 'react'
import { useUrlState } from 'use-prms'
import { useParquet } from '../lib/useParquet'
import { topLevelByGeoYear } from '../lib/transform'
import { countyParam, muniParam, sinceParam, stateParam, untilParam } from '../lib/params'
import { COUNTERS, dateMs, relWindow, selectedRegion, stateAbbr, yearsBetween, ymd } from '../lib/counters'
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

function fmt(v: number, digits = 0): string {
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

function fmtBig(v: number): string {
  if (v >= 1e9) return `${fmt(v / 1e9, 2)}B`
  if (v >= 1e6) return `${fmt(v / 1e6, 1)}M`
  if (v >= 1e3) return `${fmt(v / 1e3, 0)}K`
  return fmt(v)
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

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 100)
    return () => window.clearInterval(t)
  }, [])
  // Date range: `?since` (default Jan 1, i.e. YTD; or a relative `1y`-style
  // rolling window) → `?until` (default now, ticking live).
  const [since, setSince] = useUrlState('since', sinceParam)
  const [until, setUntil] = useUrlState('until', untilParam)
  const thisYear = new Date(now).getFullYear()
  const jan1 = `${thisYear}-01-01`
  const endMs = until ? dateMs(until) : now
  const rel = relWindow(since, endMs)
  const startMs = rel ? rel.startMs : dateMs(since || jan1)
  const years = rel ? rel.years : yearsBetween(startMs, endMs)
  const preset = !since && !until ? 'ytd'
    : since === '1y' && !until ? '12m'
    : since === '2020-01-01' && !until ? '2020'
    : 'custom'
  const [custom, setCustom] = useState(preset === 'custom')
  const onPreset = (v: string) => {
    setCustom(v === 'custom')
    if (v === 'ytd') { setSince(''); setUntil('') }
    else if (v === '12m') { setSince('1y'); setUntil('') }
    else if (v === '2020') { setSince('2020-01-01'); setUntil('') }
    else if (!since) setSince(jan1)
  }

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
        <span className="range">
          <select value={custom ? 'custom' : preset} onChange={(e) => onPreset(e.target.value)}>
            <option value="ytd">{thisYear} year to date</option>
            <option value="12m">Last 12 months</option>
            <option value="2020">Since 2020</option>
            <option value="custom">Custom range…</option>
          </select>
          {(custom || preset === 'custom') && (
            <>
              <input type="date" value={ymd(startMs)} max={until || undefined} onChange={(e) => setSince(e.target.value === jan1 ? '' : e.target.value)} />
              <span>→</span>
              <input type="date" value={until} min={since || jan1} onChange={(e) => setUntil(e.target.value)} />
              {!until && <span className="asof">now</span>}
            </>
          )}
        </span>
      </div>
      {loading && !stats && <div className="loading">Loading…</div>}
      {stats && (
        <>
          <div className="counter-grid">
            {COUNTERS.map((c) => {
              const perYear = stats.vehicles * c.perVehicle
              return (
                <div key={c.key} className="counter">
                  <div className="value">{c.prefix}{fmt(perYear * years)}{c.suffix}</div>
                  <div className="label">{c.label}</div>
                  <div className="rate">
                    ≈ {c.prefix}{fmtBig(perYear)}{c.suffix}/yr · {c.basis}
                    {c.sources.map((src) => (
                      <span key={src.url}> · <a href={src.url} target="_blank" rel="noreferrer">{src.label}</a></span>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="counter-basis">
            {fmt(stats.vehicles)} household vehicles across {fmt(stats.households)} households
            ({fmt(100 * stats.carFree / stats.households, 1)}% car-free) — ACS 5-year {stats.year}.
            Counters = vehicles × per-vehicle rate × {fmt(years, 2)} years
            {rel ? ` (a rolling window ending ${until || 'now'}, so it holds steady)` : ' elapsed'}. The vehicle
            count is held at the {stats.year} estimate across the whole range.
          </div>
        </>
      )}
    </div>
  )
}
