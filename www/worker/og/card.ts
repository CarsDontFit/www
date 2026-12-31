/**
 * OG cards for region (`/og/<kind>/<id>.png`) and official (`/og/e/<slug>.png`)
 * pages: the jurisdiction highlighted among its neighbors (left), its name,
 * what cars cost it per year, its vehicle / car-free stats and crash deaths and
 * serious injuries (right); a region's card also has a row of its officials' faces.
 */
import { feature } from 'topojson-client'
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'
import { COUNTERS } from '../../src/lib/counters'
import type { CrashesFile, CrashStats } from '../../src/lib/crashes'
import {
    idOf, isMember, jurisTitle, kindOf, KIND_LABEL, lastName, placeSeats, polygonsUrl, roleLabel, roleStatus, sortRoles,
    type ElectedsFile, type JurisFile, type JurisKind, type Person, type Role,
} from '../../src/lib/juris'
import { ACCENT, BG, EDGE, H, MUTED, PANEL, W, clip, r1, rect, text, textWidth, wrap } from './svg'

export interface Source {
    /** A static asset of this deployment (`/data/…`, `/_fonts/…`). */
    asset(path: string): Promise<Response>
}

const STATE = '34'

const json = new Map<string, Promise<unknown>>()

/** Parsed JSON asset, cached per isolate (i.e. per deployment). */
export function loadJson<T>(src: Source, path: string): Promise<T> {
    let p = json.get(path)
    if (!p) {
        p = src.asset(path).then(async res => {
            if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
            return res.json()
        })
        p.catch(() => json.delete(path))
        json.set(path, p)
    }
    return p as Promise<T>
}

export const loadJuris = (src: Source) => loadJson<JurisFile>(src, `/data/juris_${STATE}.json`)
export const loadElecteds = (src: Source) => loadJson<ElectedsFile>(src, `/data/electeds_${STATE}.json`)
export const loadCrashes = (src: Source) => loadJson<CrashesFile>(src, `/data/crashes_${STATE}.json`)

type Feat = Feature<Geometry, Record<string, unknown>> & { id: string }

interface Topology {
    type: 'Topology'
    objects: Record<string, unknown>
}

const decoded = new Map<string, Promise<Feat[]>>()

/** Features of one object (default: the first) of a TopoJSON asset, ids as strings. */
function loadFeatures(src: Source, path: string, object?: string): Promise<Feat[]> {
    const k = `${path}#${object ?? ''}`
    let p = decoded.get(k)
    if (!p) {
        p = loadJson<Topology>(src, path).then(topo => {
            const name = object ?? Object.keys(topo.objects)[0]
            const fc = feature(topo as never, topo.objects[name] as never) as unknown as FeatureCollection<Geometry, Record<string, unknown>>
            return fc.features.map(f => ({ ...f, id: String(f.id ?? f.properties?.GEOID ?? '') }))
        })
        decoded.set(k, p)
    }
    return p
}

const outlines = (src: Source, layer: 'county' | 'state') => loadFeatures(src, `/data/outlines_${STATE}.json`, layer)
const polygons = (src: Source, kind: JurisKind) => loadFeatures(src, polygonsUrl(kind, STATE))

interface Scene {
    /** Drawn faintly, for context. */
    context: Feat[]
    /** The jurisdiction itself. */
    focus: Feat
    /** What the frame fits. */
    frame: Feat[]
    /** Outlined over the context (e.g. the county around a muni). */
    outline?: Feat
}

async function scene(src: Source, key: string): Promise<Scene | null> {
    const kind = kindOf(key)
    const id = idOf(key)
    const find = (fs: Feat[], fid: string) => fs.find(f => f.id === fid)
    if (kind === 'state' || kind === 'county') {
        const [counties, state] = await Promise.all([outlines(src, 'county'), outlines(src, 'state')])
        const focus = kind === 'state' ? state[0] : find(counties, id)
        return focus ? { context: counties, focus, frame: state } : null
    }
    if (kind === 'muni' || kind === 'cocom') {
        const county = id.slice(0, 5)
        const [fs, counties] = await Promise.all([polygons(src, kind), outlines(src, 'county')])
        const focus = find(fs, id)
        const c = find(counties, county)
        if (!focus) return null
        return { context: fs.filter(f => f.id.startsWith(county)), focus, frame: c ? [c] : [focus], outline: c }
    }
    if (kind === 'ward') {
        const muni = id.slice(0, id.indexOf('-'))
        const [wards, munis] = await Promise.all([polygons(src, 'ward'), polygons(src, 'muni')])
        const focus = find(wards, id)
        const m = find(munis, muni)
        if (!focus) return null
        return { context: wards.filter(f => f.id.startsWith(`${muni}-`)), focus, frame: m ? [m] : [focus], outline: m }
    }
    const [fs, state] = await Promise.all([polygons(src, kind), outlines(src, 'state')])
    const focus = find(fs, id)
    return focus ? { context: fs, focus, frame: state, outline: state[0] } : null
}

function rings(g: Geometry): Position[][] {
    if (g.type === 'Polygon') return g.coordinates
    if (g.type === 'MultiPolygon') return g.coordinates.flat()
    return []
}

/** Equirectangular projection (scaled by cos(lat)) fitting `frame` into the box. */
function projector(frame: Feat[], box: { x: number; y: number; w: number; h: number }) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const f of frame) {
        for (const ring of rings(f.geometry)) {
            for (const [lon, lat] of ring) {
                if (lon < x0) x0 = lon
                if (lon > x1) x1 = lon
                if (lat < y0) y0 = lat
                if (lat > y1) y1 = lat
            }
        }
    }
    const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180)
    const s = Math.min(box.w / ((x1 - x0) * k || 1), box.h / ((y1 - y0) || 1))
    const ox = box.x + (box.w - (x1 - x0) * k * s) / 2
    const oy = box.y + (box.h - (y1 - y0) * s) / 2
    return ([lon, lat]: Position): [number, number] => [ox + (lon - x0) * k * s, oy + (y1 - lat) * s]
}

function pathD(f: Feat, proj: (p: Position) => [number, number]): string {
    const out: string[] = []
    for (const ring of rings(f.geometry)) {
        let prev = ''
        const pts: string[] = []
        for (const p of ring) {
            const [x, y] = proj(p)
            const s = `${r1(x)} ${r1(y)}`
            if (s !== prev) pts.push(s)
            prev = s
        }
        if (pts.length > 2) out.push(`M${pts.join('L')}Z`)
    }
    return out.join('')
}

const MAP = { x: 40, y: 40, w: 520, h: 550 }

function mapSvg(sc: Scene): string {
    const proj = projector(sc.frame, { x: MAP.x + 20, y: MAP.y + 20, w: MAP.w - 40, h: MAP.h - 40 })
    const ctx = sc.context.filter(f => f.id !== sc.focus.id).map(f => pathD(f, proj)).join('')
    return [
        rect(MAP.x, MAP.y, MAP.w, MAP.h, PANEL, 14),
        `<path d="${ctx}" fill="#232741" stroke="${EDGE}" stroke-width="1" stroke-linejoin="round"/>`,
        sc.outline ? `<path d="${pathD(sc.outline, proj)}" fill="none" stroke="#5a5f80" stroke-width="1.5" stroke-linejoin="round"/>` : '',
        `<path d="${pathD(sc.focus, proj)}" fill="${ACCENT}" fill-opacity="0.85" stroke="${ACCENT}" stroke-width="2" stroke-linejoin="round"/>`,
    ].join('')
}

/** "$3.56B", "$642K", "1.9M". */
export function fmtBig(v: number, prefix = ''): string {
    const [d, u] = v >= 1e9 ? [v / 1e9, 'B'] : v >= 1e6 ? [v / 1e6, 'M'] : v >= 1e3 ? [v / 1e3, 'K'] : [v, '']
    const digits = d >= 100 ? 0 : d >= 10 ? 1 : 2
    return `${prefix}${d.toFixed(u ? digits : 0)}${u}`
}

const fmtInt = (v: number) => Math.round(v).toLocaleString('en-US')
/** "1.3" for small numbers, "15" for bigger ones (as on the page). */
export const fmtNum = (v: number) => v > 0 && v < 10 ? v.toFixed(1) : fmtInt(v)
const CRASH = '#ec8a7e'

const OWNERSHIP = COUNTERS.find(c => c.key === 'ownership')!

export interface CardText {
    /** Big name. */
    title: string
    /** Office / kind · parent. */
    subtitle: string
    /** "Since Jan 3, 2023": running total of ownership spending over the range. */
    since?: { label: string; ymd: string }
    /** Where the figures are from, when it isn't what the subtitle names: "in New Jersey". */
    scope?: string
}

/** One of a region's officials, as a face in a row. */
export interface CardFace {
    /** Portrait as a data URI; `null` = initials. */
    href: string | null
    initials: string
    name: string
    /** Last name, where the whole one doesn't fit. */
    short: string
    /** "Mayor", "Ward A", "At-large", "Sheriff". */
    label: string
    party?: string
}

export interface CardOpts {
    site: string
    host: string
    /** Embedded portrait (data URI) and its credit. */
    photo?: { href: string; credit: string }
    faces?: CardFace[]
    /** Officials not drawn (past `MAX_FACES`). */
    moreFaces?: number
    /** The place's yearly crash figures, averaged over `years`. */
    crashes?: { stats: CrashStats; years: [number, number] }
    today?: Date
}

function yearsSince(ymd: string, now: Date): number {
    const [y, m, d] = ymd.split('-').map(Number)
    return Math.max(0, (now.getTime() - Date.UTC(y, m - 1, d)) / (365.2425 * 86400e3))
}

/** The card's SVG, or `null` if `key` has no polygon. */
export async function regionCardSvg(src: Source, jf: JurisFile, key: string, t: CardText, o: CardOpts): Promise<string | null> {
    const j = jf.juris[key]
    const sc = j && await scene(src, key)
    if (!sc) return null
    const X = 600
    const RW = W - X - 48
    const parts: string[] = [
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
        rect(0, 0, W, H, BG),
        mapSvg(sc),
        text(X, 78, o.site, 22, { fill: MUTED, weight: 600 }),
    ]
    let y = 132
    let tx = X
    if (o.photo) {
        const pw = 96, ph = 117
        parts.push(
            `<clipPath id="ph"><rect x="${X}" y="${y - 30}" width="${pw}" height="${ph}" rx="8"/></clipPath>`,
            `<image x="${X}" y="${y - 30}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice" clip-path="url(#ph)" href="${o.photo.href}" xlink:href="${o.photo.href}"/>`,
        )
        tx = X + pw + 22
    }
    const titleLines = wrap(t.title, W - 48 - tx, 46, 600, 2)
    for (const line of titleLines) {
        parts.push(text(tx, y + 14, line, 46, { weight: 600 }))
        y += 54
    }
    for (const line of wrap(t.subtitle, W - 48 - tx, 22, 400, 2)) {
        parts.push(text(tx, y + 4, line, 22, { fill: MUTED }))
        y += 30
    }
    y = Math.max(y + 34, o.photo ? 300 : 0)

    const perYear = j.veh * OWNERSHIP.perVehicle
    const now = o.today ?? new Date()
    if (t.since && t.since.ymd <= now.toISOString().slice(0, 10)) {
        const total = perYear * yearsSince(t.since.ymd, now)
        parts.push(text(X, y + 52, fmtBig(total, '$'), 64, { fill: ACCENT, weight: 600 }))
        y += 88
        for (const line of wrap(`spent on car ownership ${t.since.label}`, RW, 22, 400, 2)) {
            parts.push(text(X, y, line, 22))
            y += 30
        }
        parts.push(text(X, y + 8, clip(`≈ ${fmtBig(perYear, '$')} a year`, RW, 24, 600), 24, { weight: 600 }))
        y += 52
    } else {
        parts.push(text(X, y + 52, `${fmtBig(perYear, '$')} / yr`, 64, { fill: ACCENT, weight: 600 }))
        parts.push(text(X, y + 88, clip(`spent on car ownership${t.scope ? ` ${t.scope}` : ''}`, RW, 22), 22))
        y += 136
    }
    const cfPct = (100 * j.cf / Math.max(1, j.hh)).toFixed(1)
    if (o.faces?.length || o.crashes) {
        parts.push(text(X, y, clip(`${fmtInt(j.veh)} household vehicles · ${cfPct}% car-free`, RW, 22), 22, { fill: MUTED }))
        if (o.crashes) {
            y += 32
            const { k, si } = o.crashes.stats
            parts.push(text(X, y, clip(`${fmtNum(k)} killed · ${fmtNum(si)} seriously injured a year in crashes`, RW, 22), 22, { fill: CRASH }))
        }
        if (o.faces?.length) parts.push(facesSvg(o.faces, o.moreFaces ?? 0, X, y + 28, RW))
    } else {
        parts.push(text(X, y, `${fmtInt(j.veh)} household vehicles`, 22, { fill: MUTED }))
        parts.push(text(X, y + 30, clip(`${cfPct}% of households car-free${j.tracts ? ` · est. from ${j.tracts} tracts` : ''}`, RW, 22), 22, { fill: MUTED }))
    }

    const crashYears = o.crashes && `NJDOT ${o.crashes.years[0]}–${String(o.crashes.years[1]).slice(2)}`
    const basisRoom = RW - textWidth(o.host, 20, 600) - 24
    const basis = [
        [`ACS 5-year ${jf.year}`, `AAA ${OWNERSHIP.basis}`, crashYears],
        [`ACS ${jf.year}`, 'AAA $12K/vehicle', crashYears],
    ].map(ps => ps.filter(Boolean).join(' · ')).find(b => textWidth(b, 16) <= basisRoom)
    parts.push(text(X, H - 40, clip(o.host, RW, 20, 600), 20, { fill: MUTED, weight: 600 }))
    parts.push(text(W - 48, H - 40, clip(basis ?? `ACS ${jf.year}`, basisRoom, 16), 16, { fill: MUTED, anchor: 'end' }))
    if (o.photo) parts.push(text(X, H - 16, clip(o.photo.credit, RW, 13), 13, { fill: '#6a6c80' }))
    else if (o.faces?.some(f => f.href)) parts.push(text(X, H - 16, clip('Portraits cropped; credits on each official’s page', RW, 13), 13, { fill: '#6a6c80' }))
    parts.push('</svg>')
    return parts.join('')
}

const RING: Record<string, string> = { D: '#4f83d1', R: '#cf5252' }
export const MAX_FACES = 10

/** A row of faces at (x, y), `w` wide: portrait (or initials) in a party-colored ring, last name, seat. */
function facesSvg(faces: CardFace[], more: number, x: number, y: number, w: number): string {
    const n = faces.length + (more ? 1 : 0)
    const pitch = Math.min(112, w / n)
    const d = Math.min(68, pitch - 8)
    const r = d / 2
    const out: string[] = []
    faces.forEach((f, i) => {
        const cx = x + i * pitch + pitch / 2
        const cy = y + r
        const ring = RING[f.party ?? ''] ?? '#6a6c80'
        if (f.href) {
            out.push(
                `<clipPath id="face${i}"><circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}"/></clipPath>`,
                `<image x="${r1(cx - r)}" y="${r1(cy - r)}" width="${r1(d)}" height="${r1(d)}" preserveAspectRatio="xMidYMin slice" clip-path="url(#face${i})" href="${f.href}" xlink:href="${f.href}"/>`,
            )
        } else {
            out.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}" fill="#2a2f4a"/>`)
            out.push(text(cx, cy + d * 0.12, f.initials, Math.round(d * 0.34), { weight: 600, anchor: 'middle' }))
        }
        out.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r - 1)}" fill="none" stroke="${ring}" stroke-width="2"/>`)
        // A crowded row gets smaller text, last names, and abbreviated seats.
        const [ns, ls] = pitch >= 80 ? [14, 13] : [12, 11]
        const room = pitch - 3
        const name = textWidth(f.name, ns, 600) <= room ? f.name : f.short
        const label = textWidth(f.label, ls) <= room ? f.label : f.label.replace(/^District /, 'Dist. ').replace(/^Executive$/, 'Exec.')
        out.push(text(cx, y + d + 4 + ns, clip(name, room, ns, 600), ns, { weight: 600, anchor: 'middle' }))
        out.push(text(cx, y + d + 8 + ns + ls, clip(label, room, ls), ls, { fill: MUTED, anchor: 'middle' }))
    })
    if (more) out.push(text(x + faces.length * pitch + pitch / 2, y + r + 7, `+${more}`, 20, { fill: MUTED, weight: 600, anchor: 'middle' }))
    return out.join('')
}

const SHORT_OFFICE: Record<string, string> = {
    'U.S. Senator': 'U.S. Senate',
    'U.S. Representative': 'U.S. House',
    'Lieutenant Governor': 'Lt. Governor',
    'State Senator': 'State Senate',
    'Assembly Member': 'Assembly',
    'County Executive': 'Executive',
}

/** A face's label: "Mayor", a member's seat ("Ward A", "At-large", "District 5"), or a short office. */
function faceLabel(r: Role): string {
    if (r.office === 'Mayor' || r.title === 'Mayor') return 'Mayor'
    if (isMember(r)) return r.seat ?? r.office
    return SHORT_OFFICE[r.office] ?? r.office
}

/** A region's current officials (its own, then its wards' or districts'), as faces with their portraits fetched. */
export async function regionFaces(src: Source, el: ElectedsFile, jf: JurisFile, key: string, today = new Date()): Promise<{ faces: CardFace[]; more: number }> {
    const ymd = today.toISOString().slice(0, 10)
    const seats = placeSeats(el, jf.juris, key).filter(s => roleStatus(s.role, ymd) === 'current')
    const shown = seats.length > MAX_FACES ? seats.slice(0, MAX_FACES - 1) : seats
    const faces = await Promise.all(shown.map(async ({ person, role }) => ({
        href: person.photo ? await photoDataUri(src, person.photo.url).catch(() => null) : null,
        initials: person.name[0] + lastName(person)[0],
        name: person.name,
        short: lastName(person),
        label: faceLabel(role),
        party: person.party,
    })))
    return { faces, more: seats.length - shown.length }
}

/** Title / subtitle for a region card. */
export function regionText(jf: JurisFile, key: string): CardText {
    const j = jf.juris[key]
    const kind = kindOf(key)
    // The county around a muni / ward / commissioner district (a ward's title names its muni).
    let county = j.parent
    while (county && kindOf(county) !== 'county') county = jf.juris[county]?.parent
    const where = kind === 'county' || kind === 'state' || !county ? undefined : jf.juris[county].name
    const kindLabel = kind === 'muni' && j.type ? j.type[0].toUpperCase() + j.type.slice(1) : KIND_LABEL[kind]
    return {
        title: jurisTitle(jf.juris, key),
        subtitle: [kindLabel, where, kind === 'state' ? undefined : 'NJ'].filter(Boolean).join(' · '),
    }
}

export function fmtDate(ymd: string): string {
    const [y, m, d] = ymd.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** The official's primary role, its jurisdiction, and the card text. */
export function personCard(jf: JurisFile, p: Person, today = new Date()): { key: string; text: CardText } {
    const role = sortRoles(p.roles)[0]
    const where = role.area ?? (jf.juris[role.juris] ? jurisTitle(jf.juris, role.juris) : '')
    const status = roleStatus(role, today.toISOString().slice(0, 10))
    const party = p.party ? ` (${p.party})` : ''
    const subtitle = [roleLabel(role), where].filter(Boolean).join(' · ') + party
        + (status === 'upcoming' && role.since ? ` · takes office ${fmtDate(role.since)}` : '')
        + (status === 'past' && role.since && role.until ? ` · ${role.since.slice(0, 4)}–${role.until.slice(0, 4)}` : '')
    const started = status === 'current' && role.since ? role.since : undefined
    return {
        key: role.juris,
        text: {
            title: p.name,
            subtitle,
            since: started ? { label: `in ${where} since ${fmtDate(started)}`, ymd: started } : undefined,
            // A district on an earlier map has no outline: the figures are its state's.
            scope: role.area ? `in ${jurisTitle(jf.juris, role.juris)}` : undefined,
        },
    }
}

/** Fetch a portrait into a data URI (resvg can't fetch). A `/…` path is one of this site's assets. */
export async function photoDataUri(src: Source, url: string): Promise<string | null> {
    const res = url.startsWith('/') ? await src.asset(url) : await fetch(url)
    if (!res.ok) return null
    const type = res.headers.get('content-type') ?? 'image/jpeg'
    const bytes = new Uint8Array(await res.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:${type};base64,${btoa(bin)}`
}

