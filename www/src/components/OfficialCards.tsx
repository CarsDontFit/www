import Avatar from './Avatar'
import { Link } from '../lib/route'
import { isMember, memberLabel, roleLabel, roleStatus, type Seat } from '../lib/juris'
import { PartyTag, TermNote } from '../pages/shared'

const key = ({ slug, role }: Seat) => `${slug}:${role.office}:${role.juris}:${role.since ?? ''}`

/** A place's officials: its leaders big (face, name, office, time in office); where there are
 *  more than a few, a council's or commission's members smaller, by seat. */
export default function OfficialCards({ seats }: { seats: Seat[] }) {
  if (!seats.length) return null
  const compact = seats.length > 4
  const big = compact ? seats.filter((s) => !isMember(s.role)) : seats
  const small = compact ? seats.filter((s) => isMember(s.role)) : []
  return (
    <div className="official-cards-wrap">
      {big.length > 0 && (
        <ul className="official-cards">
          {big.map((s) => {
            const { slug, person, role } = s
            return (
              <li key={key(s)}>
                <Link href={`/e/${slug}`} keepMap className="oc-face" aria-label={person.name}>
                  <Avatar person={person} upcoming={roleStatus(role) === 'upcoming'} />
                </Link>
                <div>
                  <div className="oc-title"><Link href={`/e/${slug}`} keepMap className="oc-name">{person.name}</Link> <PartyTag party={person.party} /></div>
                  <div className="oc-role">{roleLabel(role)}</div>
                  <TermNote slug={slug} role={role} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {small.length > 0 && (
        <ul className="official-cards members">
          {small.map((s) => {
            const { slug, person, role } = s
            return (
              <li key={key(s)}>
                <Link href={`/e/${slug}`} keepMap className="oc-face" aria-label={person.name}>
                  <Avatar person={person} upcoming={roleStatus(role) === 'upcoming'} />
                </Link>
                <div>
                  <div className="oc-title"><Link href={`/e/${slug}`} keepMap className="oc-name">{person.name}</Link> <PartyTag party={person.party} /></div>
                  <div className="oc-role">{memberLabel(role)}</div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
