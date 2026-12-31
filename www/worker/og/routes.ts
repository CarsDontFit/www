/**
 * Page → OG meta (title, description, card URL), and card URL → what to draw.
 *
 * Cards: `/og/<kind>/<id>.png` for a jurisdiction (`<kind>:<id>` in
 * `juris_34.json`, e.g. `/og/muni/3401732250.png`), `/og/e/<slug>.png` for an
 * official.
 */
import { COUNTERS } from '../../src/lib/counters'
import { jurisTitle, type ElectedsFile, type JurisFile } from '../../src/lib/juris'
import type { CrashesFile } from '../../src/lib/crashes'
import { fmtBig, fmtDate, fmtNum, personCard, regionText } from './card'

export interface OgMeta {
    title: string
    description: string
    image: string
    url: string
}

export type CardRef = { person: string } | { juris: string }

export function cardPath(ref: CardRef): string {
    if ('person' in ref) return `/og/e/${ref.person}.png`
    const i = ref.juris.indexOf(':')
    return `/og/${ref.juris.slice(0, i)}/${ref.juris.slice(i + 1)}.png`
}

export function parseCardPath(path: string): CardRef | null {
    const m = path.match(/^\/og\/([a-z]+)\/([^/]+)\.png$/)
    if (!m) return null
    return m[1] === 'e' ? { person: m[2] } : { juris: `${m[1]}:${m[2]}` }
}

const OWNERSHIP = COUNTERS.find(c => c.key === 'ownership')!

function regionStats(jf: JurisFile, crashes: CrashesFile, key: string): string {
    const j = jf.juris[key]
    const cf = (100 * j.cf / Math.max(1, j.hh)).toFixed(1)
    const c = crashes.juris[key]
    const [y0, y1] = crashes.years
    return `${j.veh.toLocaleString('en-US')} household vehicles, ${cf}% of households car-free (ACS 5-year ${jf.year}). `
        + `≈ ${fmtBig(j.veh * OWNERSHIP.perVehicle, '$')} a year spent on car ownership.`
        + (c ? ` ${fmtNum(c.k)} killed and ${fmtNum(c.si)} seriously injured a year in crashes (NJDOT, ${y0}–${y1}).` : '')
}

const STATE_KEY = 'state:34'

/** OG meta for a page, or `null` for the site default. */
export function pageMeta(url: URL, site: string, jf: JurisFile, el: ElectedsFile, crashes: CrashesFile): OgMeta | null {
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const abs = (p: string) => `${url.origin}${p}`
    const pageUrl = abs(path)
    const person = path.match(/^\/e\/([^/]+)$/)
    if (person) {
        const p = el.people[person[1]]
        if (!p) return null
        const { key, text } = personCard(jf, p)
        return {
            title: `${p.name}: ${text.subtitle} · ${site}`,
            description: jf.juris[key]
                ? `What cars cost ${jurisTitle(jf.juris, key)}${text.since ? ` since ${fmtDate(text.since.ymd)}` : ''}. ${regionStats(jf, crashes, key)}`
                : text.subtitle,
            image: abs(cardPath({ person: person[1] })),
            url: pageUrl,
        }
    }
    if (path === '/e') {
        return {
            title: `New Jersey elected officials · ${site}`,
            description: `${Object.keys(el.people).length} NJ officials, and what cars cost the places they represent.`,
            image: abs(cardPath({ juris: STATE_KEY })),
            url: pageUrl,
        }
    }
    if (path === '/sources') {
        return {
            title: `Sources and methods · ${site}`,
            description: 'Where every figure, boundary and official on this site comes from: public, human-verifiable sources.',
            image: abs(cardPath({ juris: STATE_KEY })),
            url: pageUrl,
        }
    }
    const key = path === '/' ? homeKey(url, jf) : Object.entries(jf.juris).find(([, j]) => j.path === path)?.[0]
    if (!key) return null
    const { title } = regionText(jf, key)
    return {
        title: path === '/' && key === STATE_KEY ? site : `What cars cost ${title} · ${site}`,
        description: `${regionStats(jf, crashes, key)} Plus who represents it.`,
        image: abs(cardPath({ juris: key })),
        url: path === '/' ? url.href : pageUrl,
    }
}

/** The home page's selection (`?s` / `?c` / `?m`), if it's in NJ; else the state. */
function homeKey(url: URL, jf: JurisFile): string {
    const q = url.searchParams
    const s = q.get('s') ?? '34'
    if (s !== '34') return STATE_KEY
    const m = q.get('m')
    if (m && jf.juris[`muni:${m}`]) return `muni:${m}`
    const c = q.get('c')
    if (c && jf.juris[`county:34${c}`]) return `county:34${c}`
    return STATE_KEY
}
