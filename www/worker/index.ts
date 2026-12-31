/**
 * FE Worker (Workers + static Assets): serves the SPA from `env.ASSETS`,
 * rewrites OG / Twitter meta on HTML responses per page (`og/routes.ts`), and
 * draws the cards those point at (`/og/…png`, `og/serve.ts`).
 *
 * `run_worker_first` (`wrangler.toml`) sends pages and cards here; data,
 * fonts and hashed assets go straight to the asset server.
 */
import { loadCrashes, loadElecteds, loadJuris } from './og/card'
import { cardPath, pageMeta, type OgMeta } from './og/routes'
import { DEFAULT_SITE, type OgEnv, serveCard, source } from './og/serve'

const DESCRIPTION = 'Household vehicles and what they cost, for every New Jersey county, town, ward and district, and the officials who represent them.'

async function resolveMeta(url: URL, env: OgEnv): Promise<OgMeta> {
    const site = env.SITE_NAME ?? DEFAULT_SITE
    try {
        const src = source(env, url.origin)
        const [jf, el, crashes] = await Promise.all([loadJuris(src), loadElecteds(src), loadCrashes(src)])
        const m = pageMeta(url, site, jf, el, crashes)
        if (m) return m
    } catch (e) {
        console.error(`og meta ${url.pathname}${url.search}:`, e)
    }
    return { title: site, description: DESCRIPTION, image: `${url.origin}${cardPath({ juris: 'state:34' })}`, url: url.href }
}

export default {
    async fetch(request, env, ctx): Promise<Response> {
        const url = new URL(request.url)
        if (url.pathname.startsWith('/og/') && url.pathname.endsWith('.png')) {
            return serveCard(request, env, ctx)
        }
        const asset = await env.ASSETS.fetch(request)
        if (!(asset.headers.get('content-type') ?? '').includes('text/html')) return asset

        const response = new Response(asset.body, asset)
        if (env.NOINDEX) response.headers.set('X-Robots-Tag', 'noindex')
        const og = await resolveMeta(url, env)
        const set = (attr: string) => ({ element(el: Element) { el.setAttribute('content', attr) } })
        return new HTMLRewriter()
            .on('title', { element(el) { el.setInnerContent(og.title) } })
            .on('meta[name="description"]', set(og.description))
            .on('meta[property="og:title"]', set(og.title))
            .on('meta[property="og:description"]', set(og.description))
            .on('meta[property="og:image"]', set(og.image))
            .on('meta[property="og:url"]', set(og.url))
            .on('meta[name="twitter:title"]', set(og.title))
            .on('meta[name="twitter:description"]', set(og.description))
            .on('meta[name="twitter:image"]', set(og.image))
            .transform(response)
    },
} satisfies ExportedHandler<OgEnv>
