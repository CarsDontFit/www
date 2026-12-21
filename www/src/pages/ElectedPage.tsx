import { useState } from 'react'
import {
  FloatingPortal, flip, offset, safePolygon, shift, useClick, useDismiss, useFloating, useHover, useInteractions, useRole,
} from '@floating-ui/react'
import { CounterGrid, CounterRange, jan1, standardPresets, useCounterRange, type RangePreset } from '../components/CounterGrid'
import {
  jurisTitle, kindOf, roleLabel, roleStatus, sortRoles, useElecteds, useJuris,
  type ElectedsFile, type JurisFile, type Person,
} from '../lib/electeds'
import { Link } from '../lib/route'
import { fmtDate } from '../lib/terms'
import { lastName } from '../components/Avatar'
import DistrictBank from '../components/DistrictBank'
import DistrictSketch from '../components/DistrictSketch'
import TransitSection from '../components/TransitSection'
import {
  FocusMap, LinkGroups, Loading, NotFound, PartyTag, TermNote, useDocTitle, useSources,
  type SourceLink, type SourcesFile,
} from './shared'

/** `/e/<slug>`: one elected official. */
export default function ElectedPage({ slug }: { slug: string }) {
  const el = useElecteds()
  const jf = useJuris()
  if (!el || !jf) return <Loading />
  const person = el.people[slug]
  if (!person) return <NotFound what="official" />
  return <ElectedView key={slug} slug={slug} person={person} el={el} jf={jf} />
}

function SourceLinks({ ids, sources }: { ids: string[]; sources: SourcesFile | null }) {
  if (!sources) return null
  const links: SourceLink[] = []
  for (const id of ids) {
    const place = sources.places[id]
    if (place) links.push(...place.sources)
    else {
      const { hostname: host } = new URL(id)
      links.push({ host, url: id, refused: sources.refusedHosts.includes(host) })
    }
  }
  return links.length ? <span className="src-links">Sources: <LinkGroups links={links} /></span> : null
}

/** An "i" on the photo's corner; its credit and license show on hover (mouse) or tap. */
function PhotoCredit({ photo }: { photo: NonNullable<Person['photo']> }) {
  const [open, setOpen] = useState(false)
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, { mouseOnly: true, handleClose: safePolygon() }),
    useClick(context, { ignoreMouse: true }),
    useDismiss(context),
    useRole(context),
  ])
  return (
    <>
      <button ref={refs.setReference} type="button" className="photo-credit-btn" aria-label="Photo credit" {...getReferenceProps()}>i</button>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} className="toggle-tooltip photo-credit" style={floatingStyles} {...getFloatingProps()}>
            Photo: <a href={photo.source} target="_blank" rel="noreferrer">{photo.credit}</a>
            {' '}({photo.licenseUrl
              ? <a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a>
              : photo.license}), cropped
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

/** A source note as a sentence: "resigned 2026-12-04" → "Resigned Dec 4, 2026.". */
function sentence(note: string): string {
  const s = note.replace(/\b\d{4}-\d{2}-\d{2}\b/g, fmtDate)
  return `${s[0].toUpperCase()}${s.slice(1)}${/[.)]$/.test(s) ? '' : '.'}`
}

function ElectedView({ slug, person, jf, el }: { slug: string; person: Person; jf: JurisFile; el: ElectedsFile }) {
  const sources = useSources()
  const juris = jf.juris
  const roles = sortRoles(person.roles)
  const primary = roles[0]
  const j = juris[primary.juris]
  const kind = kindOf(primary.juris)
  const today = new Date().toISOString().slice(0, 10)
  const started = primary.since && primary.since <= today ? primary.since : undefined
  const range = useCounterRange(started ?? jan1())
  const presets: RangePreset[] = [
    ...(started ? [{ key: 'term', label: `Since taking office (${fmtDate(started)})`, since: started }] : []),
    ...standardPresets().filter((p) => p.since !== started),
  ]
  const approx = j.tracts ? `apportioned from ${j.tracts} tracts by 2020 housing units` : undefined
  const status = roleStatus(primary)
  useDocTitle(`${person.name}: ${roleLabel(primary)} · ${jurisTitle(juris, primary.juris)}`)
  return (
    <>
      <section className="page-head person-head">
        {person.photo && (
          <figure className="photo">
            <img src={person.photo.url} alt={person.name} width={112} height={137} />
            <PhotoCredit photo={person.photo} />
          </figure>
        )}
        <div>
          <nav className="crumbs page-crumbs"><Link href="/e">Officials</Link></nav>
          <h2>{person.name} <PartyTag party={person.party} /></h2>
          <ul className="roles">
            {roles.map((r) => (
              <li key={`${r.office}:${r.juris}:${r.since ?? ''}`} className={`role-${roleStatus(r)}`}>
                <strong>{roleLabel(r)}</strong>
                {' · '}<Link href={juris[r.juris].path}>{jurisTitle(juris, r.juris)}</Link>
                {' '}<TermNote slug={slug} role={r} />
                {r.note && <div className="role-note">{sentence(r.note)}</div>}
                {r.basis === 'secondary' && (
                  <div className="role-note">From election results and news; not confirmed on an official page yet.</div>
                )}
                <div><SourceLinks ids={r.src} sources={sources} /></div>
              </li>
            ))}
          </ul>
        </div>
        <DistrictSketch jkey={primary.juris} href="#map" />
        <div className="counters">
          <div className="counters-head">
            <strong>
              {status === 'current'
                ? `What ${person.name}’s constituents have spent on cars`
                : `What cars cost ${jurisTitle(juris, primary.juris)}`}
              {started && range.effectiveSince === started && !range.until
                ? ` since ${lastName(person)} took office in ${started.slice(0, 4)}`
                : ''}
            </strong>
            <CounterRange range={range} presets={presets} />
          </div>
          {!started && (
            <div className="muted">
              {status === 'upcoming' && primary.since
                ? `${person.name} takes office ${fmtDate(primary.since)}; showing this year so far.`
                : status === 'past' && primary.until
                  ? `${person.name} was in office until ${fmtDate(primary.until)}; showing this year so far.`
                  : `${person.name}'s start date isn't recorded yet; showing this year so far.`}
            </div>
          )}
          <CounterGrid stats={{ households: j.hh, vehicles: j.veh, carFree: j.cf, year: jf.year, approx }} range={range} />
        </div>
      </section>
      <TransitSection jkey={primary.juris} jf={jf} />
      {kind === 'ld' || kind === 'cd'
        ? (
          <DistrictBank kind={kind} jf={jf} el={el} district={primary.juris} person={slug}>
            <div id="map"><FocusMap jkey={primary.juris} jf={jf} /></div>
          </DistrictBank>
        )
        : <section id="map"><FocusMap jkey={primary.juris} jf={jf} /></section>}
      <p className="muted coverage">
        Officials data as of {fmtDate(el.asOf)}. <Link href="/sources">Sources and methods</Link>.
        {' '}<a href={`https://electeds.hccs.dev/people/${slug}`} target="_blank" rel="noreferrer">This record on electeds.hccs.dev</a>.
      </p>
    </>
  )
}
