import { useCallback, useEffect, useMemo } from 'react'
import MapExplorer, { type MapFocus, type RegionCtx } from '../components/MapExplorer'
import type { MapLevel } from '../lib/params'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { useJson } from '../lib/useJson'
import {
  idOf, jurisCrumb, jurisTitle, kindOf, polygonsUrl, roleLabel, roleStatus,
  type Juris, type JurisFile, type Seat,
} from '../lib/electeds'
import { Link, navigate } from '../lib/route'

export const SITE_NAME: string = import.meta.env.VITE_SITE_NAME ?? 'Cars Don’t Fit'

/** `document.title` for in-app navigation (the Worker sets it on first load). */
export function useDocTitle(title: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · ${SITE_NAME}` : SITE_NAME
  }, [title])
}

/** `sources.json` (`hhvs sources`). */
export interface SourceEntry {
  category: string
  label: string
  publisher?: string
  url?: string
  data?: string
  terms?: string
  terms_url?: string
  as_of?: string
  used_for?: string
  automated: 'ok' | 'refused' | 'link-only' | 'manual'
  note?: string
}

export interface SourcesFile {
  categories: { id: string; label: string }[]
  sources: Record<string, SourceEntry>
  refusedHosts: string[]
  counties: { fips: string; name: string; asOf?: string; sources: { url: string; host: string; refused: boolean }[] }[]
}

export function useSources() {
  return useJson<SourcesFile>('/data/sources.json')
}

/** The polygon for a jurisdiction key, for `MapExplorer`'s `focus`. */
export function useFocus(key: string): MapFocus {
  const { features } = usePolygons(polygonsUrl(kindOf(key)))
  const id = idOf(key)
  const feature = useMemo(() => features?.find((f) => f.id === id), [features, id])
  return { feature, pending: !features, kind: kindOf(key) }
}

/** Map clicks on a page: open the clicked region one level below the
 *  current page (state → county; county / district → muni; muni → ward). */
export function useDrillClick(jf: JurisFile | null, pageKey: string) {
  return useCallback((f: PolygonFeature, level: MapLevel, ctx: RegionCtx | null) => {
    if (!jf) return
    const j = jf.juris
    const county = ctx?.county ? `county:${ctx.county.id}` : level === 'county' ? `county:${f.id}` : undefined
    const muni = ctx?.muni ? `muni:${ctx.muni.id}` : level === 'cousub' ? `muni:${f.id}` : undefined
    const ward = ctx?.ward ? `ward:${ctx.ward.id}` : undefined
    const kind = kindOf(pageKey)
    const order = kind === 'state' ? [county, muni]
      : kind === 'muni' || kind === 'ward' ? [ward, muni, county]
      : [muni, county]
    const hit = order.find((k): k is string => !!k && !!j[k] && k !== pageKey)
    if (hit) navigate(j[hit].path)
  }, [jf, pageKey])
}

export function FocusMap({ jkey, jf }: { jkey: string; jf: JurisFile | null }) {
  const focus = useFocus(jkey)
  const onRegionClick = useDrillClick(jf, jkey)
  return <MapExplorer focus={focus} onRegionClick={onRegionClick} />
}

export function Crumbs({ chain, juris }: { chain: string[]; juris: Record<string, Juris> }) {
  return (
    <nav className="crumbs page-crumbs">
      {chain.map((k, i) => (
        <span key={k}>
          {i > 0 && <span className="sep">›</span>}
          {i < chain.length - 1
            ? <Link href={juris[k].path}>{juris[k].name}</Link>
            : <strong>{jurisCrumb(juris, k)}</strong>}
        </span>
      ))}
    </nav>
  )
}

export function PartyTag({ party }: { party?: string }) {
  if (!party) return null
  return <span className={`party party-${party.toLowerCase()}`}>{party}</span>
}

export function fmtDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function TermNote({ since, until }: { since?: string; until?: string }) {
  const status = roleStatus({ office: '', juris: '', src: [], since, until })
  if (status === 'upcoming' && since) return <span className="term upcoming">takes office {fmtDate(since)}</span>
  const parts = [
    since && `since ${fmtDate(since)}`,
    until && (status === 'past' ? `left ${fmtDate(until)}` : `term ends ${fmtDate(until)}`),
  ].filter(Boolean)
  return parts.length ? <span className="term">{parts.join(' · ')}</span> : null
}

/** A list of seats: person link, role, party, term. */
export function SeatList({ seats, showJuris, juris }: { seats: Seat[]; showJuris?: boolean; juris?: Record<string, Juris> }) {
  if (!seats.length) return null
  return (
    <ul className="seats">
      {seats.map(({ slug, person, role }) => (
        <li key={`${slug}:${role.office}:${role.juris}`}>
          <Link href={`/e/${slug}`} className="seat-name">{person.name}</Link>
          <PartyTag party={person.party} />
          <span className="seat-role">{roleLabel(role)}</span>
          {showJuris && juris?.[role.juris] && (
            <Link href={juris[role.juris].path} className="seat-juris">{jurisTitle(juris, role.juris)}</Link>
          )}
          <TermNote since={role.since} until={role.until} />
        </li>
      ))}
    </ul>
  )
}

export function Loading() {
  return <div className="loading">Loading…</div>
}

export function NotFound({ what }: { what: string }) {
  return (
    <section className="not-found">
      <h2>Not found</h2>
      <p>No {what} at <code>{location.pathname}</code>. <Link href="/">Back to the map</Link>.</p>
    </section>
  )
}
