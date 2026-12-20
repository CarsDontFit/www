import { useMemo, useState } from 'react'
import { FloatingPortal, flip, offset, shift, useFloating, useHover, useInteractions } from '@floating-ui/react'
import { idOf, kindOf, roleLabel, roleStatus, seatsFor, type ElectedsFile, type JurisFile, type Seat } from '../lib/electeds'
import type { DistrictLevel } from '../lib/params'
import { Link } from '../lib/route'
import { fmtDate } from '../pages/shared'

const SUFFIX = /,?\s+(Jr\.?|Sr\.?|II|III|IV)$/

/** Two-word surnames, which a name alone doesn't tell from a middle name. */
const SURNAMES: Record<string, string> = {
  'bonnie-watson-coleman': 'Watson Coleman',
  'eliana-pintor-marin': 'Pintor Marin',
  'jefferson-van-drew': 'Van Drew',
}

/** "Thomas H. Kean Jr." → ["TK", "Kean"]. */
function shortName(slug: string, name: string): [initials: string, last: string] {
  const words = name.replace(SUFFIX, '').split(/\s+/)
  const last = SURNAMES[slug] ?? words.at(-1)!
  return [words[0][0] + last[0], last]
}

/** One official: portrait (or initials), ringed by party, and last name. */
function Face({ seat: { slug, person, role }, current }: { seat: Seat; current: boolean }) {
  const [open, setOpen] = useState(false)
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([useHover(context)])
  const [initials, last] = shortName(slug, person.name)
  const upcoming = roleStatus(role) === 'upcoming'
  const cls = ['face', person.party && `face-${person.party.toLowerCase()}`, upcoming && 'upcoming', current && 'current']
  return (
    <>
      <span ref={refs.setReference} {...getReferenceProps()}>
        <Link href={`/e/${slug}`} keepMap className={cls.filter(Boolean).join(' ')} aria-label={person.name} aria-current={current ? 'page' : undefined}>
          <span className="face-img">
            {person.photo ? <img src={person.photo.url} alt="" loading="lazy" /> : initials}
          </span>
          <span className="face-name">{last}</span>
        </Link>
      </span>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} className="toggle-tooltip" style={floatingStyles} {...getFloatingProps()}>
            <strong>{person.name}</strong>{person.party && ` (${person.party})`}<br />
            {roleLabel(role)}
            {upcoming && role.since && <><br />takes office {fmtDate(role.since)}</>}
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

const TITLE: Record<DistrictLevel, string> = { ld: 'Legislative districts', cd: 'Congressional districts' }
const NOTE: Record<DistrictLevel, string> = {
  ld: 'Each elects one state senator (first) and two Assembly members.',
  cd: 'Each elects one U.S. representative.',
}

/** Every district of a kind with its members, to move between them. */
export default function DistrictBank({ kind, jf, el, district, person }: {
  kind: DistrictLevel
  jf: JurisFile
  el: ElectedsFile | null
  /** The page's district (key) or official (slug). */
  district?: string
  person?: string
}) {
  const rows = useMemo(() => Object.keys(jf.juris)
    .filter((k) => kindOf(k) === kind)
    .map((k) => ({ key: k, n: Number(idOf(k).slice(2)), seats: seatsFor(el, k) }))
    .sort((a, b) => a.n - b.n), [jf, el, kind])
  return (
    <section className="district-bank">
      <h2>{TITLE[kind]} <span className="muted small">{NOTE[kind]}</span></h2>
      <ul className={`bank bank-${kind}`}>
        {rows.map(({ key, n, seats }) => (
          <li key={key} className={key === district ? 'current' : undefined}>
            <Link href={jf.juris[key].path} keepMap className="bank-n" aria-label={jf.juris[key].name}>{n}</Link>
            {seats.map((s) => <Face key={`${s.slug}:${s.role.office}`} seat={s} current={s.slug === person} />)}
          </li>
        ))}
      </ul>
    </section>
  )
}
