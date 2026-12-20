import type { ReactNode } from 'react'
import { STATE_FIPS, roleStatus, type Seat } from '../lib/juris'
import type { RegionMetric } from './MapExplorer'

/** The districts one voting district falls in (`hhvs districts` → `districts_34017.json`). */
export interface DistrictIds {
  ld: number | null
  cd: number | null
  /** County commissioner district. */
  hccd: number | null
}

export type OfficialRows = [role: string, names: string[]][]

export interface Rollup {
  label: string
  metric: RegionMetric | null
  /** e.g. "≈ 7 tracts" when the rollup is approximated from finer units. */
  note?: string
  officials: OfficialRows
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`

function Stats({ m }: { m: RegionMetric }) {
  return (
    <>
      <div className="mi-row"><span>car-free</span><span>{pct(m.cf)} · {m.cfHH.toLocaleString()}</span></div>
      <div className="mi-row"><span>4+ veh</span><span>{pct(m.v4)} · {m.v4HH.toLocaleString()}</span></div>
      <div className="mi-row"><span>vehicles</span><span>{m.totalVeh.toLocaleString()}</span></div>
      {m.pcap > 0 && <div className="mi-row"><span>veh/person</span><span>{m.pcap.toFixed(2)}</span></div>}
      <div className="mi-row"><span>total HH</span><span>{m.total.toLocaleString()}</span></div>
    </>
  )
}

function Officials({ rows }: { rows: OfficialRows }) {
  if (!rows.length) return null
  return (
    <div className="mi-officials">
      {rows.map(([role, names]) => (
        <div key={role} className="mi-official"><span>{role}</span><span>{names.join(', ')}</span></div>
      ))}
    </div>
  )
}

const OFFICE_SHORT: Record<string, string> = {
  'U.S. Senator': 'Senate',
  'U.S. Representative': 'House',
  'Lieutenant Governor': 'Lt. Governor',
  'State Senator': 'Senate',
  'Assembly Member': 'Assembly',
  'County Executive': 'Executive',
  'County Commissioner': 'Commissioners',
  'Municipal Commissioner': 'Commissioners',
  'Council Member': 'Council',
}

/** Current officials by office, in `seatsFor` order: [["Mayor", […]], ["Council", […]]]. */
export function officialRows(seats: Seat[]): OfficialRows {
  const rows = new Map<string, string[]>()
  for (const { person, role } of seats) {
    if (roleStatus(role) !== 'current') continue
    const label = role.title === 'Mayor' ? 'Mayor' : OFFICE_SHORT[role.office] ?? role.office
    rows.set(label, [...rows.get(label) ?? [], person.name])
  }
  return [...rows]
}

/** Build the containing-region rollups (ward → muni → county → districts)
 *  for the hovered feature. `district` is the one under the cursor, when
 *  known (Hudson County only, for now). */
export function rollupsFor({
  ward, wardMetric, wardTracts,
  muni, muniMetric,
  county, countyMetric,
  district, officials,
}: {
  ward?: { id: string; name: string }; wardMetric: RegionMetric | null; wardTracts: number
  muni?: { id: string; name: string }; muniMetric: RegionMetric | null
  county?: { id: string; name: string }; countyMetric: RegionMetric | null
  district: DistrictIds | null
  /** Officials elected from a jurisdiction (`juris_<st>.json` key). */
  officials: (key: string) => OfficialRows
}): Rollup[] {
  const d = district
  const out: Rollup[] = []
  if (ward) out.push({
    label: ward.name,
    metric: wardMetric,
    note: wardTracts ? `≈ from ${wardTracts} tract${wardTracts === 1 ? '' : 's'}, housing-weighted` : undefined,
    officials: officials(`ward:${ward.id}`),
  })
  if (muni) out.push({ label: muni.name, metric: muniMetric, officials: officials(`muni:${muni.id}`) })
  if (county) out.push({
    label: county.name,
    metric: countyMetric,
    officials: [
      ...officials(`county:${county.id}`),
      ...(d?.hccd ? officials(`cocom:${county.id}-${d.hccd}`).map(([, names]): OfficialRows[number] => [`Commissioner (D${d.hccd})`, names]) : []),
    ],
  })
  if (d) {
    if (d.ld) out.push({
      label: `Legislative District ${d.ld}`,
      metric: null,
      officials: officials(`ld:${STATE_FIPS}${String(d.ld).padStart(3, '0')}`),
    })
    out.push({
      label: d.cd ? `NJ-${d.cd}` : 'Federal',
      metric: null,
      officials: [
        ...(d.cd ? officials(`cd:${STATE_FIPS}${String(d.cd).padStart(2, '0')}`) : []),
        ...officials(`state:${STATE_FIPS}`).filter(([label]) => label === 'Senate'),
      ],
    })
  }
  return out
}

export default function MapInfo({
  title,
  metric,
  officials = [],
  rollups,
  hint,
  docked,
  pinned,
}: {
  title?: string
  metric?: RegionMetric
  /** The titled region's own officials. */
  officials?: OfficialRows
  rollups: Rollup[]
  hint: string
  /** Render in flow below the map (phones) rather than over it. */
  docked?: boolean
  /** Showing the pinned region (nothing hovered); the text says how to unpin. */
  pinned?: string
}) {
  let body: ReactNode
  if (!title) {
    body = <div className="mi-hint">{hint}</div>
  } else {
    body = (
      <>
        <div className="mi-name">{title}</div>
        {metric && <Stats m={metric} />}
        <Officials rows={officials} />
        {rollups.map((r) => (
          <div key={r.label} className="mi-section">
            <div className="mi-section-head">
              <span className="mi-section-name">{r.label}</span>
              {r.metric && <span className="mi-section-cf">{pct(r.metric.cf)} car-free</span>}
            </div>
            {r.metric && (
              <div className="mi-section-sub">
                {r.metric.total.toLocaleString()} HH · {r.metric.totalVeh.toLocaleString()} vehicles
                {r.note && <> · {r.note}</>}
              </div>
            )}
            <Officials rows={r.officials} />
          </div>
        ))}
        {pinned && <div className="mi-pinned">{pinned}</div>}
      </>
    )
  }
  return <div className={`map-info ${docked ? 'docked' : ''} ${title ? '' : 'resting'} ${pinned ? 'pinned' : ''}`}>{body}</div>
}
