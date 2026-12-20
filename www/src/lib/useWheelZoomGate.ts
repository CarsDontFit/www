import { type RefObject, useEffect, useState } from 'react'

/** How long the "hold ⌘ to zoom" hint stays up after the last plain scroll. */
const HINT_MS = 1200

/** ⌘ on Apple platforms, Ctrl elsewhere (either key works everywhere). */
export const ZOOM_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/**
 * Let plain wheel / trackpad scrolling over a map scroll the page; only
 * ⌘/Ctrl + wheel reaches the map, to zoom it. Trackpad pinches arrive as
 * `ctrlKey` wheel events, so they still zoom.
 *
 * Returns whether to show the hint: true briefly after a plain scroll.
 */
export function useWheelZoomGate(ref: RefObject<HTMLElement | null>): boolean {
  const [hint, setHint] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const clear = () => {
      clearTimeout(timer)
      setHint(false)
    }
    // Capture phase: runs before deck.gl's listener on the canvas, which
    // would `preventDefault` the scroll.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        clear()
        return
      }
      e.stopPropagation()
      if (!(e.target as Element).closest('#deckgl-wrapper')) return  // e.g. the info panel
      setHint(true)
      clearTimeout(timer)
      timer = setTimeout(() => setHint(false), HINT_MS)
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel, { capture: true })
      clear()
    }
  }, [ref])
  return hint
}
