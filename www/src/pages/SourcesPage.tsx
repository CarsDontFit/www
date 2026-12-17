import { Link } from '../lib/route'
import { Loading, fmtDate, useDocTitle, useSources, type SourceEntry } from './shared'

const AUTOMATED: Record<SourceEntry['automated'], string> = {
  ok: 'automated fetch OK',
  refused: 'refuses automated fetches; checked by hand',
  'link-only': 'linked, not fetched automatically',
  manual: 'compiled by hand from the linked pages',
}

/** `/sources`: every source, its terms, and how it's used. */
export default function SourcesPage() {
  const src = useSources()
  useDocTitle('Sources and methods')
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
        <h2>County officials, by county</h2>
        <p className="muted small">
          Each county's roster cites the pages below. <span className="auto auto-refused">Marked</span> links are on
          sites that refused automated fetches on Dec 16 and again Dec 17, 2026; rosters for those counties come from
          election results and news coverage and should be checked against the county's own page.
        </p>
        <table className="county-sources">
          <thead><tr><th>County</th><th>As of</th><th>Sources</th></tr></thead>
          <tbody>
            {src.counties.map((c) => (
              <tr key={c.fips}>
                <td><Link href={`/nj/${c.name.toLowerCase().replace(/\s+/g, '-')}`}>{c.name}</Link></td>
                <td className="nowrap">{c.asOf ? fmtDate(c.asOf) : ''}</td>
                <td>
                  {c.sources.map((s, i) => (
                    <span key={s.url}>
                      {i > 0 && ', '}
                      <a href={s.url} target="_blank" rel="noreferrer" className={s.refused ? 'auto-refused' : undefined}>{s.host.replace(/^www\./, '')}</a>
                    </span>
                  ))}
                </td>
              </tr>
            ))}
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
            <strong>Shorelines</strong>: Census boundaries extend into rivers and bays; NJ maps erase water bodies of
            1 km² or more.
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
