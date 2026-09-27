import { useSyncExternalStore } from 'react'

/** Live `matchMedia(query).matches`. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
  )
}

/** Phone-ish layout: narrow viewport. */
export const NARROW = '(max-width: 768px)'
/** No hover-capable pointer (touch screens): "hover" affordances become taps. */
export const NO_HOVER = '(hover: none)'
