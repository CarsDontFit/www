import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import { notifyLocationChange } from 'use-prms'

const PATH_EVENT = 'hhvs:path'

/** Client-side navigation: push `href`, tell `use-prms` hooks the query
 *  changed, and re-render `usePath` subscribers. Starts at the top of the new
 *  page, unless `keepScroll`. */
export function navigate(href: string, { keepScroll = false } = {}) {
  if (href === location.pathname + location.search) return
  if (keepScroll) holdHeight()
  history.pushState(null, '', href)
  notifyLocationChange()
  window.dispatchEvent(new Event(PATH_EVENT))
  if (!keepScroll) window.scrollTo(0, 0)
}

let holding: ReturnType<typeof setTimeout> | undefined

/** Keep the page at least as tall as it is for a moment: the new page's first
 *  layout, before its sections have data, is short, and the browser would cut
 *  the scroll position to fit it. */
function holdHeight(ms = 1500) {
  const html = document.documentElement
  html.style.minHeight = `${html.scrollHeight}px`
  clearTimeout(holding)
  holding = setTimeout(() => { html.style.minHeight = '' }, ms)
}

/** Map settings that carry over from one region's page to another's (not the
 *  camera, which reframes). */
const MAP_PARAMS = ['mv', 'ml', 'b', 'op', 'h', '3d']

/** `path`, with the current page's map settings. `drill`: except the level,
 *  for a page about something smaller. */
export function withMapSettings(path: string, { drill = false } = {}): string {
  const here = new URLSearchParams(location.search)
  const kept = new URLSearchParams(MAP_PARAMS.flatMap((k) => here.has(k) && !(drill && k === 'ml') ? [[k, here.get(k)!]] : []))
  return kept.size ? `${path}?${kept}` : path
}

/** The current `location.pathname`, updated on `navigate` and back/forward. */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const sync = () => setPath(location.pathname)
    window.addEventListener('popstate', sync)
    window.addEventListener(PATH_EVENT, sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener(PATH_EVENT, sync)
    }
  }, [])
  return path
}

/** An `<a>` that navigates in-app (plain clicks) or normally (modified
 *  clicks, new tabs, other origins). `keepMap`: with `withMapSettings`. */
export function Link({ href, keepMap, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; keepMap?: boolean }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if (!href.startsWith('/')) return
    e.preventDefault()
    navigate(keepMap ? withMapSettings(href) : href)
  }
  return <a href={href} onClick={handle} {...rest} />
}
