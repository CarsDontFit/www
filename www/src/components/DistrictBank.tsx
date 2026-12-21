import { useMemo, useState, type ReactNode } from 'react'
import { FloatingPortal, flip, offset, shift, useFloating, useHover, useInteractions } from '@floating-ui/react'
import { idOf, kindOf, roleLabel, roleStatus, seatsFor, type ElectedsFile, type JurisFile, type Seat } from '../lib/electeds'
import type { DistrictLevel } from '../lib/params'
import { Link } from '../lib/route'
import { termShort } from '../lib/terms'
import Avatar, { lastName } from './Avatar'

/** One official: portrait (or initials), ringed by party, and last name. */
function Face({ seat: { slug, person, role }, current }: { seat: Seat; current: boolean }) {
  const [open, setOpen] = useState(false)
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([useHover(context)])
  const upcoming = roleStatus(role) === 'upcoming'
  return (
    <>
      <span ref={refs.setReference} {...getReferenceProps()}>
        <Link href={`/e/${slug}`} keepMap className={`face ${current ? 'current' : ''}`} aria-label={person.name} aria-current={current ? 'page' : undefined}>
          <Avatar person={person} upcoming={upcoming} />
          <span className="face-name">{lastName(person)}</span>
        </Link>
      </span>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} className="toggle-tooltip" style={floatingStyles} {...getFloatingProps()}>
            <strong>{person.name}</strong>{person.party && ` (${person.party})`}<br />
            {roleLabel(role)}
            <br />{termShort(slug, role)}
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
export default function DistrictBank({ kind, jf, el, district, person, children }: {
  kind: DistrictLevel
  jf: JurisFile
  el: ElectedsFile | null
  /** The page's district (key) or official (slug). */
  district?: string
  person?: string
  /** Shown between the heading and the bank, e.g. a map of the districts. */
  children?: ReactNode
}) {
  const rows = useMemo(() => Object.keys(jf.juris)
    .filter((k) => kindOf(k) === kind)
    .map((k) => ({ key: k, n: Number(idOf(k).slice(2)), seats: seatsFor(el, k) }))
    .sort((a, b) => a.n - b.n), [jf, el, kind])
  return (
    <section className="district-bank">
      <h2>{TITLE[kind]} <span className="muted small">{NOTE[kind]}</span></h2>
      {children}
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
