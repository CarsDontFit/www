import { useMemo, useCallback } from 'react'
import { Plot, useTheme } from 'pltly/react'
import { NARROW, useMediaQuery } from '../lib/useMediaQuery'
import type { Layout, PlotData } from 'plotly.js'
import { useUrlState } from 'use-prms'
import { useActions } from 'use-kbd'
import Toggle, { type ToggleOption } from './Toggle'
import { useParquet } from '../lib/useParquet'
import { usePlacesByCounty } from '../lib/usePlacesByCounty'
import { topLevelByGeoYear } from '../lib/transform'
import {
  releaseParam,
  levelParam,
  yearParam,
  stateParam,
  countyParam,
  muniParam,
  viewParam,
  sortParam,
  type SortMode,
} from '../lib/params'
import { yearsFor } from '../lib/years'
import { STATES, NJ_COUNTIES, STRONG_MCD_STATES } from '../lib/states'
import {
  VEHICLE_LABELS,
  VEHICLE_COLORS,
  totalVehiclesFromBuckets,
  type B08201Row,
  type B01003Row,
  type Release,
  type GeoLevel,
} from '../lib/types'

const VEHICLE_BUCKETS = [0, 1, 2, 3, 4] as const
const TOP_N = 30

function releaseOptions(level: GeoLevel): ToggleOption<Release>[] {
  return [
    { value: '5Y', label: '5Y', tooltip: 'ACS 5-year (all geographies, less timely)' },
    {
      value: '1Y',
      label: '1Y',
      tooltip: level === 'cousub'
        ? 'ACS 1-year is not published for MCDs — only 5-year'
        : 'ACS 1-year (areas with 65k+ pop, more timely)',
      disabled: level === 'cousub',
    },
  ]
}

function levelOptions(stateFips: string): ToggleOption<GeoLevel>[] {
  const isStrongMcd = STRONG_MCD_STATES.has(stateFips)
  // Tooltips reflect whether each level actually carries useful data here.
  const placeTip = isStrongMcd && stateFips
    ? 'Census incorporated places (cities, towns, CDPs). Coverage is partial in MCD-strong states — many residents live in MCDs that aren\'t places.'
    : 'Census incorporated places (cities, towns, CDPs) — the natural sub-county unit outside the MCD-strong Northeast/Upper Midwest.'
  const cousubTip = isStrongMcd
    ? '"Minor civil division" — townships, boroughs, towns, cities. Functioning local governments here; covers every parcel.'
    : '"Minor civil division" / county subdivision. Statistical-only outside MCD-strong states (CT, ME, MA, MI, MN, NH, NJ, NY, PA, RI, VT, WI). 5-year only.'
  return [
    { value: 'state', label: 'State' },
    { value: 'county', label: 'County' },
    { value: 'place', label: 'Place', tooltip: placeTip },
    { value: 'cousub', label: 'MCD', tooltip: cousubTip },
  ]
}

type ViewMode = 'pct' | 'count' | 'pcap'
const VIEW_OPTIONS: ToggleOption<ViewMode>[] = [
  { value: 'pct',   label: '%',   tooltip: 'Stacked % of households per vehicle bucket' },
  { value: 'count', label: '#',   tooltip: 'Stacked household counts per vehicle bucket' },
  { value: 'pcap',  label: '/p',  tooltip: 'Total vehicles per capita (joined with B01003 population)' },
]

const SORT_OPTIONS: ToggleOption<SortMode>[] = [
  { value: 'cf', label: 'car-free',  tooltip: '% of households with 0 vehicles, descending' },
  { value: 'v4', label: '4+ veh',    tooltip: '% of households with 4+ vehicles, descending' },
  { value: 't',  label: 'total HH',  tooltip: 'Total households, descending (largest first)' },
]

function sortKey(
  mode: SortMode,
  view: ViewMode,
  p: { total: number; byVehicleCount: Record<number, number> },
): number {
  if (mode === 't') return p.total
  // For raw-count view, sort by count; for % view, sort by share.
  const denom = view === 'count' ? 1 : p.total
  if (mode === 'v4') return (p.byVehicleCount[4] ?? 0) / denom
  return (p.byVehicleCount[0] ?? 0) / denom
}

export default function Explorer() {
  const [release, setRelease] = useUrlState('r', releaseParam)
  const [level, setLevel] = useUrlState('l', levelParam)
  const [year, setYear] = useUrlState('y', yearParam)
  const [stateFips, setStateFips] = useUrlState('s', stateParam)
  const [countyFips, setCountyFips] = useUrlState('c', countyParam)
  const [, setMuni] = useUrlState('m', muniParam)
  const [view, setView] = useUrlState('v', viewParam)
  const [sort, setSort] = useUrlState('o', sortParam)

  const toggleRelease = useCallback(() => {
    if (level === 'cousub') return
    setRelease(release === '5Y' ? '1Y' : '5Y')
  }, [level, release, setRelease])
  const toggleView = useCallback(() => setView(view === 'pct' ? 'count' : 'pct'), [view, setView])
  const cycleSort = useCallback(() => {
    const order: SortMode[] = ['cf', 'v4', 't']
    setSort(order[(order.indexOf(sort) + 1) % order.length])
  }, [sort, setSort])
  const cycleLevel = useCallback(() => {
    const order: ('state' | 'county' | 'place' | 'cousub')[] = ['state', 'county', 'place', 'cousub']
    setLevel(order[(order.indexOf(level) + 1) % order.length])
  }, [level, setLevel])

  useActions({
    'release:toggle': { label: 'Toggle 1Y/5Y', group: 'Filters', defaultBindings: ['r'], handler: toggleRelease },
    'level:cycle':    { label: 'Cycle geo level', group: 'Filters', defaultBindings: ['l'], handler: cycleLevel },
    'view:toggle':    { label: 'Toggle %/#', group: 'View',     defaultBindings: ['v'], handler: toggleView },
    'sort:cycle':     { label: 'Cycle sort key', group: 'View', defaultBindings: ['o'], handler: cycleSort },
  })

  // 1Y has no MCD coverage (Census doesn't publish it). Fall back to 5Y.
  const effectiveRelease: Release = level === 'cousub' ? '5Y' : release
  // place + cousub are split by state (sub-state geos with high cardinality)
  const perState = level === 'place' || level === 'cousub'
  const needsStatePick = perState && !stateFips
  const fileSuffix = perState
    ? `${effectiveRelease.toLowerCase()}_${level}_${stateFips}`
    : `${effectiveRelease.toLowerCase()}_${level}`
  const b08201Url = `/data/b08201_${fileSuffix}.parquet`
  const b01003Url = view === 'pcap' ? `/data/b01003_${fileSuffix}.parquet` : ''
  const { data, loading, error } = useParquet<B08201Row>(needsStatePick ? '' : b08201Url)
  const { data: popData } = useParquet<B01003Row>(needsStatePick ? '' : b01003Url)

  // Place-level only: load the place→county index when a state is picked.
  const placesByCountyState = level === 'place' ? stateFips : ''
  const { counties: placeCounties } = usePlacesByCounty(placesByCountyState)
  // GEOIDs of places in the currently-selected county (for filtering).
  // Empty set = no county filter applied.
  const placeGeoidsInCounty = useMemo(() => {
    if (level !== 'place' || !stateFips || !countyFips) return null
    const entry = placeCounties.find((c) => c.fips === countyFips)
    if (!entry) return null
    return new Set(entry.places.map((p) => stateFips + p.p))
  }, [level, stateFips, countyFips, placeCounties])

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
    if (level === 'place' && placeGeoidsInCounty) {
      rows = rows.filter((r) => placeGeoidsInCounty.has(r.geoid))
    }
    // Subsets with more than TOP_N members are cut to the TOP_N by the sort.
    const subset = describeSubset(level, stateFips, countyFips, placeCounties)
      + (stateFips && rows.length > TOP_N ? ` (top ${TOP_N})` : '')

    if (view === 'pcap') {
      // Per-capita: join B01003 population on (geoid), sort by vehicles/person.
      if (!popData) return { traces: [], munis: [], title: '' }
      const popByGeoid = new Map<string, number>()
      for (const p of popData) {
        if (p.year === effectiveYear && p.population > 0) popByGeoid.set(p.geoid, p.population)
      }
      const ranked = topLevelByGeoYear(rows)
        .filter((p) => p.total > 0)
        .map((p) => {
          const pop = popByGeoid.get(p.geoid)
          if (!pop) return null
          return {
            ...p,
            pop,
            vehicles: totalVehiclesFromBuckets(p.byVehicleCount),
          }
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .map((p) => ({ ...p, perCapita: p.vehicles / p.pop }))
        .sort((a, b) => b.perCapita - a.perCapita)
        .slice(0, TOP_N)
      const munis = ranked.map((p) => prettifyName(p.name, level, stateFips))
      const traces: Partial<PlotData>[] = [
        {
          type: 'bar',
          name: 'Vehicles per capita',
          x: munis,
          y: ranked.map((p) => p.perCapita),
          marker: { color: VEHICLE_COLORS[2] },
          hovertemplate: '%{y:.2f} vehicles/person<extra>%{x}</extra>',
        },
      ]
      const title = `${subset} — vehicles per capita, ACS ${effectiveRelease} ${effectiveYear}`
      return { traces, munis, title }
    }

    const pivoted = topLevelByGeoYear(rows)
      .filter((p) => p.total > 0)
      .sort((a, b) => sortKey(sort, view, b) - sortKey(sort, view, a))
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

    const title = `${subset} — households by vehicle count, ACS ${effectiveRelease} ${effectiveYear}`
    return { traces, munis, title }
  }, [data, popData, effectiveYear, effectiveRelease, level, stateFips, countyFips, view, sort, placeGeoidsInCounty, placeCounties])

  const { theme } = useTheme()
  const narrow = useMediaQuery(NARROW)
  const layout = useMemo<Partial<Layout>>(
    () => ({
      barmode: view === 'pcap' ? 'group' : 'stack',
      showlegend: view !== 'pcap',
      hovermode: view === 'pcap' ? 'closest' : 'x unified',
      hoverlabel: {
        bgcolor: theme.annBg,
        bordercolor: theme.grid,
        font: { color: theme.annFont, size: 12 },
      },
      // Bottom margin grows via `xaxis.automargin` to fit the rotated names;
      // the legend sits above the plot (top margin grows to fit it) so it
      // can't collide with them. The title is HTML above the chart, so it
      // wraps at phone width instead of colliding with a wrapped legend.
      margin: { t: 10, l: 60, r: 10, b: 10 },
      yaxis: {
        tickformat: view === 'pct' ? ',.0%' : view === 'pcap' ? '.2f' : ',d',
        range: view === 'pct' ? [0, 1] : undefined,
        title: view === 'pcap' ? { text: 'vehicles / person' } : undefined,
      },
      // At phone width a -45° first label overhangs far left of the plot,
      // and automargin pads for it; vertical labels don't overhang.
      xaxis: { tickangle: narrow ? -90 : -45, automargin: true },
      legend: {
        orientation: 'h',
        x: 1,
        xanchor: 'right',
        y: 1.02,
        yanchor: 'bottom',
      },
    }),
    [view, theme, narrow],
  )

  const toolbar = (
    <div className="toolbar">
      <Toggle prefix="release" options={releaseOptions(level)} value={effectiveRelease} onChange={setRelease} />
      <Toggle prefix="level" options={levelOptions(stateFips)} value={level} onChange={setLevel} />
      <Toggle prefix="view" options={VIEW_OPTIONS} value={view} onChange={setView} />
      {view !== 'pcap' && (
        <Toggle prefix="sort" options={SORT_OPTIONS} value={sort} onChange={setSort} />
      )}
      {level !== 'state' && (
        <label className="select-row">
          <span className="toggle-prefix">state</span>
          <select value={stateFips} onChange={(e) => {
            const next = e.target.value
            setStateFips(next)
            setCountyFips('')
            setMuni('')
            // Auto-pick the meaningful sub-county level for this state.
            if (next && (level === 'place' || level === 'cousub')) {
              setLevel(STRONG_MCD_STATES.has(next) ? 'cousub' : 'place')
            }
          }}>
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
          <select value={countyFips} onChange={(e) => { setCountyFips(e.target.value); setMuni('') }}>
            <option value="">— all NJ —</option>
            {NJ_COUNTIES.map(([fips, name]) => (
              <option key={fips} value={fips}>{name}</option>
            ))}
          </select>
        </label>
      )}
      {level === 'place' && stateFips && placeCounties.length > 0 && (
        <label className="select-row">
          <span className="toggle-prefix">county</span>
          <select value={countyFips} onChange={(e) => { setCountyFips(e.target.value); setMuni('') }}>
            <option value="">— all {STATES.find((s) => s[0] === stateFips)?.[1]} —</option>
            {placeCounties.map((c) => (
              <option key={c.fips} value={c.fips}>{c.name}</option>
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
  )

  return (
    <div>
      {needsStatePick && <div className="loading">Select a state to view {level === 'place' ? 'places' : 'municipalities'}.</div>}
      {!needsStatePick && loading && <div className="loading">Loading {b08201Url}…</div>}
      {!needsStatePick && error && <div className="error">Error: {error}</div>}
      {!needsStatePick && data && munis.length === 0 && !loading && (
        <div className="loading">No rows for this filter.</div>
      )}
      {!needsStatePick && data && munis.length > 0 && <div className="chart-title">{title}</div>}
      {!needsStatePick && data && munis.length > 0 && (
        <Plot
          backend="svg"
          data={traces}
          layout={layout}
          config={{ displayModeBar: false, responsive: true }}
          style={{ width: '100%', height: 540 }}
        />
      )}
      {toolbar}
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

function describeSubset(
  level: GeoLevel,
  stateFips: string,
  countyFips: string,
  placeCounties: { fips: string; name: string }[],
): string {
  const stateName = STATES.find((s) => s[0] === stateFips)?.[2]
  const njCountyName = NJ_COUNTIES.find((c) => c[0] === countyFips)?.[1]
  const placeCountyName = placeCounties.find((c) => c.fips === countyFips)?.name
  if (level === 'state') return 'States'
  if (level === 'cousub' && countyFips && stateName)
    return `${njCountyName ?? `County ${countyFips}`} County, ${stateName} — municipalities`
  if (level === 'cousub' && stateName) return `${stateName} municipalities`
  if (level === 'place' && countyFips && stateName)
    return `${placeCountyName ?? `County ${countyFips}`} County, ${stateName} — places`
  if (level === 'place' && stateName) return `${stateName} cities/places`
  if (level === 'county' && stateName) return `${stateName} counties`
  if (level === 'place') return 'Largest places (top 30 by total HH)'
  if (level === 'county') return 'Largest counties (top 30 by total HH)'
  if (level === 'cousub') return 'Largest MCDs (top 30 by total HH)'
  return ''
}
