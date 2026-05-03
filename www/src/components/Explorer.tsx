import { useMemo, useCallback } from 'react'
import { Plot } from 'pltly/react'
import type { Layout, PlotData } from 'plotly.js'
import { useUrlState } from 'use-prms'
import { useActions } from 'use-kbd'
import Toggle, { type ToggleOption } from './Toggle'
import { useParquet } from '../lib/useParquet'
import { topLevelByGeoYear } from '../lib/transform'
import {
  releaseParam,
  levelParam,
  yearParam,
  stateParam,
  countyParam,
  viewParam,
} from '../lib/params'
import { yearsFor } from '../lib/years'
import { STATES, NJ_COUNTIES } from '../lib/states'
import {
  VEHICLE_LABELS,
  VEHICLE_COLORS,
  type B08201Row,
  type Release,
  type GeoLevel,
} from '../lib/types'

const VEHICLE_BUCKETS = [0, 1, 2, 3, 4] as const
const TOP_N = 30

const RELEASE_OPTIONS: ToggleOption<Release>[] = [
  { value: '5Y', label: '5Y', tooltip: 'ACS 5-year (all geographies, less timely)' },
  { value: '1Y', label: '1Y', tooltip: 'ACS 1-year (areas with 65k+ pop, more timely)' },
]

const LEVEL_OPTIONS: ToggleOption<GeoLevel>[] = [
  { value: 'state', label: 'State' },
  { value: 'county', label: 'County' },
  { value: 'place', label: 'Place', tooltip: 'Census incorporated places (cities, towns, CDPs)' },
  { value: 'cousub', label: 'MCD', tooltip: '"Minor civil division" / county subdivision (NJ municipalities, NY towns, MA towns, etc.) — 5Y only' },
]

const VIEW_OPTIONS: ToggleOption<'pct' | 'count'>[] = [
  { value: 'pct', label: '%', tooltip: 'Stacked percentage' },
  { value: 'count', label: '#', tooltip: 'Absolute counts' },
]

export default function Explorer() {
  const [release, setRelease] = useUrlState('r', releaseParam)
  const [level, setLevel] = useUrlState('l', levelParam)
  const [year, setYear] = useUrlState('y', yearParam)
  const [stateFips, setStateFips] = useUrlState('s', stateParam)
  const [countyFips, setCountyFips] = useUrlState('c', countyParam)
  const [view, setView] = useUrlState('v', viewParam)

  const toggleRelease = useCallback(() => setRelease(release === '5Y' ? '1Y' : '5Y'), [release, setRelease])
  const toggleView = useCallback(() => setView(view === 'pct' ? 'count' : 'pct'), [view, setView])
  const cycleLevel = useCallback(() => {
    const order: ('state' | 'county' | 'place' | 'cousub')[] = ['state', 'county', 'place', 'cousub']
    setLevel(order[(order.indexOf(level) + 1) % order.length])
  }, [level, setLevel])

  useActions({
    'release:toggle': { label: 'Toggle 1Y/5Y', group: 'Filters', defaultBindings: ['r'], handler: toggleRelease },
    'level:cycle':    { label: 'Cycle geo level', group: 'Filters', defaultBindings: ['l'], handler: cycleLevel },
    'view:toggle':    { label: 'Toggle %/#', group: 'View',     defaultBindings: ['v'], handler: toggleView },
  })

  // 1Y has no MCD coverage (Census doesn't publish it). Fall back to 5Y.
  const effectiveRelease: Release = level === 'cousub' ? '5Y' : release
  // place + cousub are split by state (sub-state geos with high cardinality)
  const perState = level === 'place' || level === 'cousub'
  const needsStatePick = perState && !stateFips
  const url = perState
    ? `/data/b08201_${effectiveRelease.toLowerCase()}_${level}_${stateFips}.parquet`
    : `/data/b08201_${effectiveRelease.toLowerCase()}_${level}.parquet`
  const { data, loading, error } = useParquet<B08201Row>(needsStatePick ? '' : url)

  const availableYears = yearsFor(effectiveRelease)
  const effectiveYear = availableYears.includes(year)
    ? year
    : availableYears[availableYears.length - 1]

  const { traces, munis, title } = useMemo(() => {
    if (!data) return { traces: [] as Partial<PlotData>[], munis: [] as string[], title: '' }
    let rows = data.filter((r) => r.year === effectiveYear)
    if (level !== 'state' && stateFips) {
      rows = rows.filter((r) => r.geoid.startsWith(stateFips))
    }
    if (level === 'cousub' && stateFips && countyFips) {
      rows = rows.filter((r) => r.geoid.startsWith(stateFips + countyFips))
    }
    const pivoted = topLevelByGeoYear(rows)
      .filter((p) => p.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, TOP_N)

    const munis = pivoted.map((p) => prettifyName(p.name, level, stateFips))
    const traces: Partial<PlotData>[] = VEHICLE_BUCKETS.map((nVeh) => {
      const yVals = pivoted.map((p) => {
        const cnt = p.byVehicleCount[nVeh] ?? 0
        return view === 'pct' ? cnt / p.total : cnt
      })
      return {
        type: 'bar',
        name: VEHICLE_LABELS[nVeh],
        x: munis,
        y: yVals,
        marker: { color: VEHICLE_COLORS[nVeh] },
        hovertemplate:
          view === 'pct'
            ? '%{y:.1%}<extra>%{fullData.name}</extra>'
            : '%{y:,}<extra>%{fullData.name}</extra>',
      }
    })

    const subset = describeSubset(level, stateFips, countyFips)
    const title = `${subset} — households by vehicle count, ACS ${effectiveRelease} ${effectiveYear}`
    return { traces, munis, title }
  }, [data, effectiveYear, effectiveRelease, level, stateFips, countyFips, view])

  const layout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: title, font: { size: 13, color: 'var(--text)' } },
      barmode: 'stack',
      hovermode: 'x',
      margin: { t: 40, l: 60, r: 10, b: 120 },
      yaxis: {
        tickformat: view === 'pct' ? ',.0%' : ',d',
        range: view === 'pct' ? [0, 1] : undefined,
        gridcolor: 'var(--plot-grid)',
      },
      xaxis: { tickangle: -45, automargin: true },
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'center',
        x: 0.5,
      },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      font: { color: 'var(--plot-font)' },
    }),
    [title, view],
  )

  return (
    <div>
      <div className="toolbar">
        <Toggle prefix="release" options={RELEASE_OPTIONS} value={effectiveRelease} onChange={setRelease} />
        <Toggle prefix="level" options={LEVEL_OPTIONS} value={level} onChange={setLevel} />
        <Toggle prefix="view" options={VIEW_OPTIONS} value={view} onChange={setView} />
        {level !== 'state' && (
          <label className="select-row">
            <span className="toggle-prefix">state</span>
            <select value={stateFips} onChange={(e) => { setStateFips(e.target.value); setCountyFips('') }}>
              <option value="">— all —</option>
              {STATES.map(([fips, abbr, name]) => (
                <option key={fips} value={fips}>{abbr} · {name}</option>
              ))}
            </select>
          </label>
        )}
        {level === 'cousub' && stateFips === '34' && (
          <label className="select-row">
            <span className="toggle-prefix">county</span>
            <select value={countyFips} onChange={(e) => setCountyFips(e.target.value)}>
              <option value="">— all NJ —</option>
              {NJ_COUNTIES.map(([fips, name]) => (
                <option key={fips} value={fips}>{name}</option>
              ))}
            </select>
          </label>
        )}
        <label className="select-row">
          <span className="toggle-prefix">year</span>
          <select value={effectiveYear} onChange={(e) => setYear(Number(e.target.value))}>
            {availableYears.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
      </div>

      {needsStatePick && <div className="loading">Select a state to view {level === 'place' ? 'places' : 'municipalities'}.</div>}
      {!needsStatePick && loading && <div className="loading">Loading {url}…</div>}
      {!needsStatePick && error && <div className="error">Error: {error}</div>}
      {!needsStatePick && data && munis.length === 0 && !loading && (
        <div className="loading">No rows for this filter.</div>
      )}
      {!needsStatePick && data && munis.length > 0 && (
        <Plot
          data={traces}
          layout={layout}
          config={{ displayModeBar: false, responsive: true }}
          style={{ width: '100%', height: 540 }}
        />
      )}
    </div>
  )
}

function prettifyName(name: string, level: GeoLevel, stateFips: string): string {
  if (level === 'state') return name
  // Cut off the trailing ", State" suffix.
  let n = name.replace(/,\s*[^,]+$/, '')
  // For cousub: strip ", Hudson County" / ", Bergen County" / etc.
  if (level === 'cousub') {
    n = n.replace(/,\s*[^,]+ County\s*$/i, '')
    // Drop the "city / town / township / borough" suffix word
    n = n.replace(/\s+(city|town|township|borough|village|CDP)\s*$/i, '')
  }
  // For places: strip the suffix word
  if (level === 'place') {
    n = n.replace(/\s+(city|town|township|borough|village|CDP)\s*$/i, '')
  }
  if (level === 'county' && !stateFips) {
    // Add state suffix back since they cross states
    return name.replace(/^([^,]+),\s*(.+)$/, '$1 ($2)')
  }
  return n
}

function describeSubset(level: GeoLevel, stateFips: string, countyFips: string): string {
  const stateName = STATES.find((s) => s[0] === stateFips)?.[2]
  const countyName = NJ_COUNTIES.find((c) => c[0] === countyFips)?.[1]
  if (level === 'state') return 'States'
  if (level === 'cousub' && countyFips && stateName)
    return `${countyName ?? `County ${countyFips}`} County, ${stateName} — municipalities`
  if (level === 'cousub' && stateName) return `${stateName} municipalities`
  if (level === 'place' && stateName) return `${stateName} cities/places`
  if (level === 'county' && stateName) return `${stateName} counties`
  if (level === 'place') return 'Largest places (top 30 by total HH)'
  if (level === 'county') return 'Largest counties (top 30 by total HH)'
  if (level === 'cousub') return 'Largest MCDs (top 30 by total HH)'
  return ''
}
