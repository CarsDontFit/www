import { useEffect } from 'react'
import { useJuris } from '../lib/electeds'
import { Link } from '../lib/route'
import { fmtDate } from '../lib/terms'
import { LinkGroups, Loading, useDocTitle, useSources, type SourceEntry } from './shared'

const AUTOMATED: Record<SourceEntry['automated'], string> = {
  ok: 'automated fetch OK',
  refused: 'refuses automated fetches; checked by hand',
  'link-only': 'linked, not fetched automatically',
  manual: 'compiled by hand from the linked pages',
}

/** `/sources`: every source, its terms, and how it's used. */
export default function SourcesPage() {
  const src = useSources()
  const jf = useJuris()
  useDocTitle('Sources and methods')
  // In-page links (e.g. `/sources#photos`) arrive before the sources have loaded.
  useEffect(() => {
    if (src && location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()
  }, [src])
  if (!src) return <Loading />
  return (
    <>
      <section className="page-head">
        <h2>Sources and methods</h2>
        <div className="page-sub">
          Every figure and official on this site traces to a public page linked below. Some official sites refuse
          automated access; those pages are marked, and were (or need to be) checked by hand.
        </div>
      </section>
      {src.categories.map((c) => (
        <section key={c.id} className="sources">
          <h2>{c.label}</h2>
          <dl>
            {Object.entries(src.sources).filter(([, s]) => s.category === c.id).map(([id, s]) => (
              <div key={id} className="source">
                <dt>
                  {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.label}</a> : s.label}
                  {s.publisher && <span className="muted"> · {s.publisher}</span>}
                </dt>
                <dd>
                  {s.used_for && <div>{s.used_for}</div>}
                  <div className="muted small">
                    {[
                      s.terms && (s.terms_url ? <a key="t" href={s.terms_url} target="_blank" rel="noreferrer">{s.terms}</a> : <span key="t">{s.terms}</span>),
                      s.as_of && <span key="a">as of {s.as_of}</span>,
                      <span key="m" className={`auto auto-${s.automated}`}>{AUTOMATED[s.automated]}</span>,
                      s.data && <a key="d" href={s.data} target="_blank" rel="noreferrer">data</a>,
                    ].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}
                  </div>
                  {s.note && <div className="muted small">{s.note}</div>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <section className="sources">
        <h2>Officials, by place</h2>
        <p className="muted small">
          Each place's officials come from the pages below; "record" is the data file itself, with notes on gaps and
          conflicts between sources. <span className="auto auto-refused">Marked</span> links are on sites that refuse
          automated fetches and should be checked by hand.
        </p>
        <table className="county-sources">
          <thead><tr><th>Place</th><th>As of</th><th>Sources</th></tr></thead>
          <tbody>
            {Object.entries(src.places).map(([key, p]) => {
              const path = jf?.juris[key]?.path
              return (
                <tr key={key}>
                  <td>
                    {path ? <Link href={path}>{p.name}</Link> : p.name}
                    {' '}<a href={p.file} target="_blank" rel="noreferrer" className="muted small">record</a>
                  </td>
                  <td className="nowrap">{fmtDate(p.asOf)}</td>
                  <td><LinkGroups links={p.sources} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      <section className="sources">
        <h2>Methods</h2>
        <ul>
          <li>
            <strong>Counters</strong>: a region's household vehicles (ACS 5-year) × a per-vehicle annual rate × the
            years in the chosen range. The vehicle count is held at the latest estimate across the range; rates are
            NJ statewide figures divided by ~6.6M registered NJ vehicles.
          </li>
          <li>
            <strong>Wards and districts</strong>: ACS doesn't publish them, so each gets the sum of its tracts'
            estimates, weighted by the share of each tract's 2020 housing units inside it (2020 blocks, assigned by
            internal point). Congressional and legislative district totals sum to the state total.
          </li>
          <li>
            <strong>Who represents a place</strong>: a municipality or ward lists the districts holding at least 1% of
            its 2020 housing units.
          </li>
          <li>
            <strong>Transit near homes</strong>: each 2020 Census block's housing units are measured from its internal
            point, in a straight line, to the nearest rail station (½ mile, about a 10-minute walk) and to bus stops
            (¼ mile). Walks are longer than that where a river, highway or rail yard is in the way. A stop is
            "frequent" if 4 or more buses an hour leave it between 9am and 4pm on a weekday, all routes together, in
            one direction. These are schedules, not what actually ran.
          </li>
          <li>
            <strong>Shorelines</strong>: Census boundaries extend into rivers and bays; NJ maps erase water bodies of
            1 km² or more.
          </li>
          <li id="photos">
            <strong>Photos</strong>: openly licensed ones come from the electeds project, and each is credited on the
            photo. Where there is none, the photo is the official's portrait from their own government's website (the
            Legislature, the county or the town), cut down to a small thumbnail, credited and linked to the page it
            comes from. Those are used under fair use, to identify public officials. To have one taken down, email{' '}
            <a href="mailto:electeds@runsascoded.com">electeds@runsascoded.com</a>.
          </li>
          <li>
            <strong>Fetching</strong>: one request per page with an honest client; refusals are recorded here, not
            worked around.
          </li>
        </ul>
      </section>
    </>
  )
}
