import { useCallback, useEffect, useMemo } from 'react'
import MapExplorer, { type MapFocus, type RegionCtx } from '../components/MapExplorer'
import type { MapLevel } from '../lib/params'
import { usePolygons, type PolygonFeature } from '../lib/usePolygons'
import { useJson } from '../lib/useJson'
import {
  idOf, jurisCrumb, jurisTitle, kindOf, polygonsUrl, roleLabel, roleStatus,
  type Juris, type JurisFile, type Role, type Seat,
} from '../lib/electeds'
import { Link, withMapSettings } from '../lib/route'
import { fmtDate, nextElection, tenure } from '../lib/terms'
import { openFromMap } from '../lib/useFocusToZoom'

export const SITE_NAME: string = import.meta.env.VITE_SITE_NAME ?? 'Cars Don’t Fit'

/** `document.title` for in-app navigation (the Worker sets it on first load). */
export function useDocTitle(title: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · ${SITE_NAME}` : SITE_NAME
  }, [title])
}

/** `sources.json` (`cdf sources`). */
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

export interface SourceLink {
  url: string
  host: string
  /** The host refuses automated fetches (see `/sources`): checked by hand. */
  refused?: boolean
}

export interface SourcesFile {
  categories: { id: string; label: string }[]
  sources: Record<string, SourceEntry>
  refusedHosts: string[]
  /** Officials' sources by place (jurisdiction key). */
  places: Record<string, { name: string; asOf: string; file: string; sources: SourceLink[] }>
}

export function useSources() {
  return useJson<SourcesFile>('/data/sources.json')
}

/** Links grouped by site: "hobokennj.gov (1) (2), en.wikipedia.org". */
export function LinkGroups({ links }: { links: SourceLink[] }) {
  const groups = new Map<string, SourceLink[]>()
  for (const l of links) {
    const label = l.host.replace(/^(www|results\.enr)\./, '')
    groups.set(label, [...groups.get(label) ?? [], l])
  }
  const a = (l: SourceLink, text: string) => (
    <a href={l.url} target="_blank" rel="noreferrer" className={l.refused ? 'auto-refused' : undefined}>{text}</a>
  )
  return (
    <>
      {[...groups].map(([label, ls], i) => (
        <span key={label}>
          {i > 0 && ', '}
          {ls.length === 1
            ? a(ls[0], label)
            : <>{label}{ls.map((l, j) => <span key={l.url}> {a(l, `(${j + 1})`)}</span>)}</>}
        </span>
      ))}
    </>
  )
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
    if (hit) openFromMap(withMapSettings(j[hit].path, { drill: true }))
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

/** When someone took office, how long that's been, and what's next for the seat. */
export function TermNote({ slug, role }: { slug: string; role: Role }) {
  const { since, until, observed } = role
  const status = roleStatus(role)
  const next = nextElection(slug, role)
  if (status === 'upcoming' && since) return <span className="term upcoming">takes office {fmtDate(since)}</span>
  const parts = [
    since ? `since ${fmtDate(since)}${status === 'current' ? ` (${tenure(since)})` : ''}`
      : observed && status === 'current' && `in office as of ${fmtDate(observed)}`,
    until && (status === 'past' ? `until ${fmtDate(until)}` : `leaves ${fmtDate(until)}`),
    next && `next election ${fmtDate(next)}`,
  ].filter(Boolean)
  return parts.length ? <span className="term">{parts.join(' · ')}</span> : null
}

/** A list of seats: person link, role, party, term. */
export function SeatList({ seats, showJuris, juris }: { seats: Seat[]; showJuris?: boolean; juris?: Record<string, Juris> }) {
  if (!seats.length) return null
  return (
    <ul className="seats">
      {seats.map(({ slug, person, role }) => (
        <li key={`${slug}:${role.office}:${role.juris}:${role.since ?? ''}`}>
          <Link href={`/e/${slug}`} className="seat-name">{person.name}</Link>
          <PartyTag party={person.party} />
          <span className="seat-role">{roleLabel(role)}</span>
          {showJuris && (role.area
            ? <span className="seat-juris">{role.area}</span>
            : juris?.[role.juris] && <Link href={juris[role.juris].path} className="seat-juris">{jurisTitle(juris, role.juris)}</Link>)}
          <TermNote slug={slug} role={role} />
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
