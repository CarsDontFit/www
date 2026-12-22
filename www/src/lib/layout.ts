import { useEffect, useState } from 'react'
import type { ToggleOption } from '../components/Toggle'

/** Page designs to compare, chosen on the page and kept in `localStorage`. */
export type PageLayout = 'stack' | 'stats' | 'cols'

export const LAYOUTS: ToggleOption<PageLayout>[] = [
  { value: 'stack', label: 'Stacked', tooltip: 'Map first, then transit, crashes and costs, one under another' },
  { value: 'stats', label: 'Stats first', tooltip: 'Officials beside the title, then costs and crashes, then the map' },
  { value: 'cols', label: 'Two maps', tooltip: 'Officials and the punchiest numbers up top, then household cars and crashes side by side' },
]

const KEY = 'cdf-layout'
const EVENT = 'cdf-layout'
const DEFAULT: PageLayout = 'cols'

function stored(): PageLayout {
  const v = localStorage.getItem(KEY)
  return LAYOUTS.some((l) => l.value === v) ? v as PageLayout : DEFAULT
}

export function usePageLayout(): [PageLayout, (l: PageLayout) => void] {
  const [layout, setLayout] = useState(stored)
  useEffect(() => {
    const sync = () => setLayout(stored())
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  return [layout, (l) => {
    localStorage.setItem(KEY, l)
    window.dispatchEvent(new Event(EVENT))
  }]
}
