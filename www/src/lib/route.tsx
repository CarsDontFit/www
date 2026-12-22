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

let release: (() => void) | undefined

/** Keep the page as tall as it is until the new page has grown enough to hold
 *  the scroll position (or `maxMs` passes): its first layout, before its
 *  sections have data, is short, and the browser would cut the scroll to fit. */
function holdHeight(maxMs = 6000) {
  release?.()
  const html = document.documentElement
  const root = document.getElementById('root')
  html.style.minHeight = `${html.scrollHeight}px`
  const tallEnough = () => !root || root.offsetHeight >= scrollY + innerHeight
  const ro = new ResizeObserver(() => { if (tallEnough()) release?.() })
  const timer = setTimeout(() => release?.(), maxMs)
  release = () => {
    ro.disconnect()
    clearTimeout(timer)
    html.style.minHeight = ''
    release = undefined
  }
  // After this render: the old page is still in the DOM now.
  requestAnimationFrame(() => root && ro.observe(root))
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
