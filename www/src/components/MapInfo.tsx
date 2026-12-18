import type { ReactNode } from 'react'
import type { RegionMetric } from './MapExplorer'

/** Officials for one voting district (`hhvs districts` → `districts_34017.json`). */
export interface DistrictOfficials {
  muni: string | null
  ward: string | null
  ld: number | null
  cd: number | null
  hccd: number | null
  mayor: string | null
  /** Muni-wide officials by role ("At-large", "Council", "Commissioners", …). */
  council: [role: string, names: string[]][]
  wardCouncil: string[]
  commissioner: string | null
  countyExec: string | null
  sheriff: string | null
  stateSenator: string | null
  assembly: string[]
  usRep: string | null
  usSenators: string[]
  governor: string | null
}

export interface Rollup {
  label: string
  metric: RegionMetric | null
  /** e.g. "≈ 7 tracts" when the rollup is approximated from finer units. */
  note?: string
  officials: [role: string, names: string[]][]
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

function Officials({ rows }: { rows: Rollup['officials'] }) {
  const shown = rows.filter(([, names]) => names.length > 0)
  if (!shown.length) return null
  return (
    <div className="mi-officials">
      {shown.map(([role, names]) => (
        <div key={role} className="mi-official"><span>{role}</span><span>{names.join(', ')}</span></div>
      ))}
    </div>
  )
}

/** Build the containing-region rollups (ward → muni → county → districts)
 *  for the hovered feature. Officials come from the district under the
 *  cursor, when one is known (Hudson County only, for now). */
export function rollupsFor({
  ward, wardMetric, wardTracts,
  muni, muniMetric,
  county, countyMetric,
  district,
}: {
  ward?: string; wardMetric: RegionMetric | null; wardTracts: number
  muni?: string; muniMetric: RegionMetric | null
  county?: string; countyMetric: RegionMetric | null
  district: DistrictOfficials | null
}): Rollup[] {
  const d = district
  const out: Rollup[] = []
  if (ward) out.push({
    label: ward,
    metric: wardMetric,
    note: wardTracts ? `≈ from ${wardTracts} tract${wardTracts === 1 ? '' : 's'}, housing-weighted` : undefined,
    officials: [['Council', d?.wardCouncil ?? []]],
  })
  if (muni) out.push({
    label: muni,
    metric: muniMetric,
    officials: [['Mayor', d?.mayor ? [d.mayor] : []], ...(d?.council ?? [])],
  })
  if (county) out.push({
    label: county,
    metric: countyMetric,
    officials: [
      ['Executive', d?.countyExec ? [d.countyExec] : []],
      [d?.hccd ? `Commissioner (D${d.hccd})` : 'Commissioner', d?.commissioner ? [d.commissioner] : []],
      ['Sheriff', d?.sheriff ? [d.sheriff] : []],
    ],
  })
  if (d) {
    if (d.ld) out.push({
      label: `Legislative District ${d.ld}`,
      metric: null,
      officials: [['Senate', d.stateSenator ? [d.stateSenator] : []], ['Assembly', d.assembly]],
    })
    out.push({
      label: d.cd ? `NJ-${d.cd}` : 'Federal',
      metric: null,
      officials: [['House', d.usRep ? [d.usRep] : []], ['Senate', d.usSenators]],
    })
  }
  return out
}

export default function MapInfo({
  title,
  metric,
  rollups,
  hint,
  docked,
  pinned,
}: {
  title?: string
  metric?: RegionMetric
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
