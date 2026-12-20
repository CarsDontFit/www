import type { ReactNode } from 'react'
import { STATE_FIPS, idOf, kindOf, roleStatus, type JurisKind, type Seat } from '../lib/juris'
import { Link } from '../lib/route'
import { termShort } from '../lib/terms'
import type { Transit } from '../lib/transit'
import Avatar from './Avatar'
import type { RegionMetric } from './MapExplorer'

/** Rows of officials: ["Council", [{ name, slug }, …]]. */
export type OfficialRows = [role: string, people: { name: string; slug: string }[]][]

/** What a band says about its region. */
export type BandStats = Pick<RegionMetric, 'cf' | 'v4' | 'total' | 'totalVeh'>

/** One region in the panel, tinted by kind. */
export interface Band {
  kind: JurisKind
  label: string
  stats?: BandStats | null
  /** e.g. "≈ 7 tracts" when the stats are approximated from finer units. */
  note?: string
  transit?: Transit
  officials: OfficialRows
  /** A district's members, incoming ones too: shown instead of `officials`. */
  members?: Seat[]
}

/** The region under the cursor, at the map's own level. */
export interface Hovered {
  /** Its band's tint: a jurisdiction kind, or `unit` for Census tracts and places. */
  kind: JurisKind | 'unit'
  title: string
  metric?: RegionMetric
  transit?: Transit
  officials: OfficialRows
  members?: Seat[]
  /** Finer than the selected region, and outside it. */
  outside: boolean
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const pct0 = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`

const Row = ({ label, value }: { label: string; value?: string }) => (
  <div className="mi-row"><span>{label}</span><span>{value ?? '–'}</span></div>
)

/** How many homes are near transit. */
function TransitRows({ t }: { t: Transit }) {
  return (
    <div className="mi-transit">
      <Row label="homes ≤ ½ mi from rail" value={pct0(t.rail)} />
      <Row label="typical home to rail" value={`${t.railMi < 10 ? t.railMi.toFixed(1) : Math.round(t.railMi)} mi`} />
      <Row label="homes ≤ ¼ mi from a bus" value={pct0(t.bus)} />
      <Row label="… from a frequent bus" value={pct0(t.freq)} />
    </div>
  )
}

/** Always the same rows, so they stay put from one region to the next. */
function Stats({ m }: { m?: RegionMetric }) {
  return (
    <>
      <Row label="car-free" value={m && `${pct(m.cf)} · ${m.cfHH.toLocaleString()}`} />
      <Row label="4+ veh" value={m && `${pct(m.v4)} · ${m.v4HH.toLocaleString()}`} />
      <Row label="vehicles" value={m && m.totalVeh.toLocaleString()} />
      {m && m.pcap > 0 && <Row label="veh/person" value={m.pcap.toFixed(2)} />}
      <Row label="total HH" value={m && m.total.toLocaleString()} />
    </>
  )
}

/** A district's members: who they are, how long they've served, when they're up. */
function Members({ seats, linked }: { seats: Seat[]; linked?: boolean }) {
  return (
    <ul className="mi-members">
      {seats.map(({ slug, person, role }) => (
        <li key={`${slug}:${role.office}`}>
          <Avatar slug={slug} person={person} upcoming={roleStatus(role) === 'upcoming'} />
          <span>
            <span className="mi-who">
              {linked ? <Link href={`/e/${slug}`} keepMap>{person.name}</Link> : person.name}
              {person.party && ` (${person.party})`}
            </span>
            <span className="mi-sub">{OFFICE_SHORT[role.office] ?? role.office} · {termShort(slug, role)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function Officials({ rows, linked }: { rows: OfficialRows; linked?: boolean }) {
  if (!rows.length) return null
  return (
    <div className="mi-officials">
      {rows.map(([role, people]) => (
        <div key={role} className="mi-official">
          <span>{role}</span>
          <span>
            {people.map(({ name, slug }, i) => (
              <span key={slug}>{i > 0 && ', '}{linked ? <Link href={`/e/${slug}`}>{name}</Link> : name}</span>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

function BandView({ band: { kind, label, stats, note, transit, officials, members }, selected }: { band: Band; selected?: boolean }) {
  return (
    <div className={`mi-band mi-${selected ? 'selected' : kind}`}>
      <div className="mi-head">
        <span className="mi-name">{label}</span>
        {stats && <span className="mi-cf">{pct(stats.cf)} car-free</span>}
      </div>
      {stats && (kind !== 'ld' && kind !== 'cd' || selected) && (
        <div className="mi-sub">
          {stats.total.toLocaleString()} HH · {stats.totalVeh.toLocaleString()} vehicles
          {selected && <> · {pct(stats.v4)} with 4+</>}
          {note && <> · {note}</>}
        </div>
      )}
      {transit && <TransitRows t={transit} />}
      {members ? <Members seats={members} linked={selected} /> : <Officials rows={officials} linked={selected} />}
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

/** Current officials by office, in `seatsFor` order. */
export function officialRows(seats: Seat[]): OfficialRows {
  const rows = new Map<string, OfficialRows[number][1]>()
  for (const { slug, person, role } of seats) {
    if (roleStatus(role) !== 'current') continue
    const label = role.title === 'Mayor' ? 'Mayor' : OFFICE_SHORT[role.office] ?? role.office
    rows.set(label, [...rows.get(label) ?? [], { name: person.name, slug }])
  }
  return [...rows]
}

/** Bands for the regions containing a spot, finest first: ward, muni, county,
 *  legislative and congressional district. The selected region has its own
 *  band, so it's left out. */
export function containingBands({
  ward, wardStats, wardTracts,
  muni, muniStats,
  county, countyStats,
  districts = {}, districtStats,
  officials, selected,
}: {
  ward?: { id: string; name: string }; wardStats?: BandStats | null; wardTracts?: number
  muni?: { id: string; name: string }; muniStats?: BandStats | null
  county?: { id: string; name: string }; countyStats?: BandStats | null
  /** Ids of the districts the spot is in. */
  districts?: { cocom?: string; ld?: string; cd?: string }
  districtStats?: (key: string) => BandStats | null
  /** Officials elected from a jurisdiction (`juris_<st>.json` key). */
  officials: (key: string) => OfficialRows
  /** The selected region's key. */
  selected?: string
}): Band[] {
  const out: Band[] = []
  const add = (key: string, band: Omit<Band, 'kind' | 'officials'> & { officials?: OfficialRows }) => {
    if (key !== selected) out.push({ kind: kindOf(key), officials: officials(key), ...band })
  }
  const { cocom, ld, cd } = districts
  const cocomNum = cocom?.split('-')[1]
  const cocomKey = cocom && `cocom:${cocom}` !== selected ? `cocom:${cocom}` : undefined
  if (ward) add(`ward:${ward.id}`, {
    label: ward.name,
    stats: wardStats,
    note: wardTracts ? `≈ from ${wardTracts} tract${wardTracts === 1 ? '' : 's'}` : undefined,
  })
  if (muni) add(`muni:${muni.id}`, { label: muni.name, stats: muniStats })
  if (county) {
    const key = `county:${county.id}`
    if (key === selected) {
      if (cocomKey) add(cocomKey, {
        label: `Commissioner District ${cocomNum}`,
        officials: officials(cocomKey).map(([, people]): OfficialRows[number] => ['Commissioner', people]),
      })
    } else {
      add(key, {
        label: county.name,
        stats: countyStats,
        officials: [
          ...officials(key),
          ...(cocomKey ? officials(cocomKey).map(([, people]): OfficialRows[number] => [`Commissioner (D${cocomNum})`, people]) : []),
        ],
      })
    }
  }
  if (ld) add(`ld:${ld}`, { label: `Legislative District ${Number(ld.slice(2))}`, stats: districtStats?.(`ld:${ld}`) })
  if (cd) add(`cd:${cd}`, {
    label: `Congressional District ${Number(cd.slice(2))}`,
    stats: districtStats?.(`cd:${cd}`),
    officials: [
      ...officials(`cd:${cd}`),
      // The whole state's, unless its own band is up.
      ...(selected && kindOf(selected) === 'state' && idOf(selected) === STATE_FIPS
        ? []
        : officials(`state:${STATE_FIPS}`).filter(([label]) => label === 'Senate')),
    ],
  })
  return out
}

/** The map's info panel: the selected region on top, where it stays while the
 *  cursor moves; then the region under the cursor; then the ones containing it. */
export default function MapInfo({
  selected,
  hovered,
  bands,
  hint,
  docked,
  unpinHint,
}: {
  selected?: Band
  hovered?: Hovered
  bands: Band[]
  hint: string
  /** Render in flow below the map (phones) rather than over it. */
  docked?: boolean
  /** How to clear the selection, where that's possible. */
  unpinHint?: string
}) {
  const resting = !selected && !hovered
  let body: ReactNode
  if (resting) {
    body = <div className="mi-hint">{hint}</div>
  } else {
    body = (
      <>
        {selected && <BandView band={selected} selected />}
        <div className={hovered?.outside ? 'mi-outside' : undefined}>
          {hovered && (
            <div className={`mi-band mi-${hovered.kind}`}>
              <div className="mi-head">
                <span className="mi-name">{hovered.title}</span>
                {hovered.outside && <span className="mi-tag">outside</span>}
              </div>
              <Stats m={hovered.metric} />
              {hovered.transit && <TransitRows t={hovered.transit} />}
              {hovered.members ? <Members seats={hovered.members} /> : <Officials rows={hovered.officials} />}
            </div>
          )}
          {bands.map((b) => <BandView key={b.kind} band={b} />)}
        </div>
        {!hovered && unpinHint && <div className="mi-unpin">{unpinHint}</div>}
      </>
    )
  }
  return <div className={`map-info ${docked ? 'docked' : ''} ${resting ? 'resting' : ''}`}>{body}</div>
}
