import { useMemo } from 'react'
import {
  kindOf, roleRank, roleStatus, sortRoles, useElecteds, useJuris,
  type Juris, type Role, type Seat,
} from '../lib/electeds'
import { Link } from '../lib/route'
import { fmtDate } from '../lib/terms'
import { Loading, SeatList, useDocTitle } from './shared'

/** The county a jurisdiction belongs to (`null` for statewide / federal districts). */
function countyOf(juris: Record<string, Juris>, key: string): string | null {
  for (let k: string | undefined = key; k && juris[k]; k = juris[k].parent) {
    if (kindOf(k) === 'county') return k
  }
  return null
}

/** A role's group on the index: Congress, statewide, the legislature, or its county. */
function groupOf(juris: Record<string, Juris>, role: Role): string {
  if (role.office.startsWith('U.S.')) return 'Congress'
  if (role.office === 'Governor' || role.office === 'Lieutenant Governor') return 'Statewide'
  if (role.office === 'State Senator' || role.office === 'Assembly Member') return 'State legislature'
  const c = countyOf(juris, role.juris)
  return c ? juris[c].name : 'Other'
}

const HEAD = ['Congress', 'Statewide', 'State legislature']

/** Groups in display order: federal, state, then counties alphabetically. */
function ordered(out: Map<string, Seat[]>): (readonly [string, Seat[]])[] {
  const head = HEAD.filter((g) => out.has(g))
  const counties = [...out.keys()].filter((g) => !head.includes(g)).sort()
  return [...head, ...counties].map((g) => [g, out.get(g)!] as const)
}

/** `/e`: everyone in the index, grouped federal / state / by county; then former officials, by their highest office. */
export default function ElectedsIndex() {
  const el = useElecteds()
  const jf = useJuris()
  const index = useMemo(() => {
    if (!el || !jf) return null
    const juris = jf.juris
    const current = new Map<string, Seat[]>()
    const former = new Map<string, Seat[]>()
    const add = (m: Map<string, Seat[]>, s: Seat) => {
      const g = groupOf(juris, s.role)
      if (!m.has(g)) m.set(g, [])
      m.get(g)!.push(s)
    }
    for (const [slug, person] of Object.entries(el.people)) {
      const held = person.roles.filter((role) => roleStatus(role) !== 'past')
      for (const role of held) add(current, { slug, person, role })
      if (!held.length) add(former, { slug, person, role: sortRoles(person.roles)[0] })
    }
    for (const seats of current.values()) {
      seats.sort((a, b) => roleRank(a.role) - roleRank(b.role)
        || juris[a.role.juris].name.localeCompare(juris[b.role.juris].name, 'en', { numeric: true })
        || (a.role.seat ?? '').localeCompare(b.role.seat ?? '', 'en', { numeric: true })
        || (roleStatus(a.role) === 'upcoming' ? 1 : 0) - (roleStatus(b.role) === 'upcoming' ? 1 : 0)
        || a.person.name.localeCompare(b.person.name))
    }
    // Most recently departed first.
    for (const seats of former.values()) {
      seats.sort((a, b) => roleRank(a.role) - roleRank(b.role)
        || (b.role.until ?? '').localeCompare(a.role.until ?? '')
        || a.person.name.localeCompare(b.person.name))
    }
    const people = (m: Map<string, Seat[]>) => new Set([...m.values()].flat().map((s) => s.slug)).size
    return { current: ordered(current), former: ordered(former), nCurrent: people(current), nFormer: people(former) }
  }, [el, jf])
  useDocTitle('New Jersey elected officials')
  if (!el || !jf || !index) return <Loading />
  const countyKey = (name: string) => Object.keys(jf.juris).find((k) => kindOf(k) === 'county' && jf.juris[k].name === name)
  return (
    <>
      <section className="page-head">
        <h2>New Jersey elected officials</h2>
        <div className="page-sub">
          {index.nCurrent} people, as of {fmtDate(el.asOf)}. Congress, the governor and the state
          legislature; county commissioners, executives, sheriffs, clerks and surrogates in all 21 counties (and Essex’s
          and Hudson’s registers of deeds); mayors and councils in Hudson County so far. Appointed officials aren’t listed. Includes people elected Nov 3, 2026 who haven't taken office yet. <Link href="/sources">Sources</Link>.
        </div>
      </section>
      {index.current.map(([g, seats]) => {
        const ck = countyKey(g)
        return (
          <section key={g} className="officials">
            <h2>{ck ? <Link href={jf.juris[ck].path}>{g}</Link> : g} <span className="muted">({seats.length})</span></h2>
            <SeatList seats={seats} showJuris juris={jf.juris} />
          </section>
        )
      })}
      {index.nFormer > 0 && (
        <section className="officials former" id="former">
          <h2>Former officials <span className="muted">({index.nFormer})</span></h2>
          <div className="page-sub">
            Under the highest office each held, most recently departed first. Districts on earlier maps aren’t
            outlined here.
          </div>
          {index.former.map(([g, seats]) => (
            <div key={g}>
              <h3>{g} <span className="muted">({seats.length})</span></h3>
              <SeatList seats={seats} showJuris juris={jf.juris} />
            </div>
          ))}
        </section>
      )}
      <p className="muted coverage">Districts: <Link href="/nj">all NJ congressional and legislative districts</Link>.</p>
    </>
  )
}
