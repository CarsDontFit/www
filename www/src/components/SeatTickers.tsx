import Avatar from './Avatar'
import { fmt, fmtBig, useNow } from './CounterGrid'
import { COUNTERS, dateMs, yearsBetween } from '../lib/counters'
import { isMember, jurisTitle, memberLabel, roleLabel, roleStatus, type Juris, type Seat } from '../lib/juris'
import { Link } from '../lib/route'
import { fmtDate } from '../lib/terms'

const OWNERSHIP = COUNTERS.find((c) => c.key === 'ownership')!

/** Side by side, one running total per official: what their constituents (their ward's or district's
 *  households, or the whole place's) have spent owning cars since they took office. Officials with the
 *  same constituents and start date (a mayor and at-large members elected together) share one. */
export default function SeatTickers({ seats, juris, place }: { seats: Seat[]; juris: Record<string, Juris>; place: string }) {
  const now = useNow()
  const rows = seats.filter((s) => s.role.since && roleStatus(s.role) === 'current' && juris[s.role.juris])
  // Only worth it where officials answer to different parts of the place.
  if (new Set(rows.map((s) => s.role.juris)).size < 2) return null
  const groups = new Map<string, Seat[]>()
  for (const s of rows) {
    const k = `${s.role.juris}|${s.role.since}`
    groups.set(k, [...groups.get(k) ?? [], s])
  }
  const undated = seats.filter((s) => !s.role.since && roleStatus(s.role) === 'current')
  const parts = rows.some((s) => s.role.juris.startsWith('ward:')) ? 'ward' : 'district'
  return (
    <div className="seat-tickers">
      <h3>Since each took office</h3>
      <p className="muted">
        What each official’s constituents have spent owning cars: a {parts}’s households for its member, all
        of {jurisTitle(juris, place)}’s for the rest. {OWNERSHIP.basis}, as above.
      </p>
      <ul>
        {[...groups].map(([k, group]) => {
          const { juris: jk, since } = group[0].role
          const perYear = juris[jk].veh * OWNERSHIP.perVehicle
          const total = perYear * yearsBetween(dateMs(since!), now)
          return (
            <li key={k} className={group.length > 1 ? 'group' : undefined}>
              {group.map(({ slug, person, role }) => (
                <Link key={slug} href={`/e/${slug}`} keepMap className="st-who">
                  <Avatar person={person} />
                  <span>
                    <span className="st-name">{person.name}</span>
                    <span className="st-seat">{isMember(role) ? memberLabel(role) : roleLabel(role)}</span>
                  </span>
                </Link>
              ))}
              <div className="st-value">${fmt(total)}</div>
              <div className="st-basis">
                <span>since {fmtDate(since!)}</span> · <span>≈ ${fmtBig(perYear)}/yr</span>
              </div>
            </li>
          )
        })}
      </ul>
      {undated.length > 0 && (
        <p className="muted st-undated">
          Not shown, for want of a start date: {undated.map(({ slug, person, role }, i) => (
            <span key={slug}>{i > 0 && ', '}<Link href={`/e/${slug}`} keepMap>{person.name}</Link> ({isMember(role) ? memberLabel(role) : roleLabel(role)})</span>
          ))}.
        </p>
      )}
    </div>
  )
}
