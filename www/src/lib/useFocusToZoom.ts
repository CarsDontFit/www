import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { navigate } from './route'

/** Scroll the page this far with the map focused, and the map lets go. */
const RELEASE_PX = 60

/** How long a hint stays up. */
const HINT_MS = 1600

/** The map just opened another page: that page's map starts out focused. */
let carried = false

/** Open a page from a click on the map. Its map picks up where this one was:
 *  focused, and in the same place on screen. */
export function openFromMap(href: string) {
  if (new URL(href, location.href).pathname === location.pathname) return
  carried = true
  navigate(href, { keepScroll: true })
}

export interface FocusToZoom {
  focused: boolean
  /** `focus`: scrolling did nothing, say how to zoom. `open`: just focused, say what a click does now. */
  hint: 'focus' | 'open' | null
  /** Whether the latest press is the one that focused the map. It does only that, so focusing never opens a region. */
  justFocused: () => boolean
  /** One finger on an unfocused map is scrolling the page: the camera should stay put. */
  scrollingPast: () => boolean
}

/**
 * Click (or tap) a map to use it; until then, scrolling passes over it and
 * moves the page. Same behavior as `focusToZoom` in HCCS's MapLibre maps, for
 * deck.gl, which has no "cooperative gestures" of its own.
 *
 * While unfocused, ⌘/Ctrl + scroll and pinches still zoom, and two fingers
 * still move the map (`.map-canvas:not(.focused)` has the matching
 * `touch-action`). It lets go on a press outside `ref`, or once the page has
 * scrolled on.
 */
export function useFocusToZoom(ref: RefObject<HTMLElement | null>): FocusToZoom {
  const [focused, setFocused] = useState(() => carried)
  const [hint, setHint] = useState<FocusToZoom['hint']>(null)
  const state = useRef({ focused, justFocused: false, touches: new Set<number>(), scrollY: 0 })

  useEffect(() => {
    carried = false
    const el = ref.current
    if (!el) return
    const s = state.current
    s.scrollY = window.scrollY
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = (h: FocusToZoom['hint']) => {
      clearTimeout(timer)
      setHint(h)
      if (h) timer = setTimeout(() => setHint(null), HINT_MS)
    }
    const set = (next: boolean) => {
      if (next) s.scrollY = window.scrollY
      if (next === s.focused) return
      s.focused = next
      setFocused(next)
      show(next ? 'open' : null)
    }
    const onPointerDown = (e: PointerEvent) => {
      s.justFocused = !s.focused
      if (e.pointerType === 'touch') s.touches.add(e.pointerId)
    }
    const onPointerEnd = (e: PointerEvent) => s.touches.delete(e.pointerId)
    // A touch that scrolls the page sends no `mousedown`; a tap does.
    const onMouseDown = (e: MouseEvent) => set(el.contains(e.target as Node))
    const onScroll = () => { if (s.focused && Math.abs(window.scrollY - s.scrollY) > RELEASE_PX) set(false) }
    // Capture: runs before deck.gl's listener on the canvas, which would take the scroll.
    const onWheel = (e: WheelEvent) => {
      const overMap = !!(e.target as Element).closest('#deckgl-wrapper')
      if (s.focused) {
        if (!overMap) e.preventDefault()  // over the info panel: don't move the page instead
        return
      }
      if (e.ctrlKey || e.metaKey) return
      e.stopPropagation()
      if (overMap) show('focus')
    }
    const onTouchMove = (e: TouchEvent) => {
      // Two fingers are the map's, focused or not.
      if (e.touches.length > 1) { if (e.cancelable) e.preventDefault() }
      else if (!s.focused) show('focus')
    }

    el.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    document.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      clearTimeout(timer)
      el.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      document.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel, { capture: true })
      el.removeEventListener('touchmove', onTouchMove)
    }
  }, [ref])

  return {
    focused,
    hint,
    justFocused: useCallback(() => state.current.justFocused, []),
    scrollingPast: useCallback(() => !state.current.focused && state.current.touches.size === 1, []),
  }
}
