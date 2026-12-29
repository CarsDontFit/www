import { useState } from 'react'
import {
  FloatingPortal, flip, offset, safePolygon, shift, useClick, useDismiss, useFloating, useHover, useInteractions, useRole,
} from '@floating-ui/react'
import {
  CounterGrid, CounterRange, jan1, matchPreset, standardPresets, useCounterRange, type RangePreset,
} from '../components/CounterGrid'
import {
  jurisTitle, kindOf, roleLabel, roleStatus, sortRoles, useElecteds, useJuris,
  type ElectedsFile, type JurisFile, type Person,
} from '../lib/electeds'
import { Link } from '../lib/route'
import { electedOn, fmtDate, fmtMonth } from '../lib/terms'
import { lastName } from '../components/Avatar'
import DistrictBank from '../components/DistrictBank'
import DistrictSketch from '../components/DistrictSketch'
import CrashSection from '../components/CrashSection'
import TransitSection from '../components/TransitSection'
import CrashMap from '../components/CrashMap'
import LayoutPicker from '../components/LayoutPicker'
import { usePageLayout } from '../lib/layout'
import { useCrashShare } from '../lib/crashes'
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
            {photo.basis
              ? <>, official portrait, cropped; used under fair use (<Link href="/sources#photos">removal</Link>)</>
              : <>
                {' '}({photo.licenseUrl
                  ? <a href={photo.licenseUrl} target="_blank" rel="noreferrer">{photo.license}</a>
                  : photo.license}), cropped
              </>}
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

/** "2016–2024", or "Jan–Sep 2026" within one year. */
function yearSpan(since: string, until: string): string {
  const [y0, y1] = [since.slice(0, 4), until.slice(0, 4)]
  if (y0 !== y1) return `${y0}–${y1}`
  const mon = (ymd: string) => fmtMonth(ymd).split(' ')[0]
  return `${mon(since)}–${mon(until)} ${y0}`
}

/**
 * The ranges an official's page offers, the default first: their time in
 * office (or, before they start, since they were elected), then the
 * standard ones. `phrase`s refer to them by pronoun where one is recorded,
 * else by last name.
 */
function officialPresets(person: Person, since: string | undefined, until: string | undefined, today: string): RangePreset[] {
  const who = person.pronoun ?? lastName(person)
  const was = person.pronoun === 'they' ? 'were' : 'was'
  const own: RangePreset[] = []
  if (since && since <= today && until && until <= today) {
    own.push(
      {
        key: 'tenure', label: `While in office (${fmtMonth(since)} – ${fmtMonth(until)})`, since, until,
        phrase: ` while ${who} ${was} in office (${yearSpan(since, until)})`,
      },
      { key: 'after', label: `Since leaving office (${fmtDate(until)})`, since: until, phrase: ` since ${who} left office` },
    )
  } else if (since && since <= today) {
    own.push({
      key: 'term', label: `Since taking office (${fmtDate(since)})`, since,
      phrase: ` since ${who} took office in ${since.slice(0, 4)}`,
    })
  } else if (since) {
    const elected = electedOn(since)
    if (elected && elected <= today) {
      own.push({ key: 'elected', label: `Since elected (${fmtDate(elected)})`, since: elected, phrase: ` since ${who} ${was} elected` })
    }
  }
  return [...own, ...standardPresets().filter((p) => !own.some((o) => o.since === p.since && o.until === p.until))]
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
  const presets = officialPresets(person, primary.since, primary.until, today)
  const own = presets[0].key === 'ytd' ? undefined : presets[0]
  const range = useCounterRange(own ? { since: own.since, until: own.until } : jan1())
  const crashes = useCrashShare(primary.juris)
  const shown = matchPreset(range, presets)
  const approx = j.tracts ? `apportioned from ${j.tracts} tracts by 2020 housing units` : undefined
  const status = roleStatus(primary)
  // A district on an earlier map has no outline here: its role maps to the state, and so do the figures.
  const statewide = primary.area !== undefined
  useDocTitle(`${person.name}: ${roleLabel(primary)} · ${primary.area ?? jurisTitle(juris, primary.juris)}`)
  const [layout, setLayout] = usePageLayout()
  const district = kind === 'ld' || kind === 'cd'
  const map = <FocusMap jkey={primary.juris} jf={jf} />
  return (
    <>
      <LayoutPicker layout={layout} onChange={setLayout} />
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
                {' · '}{r.area ?? <Link href={juris[r.juris].path}>{jurisTitle(juris, r.juris)}</Link>}
                {' '}<TermNote slug={slug} role={r} />
                {r.earlier && <div className="role-note">Before today’s district map: {r.earlier}.</div>}
                {r.note && <div className="role-note">{sentence(r.note)}</div>}
                {r.basis === 'secondary' && (
                  <div className="role-note">From election results and news; not confirmed on an official page yet.</div>
                )}
                <div><SourceLinks ids={r.src} sources={sources} /></div>
              </li>
            ))}
          </ul>
          {(person.wikipedia || person.ballotpedia) && (
            <div className="person-links">
              {person.wikipedia && <a href={person.wikipedia} target="_blank" rel="noreferrer">Wikipedia</a>}
              {person.wikipedia && person.ballotpedia && ' · '}
              {person.ballotpedia && <a href={person.ballotpedia} target="_blank" rel="noreferrer">Ballotpedia</a>}
            </div>
          )}
        </div>
        <DistrictSketch jkey={primary.juris} href="#map" />
        <div className="counters">
          <div className="counters-head">
            <strong>
              What {statewide
                ? `${jurisTitle(juris, primary.juris)} residents`
                : `${person.name}’s ${status === 'upcoming' ? 'future ' : ''}constituents`}
              {range.effectiveUntil && range.effectiveUntil <= today ? ' spent' : ' have spent'} on cars
              {shown?.phrase ?? (range.effectiveUntil
                ? ` from ${fmtDate(range.effectiveSince)} to ${fmtDate(range.effectiveUntil)}`
                : ` since ${fmtDate(range.effectiveSince)}`)}
            </strong>
            <CounterRange range={range} presets={presets} />
          </div>
          {status === 'upcoming' && primary.since && (
            <div className="muted">{person.name} takes office {fmtDate(primary.since)}.</div>
          )}
          {statewide && (
            <div className="muted">Districts on earlier maps aren’t outlined here, so these figures are all of {jurisTitle(juris, primary.juris)}’s.</div>
          )}
          {status === 'current' && !primary.since && (
            <div className="muted">{person.name}’s start date isn’t recorded yet.</div>
          )}
          <CounterGrid stats={{ households: j.hh, vehicles: j.veh, carFree: j.cf, year: jf.year, approx, crashes }} range={range} />
        </div>
      </section>
      {layout === 'stack' && (
        <>
          <TransitSection jkey={primary.juris} jf={jf} />
          <CrashSection jkey={primary.juris} jf={jf} />
          {district
            ? (
              <DistrictBank kind={kind} jf={jf} el={el} district={primary.juris} person={slug}>
                <div id="map">{map}</div>
              </DistrictBank>
            )
            : <section id="map">{map}</section>}
        </>
      )}
      {layout === 'stats' && (
        <>
          <CrashSection jkey={primary.juris} jf={jf} mapShown />
          <section id="map">{map}</section>
          <TransitSection jkey={primary.juris} jf={jf} />
          <section><CrashMap jkey={primary.juris} /></section>
          {district && <DistrictBank kind={kind} jf={jf} el={el} district={primary.juris} person={slug} />}
        </>
      )}
      {layout === 'cols' && (
        <>
          <section className="two-maps" id="map">
            <div>
              <div className="two-maps-head"><strong>Households without a car</strong></div>
              {map}
            </div>
            <CrashMap jkey={primary.juris} />
          </section>
          <CrashSection jkey={primary.juris} jf={jf} mapShown />
          <TransitSection jkey={primary.juris} jf={jf} />
          {district && <DistrictBank kind={kind} jf={jf} el={el} district={primary.juris} person={slug} />}
        </>
      )}
      <p className="muted coverage">
        Officials data as of {fmtDate(el.asOf)}. <Link href="/sources">Sources and methods</Link>.
        {' '}<a href={`https://electeds.hccs.dev/people/${slug}`} target="_blank" rel="noreferrer">This record on electeds.hccs.dev</a>.
      </p>
    </>
  )
}
