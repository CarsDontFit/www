/**
 * `GET /og/…png`: a card (`card.ts`) drawn from the deployment's own data,
 * rasterized (`render.ts`), and cached at the colo per deployed version and
 * day (official cards show running totals). Failures redirect to the state
 * card, or (if that fails too) return a 404: an unfurl never shows a broken
 * image of the wrong page.
 */
import RESVG from '@resvg/resvg-wasm/index_bg.wasm'
import { loadCrashes, loadElecteds, loadJuris, personCard, photoDataUri, regionCardSvg, regionFaces, regionText, type Source } from './card'
import { ensureWasm, FONT_FILES, svgToPng } from './render'
import { parseCardPath } from './routes'

export interface OgEnv {
    ASSETS: Fetcher
    /** Site name drawn on cards and appended to titles. */
    SITE_NAME?: string
    /** Set on staging: pages ask search engines not to list them. */
    NOINDEX?: string
    CF_VERSION_METADATA?: { id: string }
}

export const DEFAULT_SITE = 'Cars Don’t Fit'

export function source(env: OgEnv, origin: string): Source {
    return {
        // A missing asset resolves to the SPA shell (200 `text/html`), not a 404.
        asset: async path => {
            const res = await env.ASSETS.fetch(new Request(new URL(path, origin)))
            const html = (res.headers.get('content-type') ?? '').startsWith('text/html')
            return html ? new Response(null, { status: 404 }) : res
        },
    }
}

let fontsP: Promise<Uint8Array[]> | null = null

function fonts(src: Source): Promise<Uint8Array[]> {
    fontsP ??= Promise.all(FONT_FILES.map(async f => {
        const res = await src.asset(f)
        if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`)
        return new Uint8Array(await res.arrayBuffer())
    })).catch(e => {
        fontsP = null
        throw e
    })
    return fontsP
}

const MAX_AGE = 86400

async function cardSvg(url: URL, env: OgEnv): Promise<string | null> {
    const ref = parseCardPath(url.pathname)
    if (!ref) return null
    const src = source(env, url.origin)
    const site = env.SITE_NAME ?? DEFAULT_SITE
    const jf = await loadJuris(src)
    const el = await loadElecteds(src)
    const cf = await loadCrashes(src)
    const crashes = (key: string) => cf.juris[key] && { stats: cf.juris[key], years: cf.years }
    if ('juris' in ref) {
        if (!jf.juris[ref.juris]) return null
        const { faces, more } = await regionFaces(src, el, jf, ref.juris)
        return regionCardSvg(src, jf, ref.juris, regionText(jf, ref.juris), { site, host: url.host, faces, moreFaces: more, crashes: crashes(ref.juris) })
    }
    const p = el.people[ref.person]
    if (!p) return null
    const { key, text } = personCard(jf, p)
    const href = p.photo ? await photoDataUri(src, p.photo.url).catch(() => null) : null
    const terms = p.photo?.basis ? 'official portrait' : p.photo?.license
    const photo = href && p.photo ? { href, credit: `Photo: ${p.photo.credit} (${terms}), cropped` } : undefined
    return regionCardSvg(src, jf, key, text, { site, host: url.host, photo, crashes: crashes(key) })
}

export async function serveCard(request: Request, env: OgEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const key = new URL(url)
    key.search = ''
    key.searchParams.set('_v', env.CF_VERSION_METADATA?.id ?? 'dev')
    key.searchParams.set('_d', new Date().toISOString().slice(0, 10))
    const cache = caches.default
    const hit = await cache.match(key.toString())
    if (hit) return hit
    try {
        const src = source(env, url.origin)
        const [svg, fontBufs] = await Promise.all([cardSvg(url, env), fonts(src), ensureWasm(RESVG)])
        if (!svg) return new Response('No such card', { status: 404 })
        const png = svgToPng(svg, fontBufs)
        const res = new Response(png, {
            headers: { 'content-type': 'image/png', 'cache-control': `public, max-age=${MAX_AGE}` },
        })
        ctx.waitUntil(cache.put(key.toString(), res.clone()))
        return res
    } catch (e) {
        console.error(`og card ${url.pathname}:`, e)
        return new Response('Card failed', { status: 500, headers: { 'cache-control': 'no-store' } })
    }
}
