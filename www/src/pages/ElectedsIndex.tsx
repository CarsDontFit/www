import { useMemo } from 'react'
import {
  kindOf, roleRank, roleStatus, useElecteds, useJuris,
  type Juris, type Seat,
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

/** `/e`: everyone in the index, grouped federal / state / by county. */
export default function ElectedsIndex() {
  const el = useElecteds()
  const jf = useJuris()
  const groups = useMemo(() => {
    if (!el || !jf) return null
    const out = new Map<string, Seat[]>()
    const add = (g: string, s: Seat) => { if (!out.has(g)) out.set(g, []); out.get(g)!.push(s) }
    for (const [slug, person] of Object.entries(el.people)) {
      for (const role of person.roles) {
        if (roleStatus(role) === 'past') continue
        const s = { slug, person, role }
        if (role.office.startsWith('U.S.')) add('Congress', s)
        else if (role.office === 'Governor' || role.office === 'Lieutenant Governor') add('Statewide', s)
        else if (role.office === 'State Senator' || role.office === 'Assembly Member') add('State legislature', s)
        else {
          const c = countyOf(jf.juris, role.juris)
          add(c ? jf.juris[c].name : 'Other', s)
        }
      }
    }
    for (const seats of out.values()) {
      seats.sort((a, b) => roleRank(a.role) - roleRank(b.role)
        || jf.juris[a.role.juris].name.localeCompare(jf.juris[b.role.juris].name, 'en', { numeric: true })
        || (a.role.seat ?? '').localeCompare(b.role.seat ?? '', 'en', { numeric: true })
        || (roleStatus(a.role) === 'upcoming' ? 1 : 0) - (roleStatus(b.role) === 'upcoming' ? 1 : 0)
        || a.person.name.localeCompare(b.person.name))
    }
    const head = ['Congress', 'Statewide', 'State legislature'].filter((g) => out.has(g))
    const counties = [...out.keys()].filter((g) => !head.includes(g)).sort()
    return [...head, ...counties].map((g) => [g, out.get(g)!] as const)
  }, [el, jf])
  useDocTitle('New Jersey elected officials')
  if (!el || !jf || !groups) return <Loading />
  const countyKey = (name: string) => Object.keys(jf.juris).find((k) => kindOf(k) === 'county' && jf.juris[k].name === name)
  return (
    <>
      <section className="page-head">
        <h2>New Jersey elected officials</h2>
        <div className="page-sub">
          {Object.keys(el.people).length} people, as of {fmtDate(el.asOf)}. Congress, the governor and the state
          legislature; county commissioners, executives and sheriffs in all 21 counties; mayors and councils in Hudson
          County so far. Includes people elected Nov 3, 2026 who haven't taken office yet. <Link href="/sources">Sources</Link>.
        </div>
      </section>
      {groups.map(([g, seats]) => {
        const ck = countyKey(g)
        return (
          <section key={g} className="officials">
            <h2>{ck ? <Link href={jf.juris[ck].path}>{g}</Link> : g} <span className="muted">({seats.length})</span></h2>
            <SeatList seats={seats} showJuris juris={jf.juris} />
          </section>
        )
      })}
      <p className="muted coverage">Districts: <Link href="/nj">all NJ congressional and legislative districts</Link>.</p>
    </>
  )
}
