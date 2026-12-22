import Avatar from './Avatar'
import { Link } from '../lib/route'
import { roleLabel, type Seat } from '../lib/juris'
import { PartyTag, TermNote } from '../pages/shared'

/** A place's officials, big: face, name, office, time in office. */
export default function OfficialCards({ seats }: { seats: Seat[] }) {
  if (!seats.length) return null
  return (
    <ul className="official-cards">
      {seats.map(({ slug, person, role }) => (
        <li key={`${slug}:${role.office}:${role.juris}:${role.since ?? ''}`}>
          <Link href={`/e/${slug}`} keepMap className="oc-face" aria-label={person.name}>
            <Avatar person={person} upcoming={!!role.since && role.since > new Date().toISOString().slice(0, 10)} />
          </Link>
          <div>
            <div className="oc-title"><Link href={`/e/${slug}`} keepMap className="oc-name">{person.name}</Link> <PartyTag party={person.party} /></div>
            <div className="oc-role">{roleLabel(role)}</div>
            <TermNote slug={slug} role={role} />
          </div>
        </li>
      ))}
    </ul>
  )
}
