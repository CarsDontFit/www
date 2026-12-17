import { CounterGrid, CounterRange, jan1, standardPresets, useCounterRange, type RangePreset } from '../components/CounterGrid'
import {
  jurisTitle, officeRank, roleLabel, roleStatus, useElecteds, useJuris,
  type ElectedsFile, type JurisFile, type Person, type Role,
} from '../lib/electeds'
import { Link } from '../lib/route'
import { FocusMap, Loading, NotFound, PartyTag, TermNote, fmtDate, useSources, type SourcesFile } from './shared'

const STATUS_ORDER = { current: 0, upcoming: 1, past: 2 } as const

function sortRoles(roles: Role[]): Role[] {
  return [...roles].sort((a, b) =>
    STATUS_ORDER[roleStatus(a)] - STATUS_ORDER[roleStatus(b)] || officeRank(a.office) - officeRank(b.office))
}

/** `/e/<slug>`: one elected official. */
export default function ElectedPage({ slug }: { slug: string }) {
  const el = useElecteds()
  const jf = useJuris()
  if (!el || !jf) return <Loading />
  const person = el.people[slug]
  if (!person) return <NotFound what="official" />
  return <ElectedView key={slug} person={person} el={el} jf={jf} />
}

function SourceLinks({ ids, sources }: { ids: string[]; sources: SourcesFile | null }) {
  if (!sources) return null
  const links: { label: string; url: string; refused?: boolean }[] = []
  for (const id of ids) {
    if (id.startsWith('county:')) {
      const c = sources.counties.find((c) => c.fips === id.slice(7))
      c?.sources.forEach((s) => links.push({ label: s.host.replace(/^(www|results\.enr)\./, ''), url: s.url, refused: s.refused }))
    } else {
      const s = sources.sources[id]
      if (s?.url) links.push({ label: s.label, url: s.url })
    }
  }
  if (!links.length) return null
  // Group by site: "clarityelections.com (1) (2), newjerseyglobe.com (1) (2)".
  const groups = new Map<string, typeof links>()
  for (const l of links) {
    if (!groups.has(l.label)) groups.set(l.label, [])
    groups.get(l.label)!.push(l)
  }
  // Refusing sites are marked (see /sources): their pages were checked by hand.
  const cls = (l: (typeof links)[number]) => l.refused ? 'auto-refused' : undefined
  return (
    <span className="src-links">
      Sources:{' '}
      {[...groups].map(([label, ls], i) => (
        <span key={label}>
          {i > 0 && ', '}
          {ls.length === 1
            ? <a href={ls[0].url} target="_blank" rel="noreferrer" className={cls(ls[0])}>{label}</a>
            : <>{label}{ls.map((l, j) => <span key={l.url}> <a href={l.url} target="_blank" rel="noreferrer" className={cls(l)}>({j + 1})</a></span>)}</>}
        </span>
      ))}
    </span>
  )
}

function ElectedView({ person, jf, el }: { person: Person; jf: JurisFile; el: ElectedsFile }) {
  const sources = useSources()
  const juris = jf.juris
  const roles = sortRoles(person.roles)
  const primary = roles[0]
  const j = juris[primary.juris]
  const today = new Date().toISOString().slice(0, 10)
  const started = primary.since && primary.since <= today ? primary.since : undefined
  const range = useCounterRange(started ?? jan1())
  const presets: RangePreset[] = [
    ...(started ? [{ key: 'term', label: `Since taking office (${fmtDate(started)})`, since: started }] : []),
    ...standardPresets().filter((p) => p.since !== started),
  ]
  const approx = j.tracts ? `apportioned from ${j.tracts} tracts by 2020 housing units` : undefined
  const status = roleStatus(primary)
  return (
    <>
      <section className="page-head person-head">
        {person.photo && (
          <figure className="photo">
            <img src={person.photo.url} alt={person.name} width={112} height={137} />
            <figcaption>{person.photo.credit}</figcaption>
          </figure>
        )}
        <div>
          <nav className="crumbs page-crumbs"><Link href="/e">Officials</Link></nav>
          <h2>{person.name} <PartyTag party={person.party} /></h2>
          <ul className="roles">
            {roles.map((r) => (
              <li key={`${r.office}:${r.juris}`} className={`role-${roleStatus(r)}`}>
                <strong>{roleLabel(r)}</strong>
                {' · '}<Link href={juris[r.juris].path}>{jurisTitle(juris, r.juris)}</Link>
                {' '}<TermNote since={r.since} until={r.until} />
                <div><SourceLinks ids={r.src} sources={sources} /></div>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section>
        <FocusMap jkey={primary.juris} jf={jf} />
      </section>
      <section>
        <div className="counters">
          <div className="counters-head">
            <strong>
              What cars cost {jurisTitle(juris, primary.juris)}
              {range.effectiveSince === started ? ` since ${person.name} took office` : ''}
            </strong>
            <CounterRange range={range} presets={presets} />
          </div>
          {!started && (
            <div className="muted">
              {status === 'upcoming' && primary.since
                ? `${person.name} takes office ${fmtDate(primary.since)}; showing this year so far.`
                : `${person.name}'s start date isn't recorded yet; showing this year so far.`}
            </div>
          )}
          <CounterGrid stats={{ households: j.hh, vehicles: j.veh, carFree: j.cf, year: jf.year, approx }} years={range.years} />
        </div>
      </section>
      <p className="muted coverage">Officials data as of {fmtDate(el.asOf)}. <Link href="/sources">Sources and methods</Link>.</p>
    </>
  )
}
