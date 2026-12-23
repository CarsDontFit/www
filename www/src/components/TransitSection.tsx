import { useMemo, useState } from 'react'
import { kindOf, type JurisFile } from '../lib/electeds'
import { fmtDate } from '../lib/terms'
import { useBusRoutes, useRail, useTransit, type Station } from '../lib/transit'
import { Link } from '../lib/route'
import { fmt } from './CounterGrid'
import RailTimes from './RailTimes'

/** "5%", "1.4%", "0%". */
const pct = (v: number) => `${fmt(100 * v, v > 0 && v < 0.0995 ? 1 : 0)}%`
const miles = (v: number) => `${fmt(v, v < 10 ? 1 : 0)} mi`

/** Routes listed before "all". */
const TOP = 8

/** A region's stations by name: one place can be several platforms or systems. */
function stationsIn(stations: Station[], key: string) {
  const byName = new Map<string, { name: string; operators: Set<string>; trips: number }>()
  for (const s of stations) {
    if (!s.in.includes(key) && kindOf(key) !== 'state') continue
    if (!s.in.length) continue
    const g = byName.get(s.name) ?? { name: s.name, operators: new Set(), trips: 0 }
    g.operators.add(s.kind === 'light' ? 'light rail' : s.operator === 'NJ TRANSIT' ? 'rail' : s.operator)
    g.trips += s.trips ?? 0
    byName.set(s.name, g)
  }
  return [...byName.values()].sort((a, b) => b.trips - a.trips || a.name.localeCompare(b.name))
}

/** How well a region's homes are served by transit, next to how many do without a car. */
export default function TransitSection({ jkey, jf }: { jkey: string; jf: JurisFile }) {
  const transitOf = useTransit()
  const rail = useRail()
  const bus = useBusRoutes(jkey)
  const [all, setAll] = useState(false)
  const stations = useMemo(() => rail && stationsIn(rail.stations, jkey), [rail, jkey])
  const [showTimes, setShowTimes] = useState(false)
  const railNames = useMemo(() => (stations ?? []).filter((s) => s.trips > 0).map((s) => s.name), [stations])
  const t = transitOf(jkey)
  const state = transitOf('state:34')
  if (!t || !state) return null
  const j = jf.juris[jkey]
  const nj = jf.juris['state:34']
  const isState = kindOf(jkey) === 'state'
  const tiles = [
    { label: 'of households have no car', v: pct(j.cf / j.hh), nj: pct(nj.cf / nj.hh) },
    { label: 'of homes are within ½ mile of a rail station', v: pct(t.rail), nj: pct(state.rail) },
    { label: "from the typical home to its nearest station", v: miles(t.railMi), nj: miles(state.railMi) },
    { label: 'of homes are within ¼ mile of a bus stop', v: pct(t.bus), nj: pct(state.bus) },
    { label: 'of homes are within ¼ mile of a frequent bus', v: pct(t.freq), nj: pct(state.freq) },
  ]
  const shown = all ? bus?.routes : bus?.routes.slice(0, TOP)
  const riderYears = [...new Set(bus?.routes.flatMap((r) => r.year ?? []))].sort()
  const day = rail?.day ?? bus?.day
  return (
    <section className="transit">
      <h2>Getting around without a car</h2>
      <div className="transit-tiles">
        {tiles.map(({ label, v, nj }) => (
          <div key={label} className="tile">
            <div className="tile-v">{v}</div>
            <div className="tile-l">{label}</div>
            {!isState && <div className="tile-nj">NJ: {nj}</div>}
          </div>
        ))}
      </div>
      {stations && !isState && (
        <p className="stations">
          <strong>{stations.length ? `${stations.length} station${stations.length === 1 ? '' : 's'}` : 'No rail stations here'}</strong>
          {stations.length > 0 && ': '}
          {stations.map((s, i) => (
            <span key={s.name}>
              {i > 0 && ', '}{s.name}
              <span className="muted"> ({[...s.operators].join(', ')}{s.trips > 0 && `, ${s.trips} trains a weekday`})</span>
            </span>
          ))}
        </p>
      )}
      {railNames.length > 0 && !isState && (railNames.length <= 6 || showTimes
        ? <RailTimes names={railNames} />
        : (
          <button type="button" className="link-button" onClick={() => setShowTimes(true)}>
            Train times at these {railNames.length} stations
          </button>
        ))}
      {bus && !isState && (bus.routes.length === 0 ? <p>No NJ TRANSIT bus routes stop here.</p> : (
        <>
          <div className="table-scroll">
            <table className="routes">
              <thead>
                <tr>
                  <th>NJ TRANSIT bus</th>
                  <th />
                  <th className="num">Buses a weekday here</th>
                  <th className="num">Weekday riders, whole route</th>
                </tr>
              </thead>
              <tbody>
                {shown!.map((r) => (
                  <tr key={r.id}>
                    <td className="route-id">{r.id}</td>
                    <td>{r.name}</td>
                    <td className="num">{fmt(r.here)}</td>
                    <td className="num">{r.riders === undefined ? '–' : fmt(r.riders)}{r.year !== undefined && r.year !== riderYears.at(-1) && ` (${r.year})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {bus.routes.length > TOP && (
            <button type="button" className="show-all" onClick={() => setAll((a) => !a)}>
              {all ? 'Show fewer' : `Show all ${bus.routes.length} routes`}
            </button>
          )}
        </>
      ))}
      <p className="muted coverage">
        "Frequent" means a stop where 4 or more buses an hour leave at midday. Distances are straight lines from 2020
        homes. {day && `Scheduled service on ${fmtDate(day)}, `}NJ TRANSIT plus PATH and
        PATCO stations; other private buses, jitneys and ferries aren't counted. Each route's count is the buses that pick people up here.
        {riderYears.length > 0 && ` Riders are ${riderYears.at(-1)} averages for each whole route, not just the part here.`}
        {' '}<Link href="/sources">Sources and methods</Link>.
      </p>
    </section>
  )
}
