import { useEffect, useState } from 'react'

export interface PlotTheme {
  font: string
  grid: string
  bg: string
}

function read(): PlotTheme {
  const cs = getComputedStyle(document.documentElement)
  return {
    font: cs.getPropertyValue('--plot-font').trim() || '#444',
    grid: cs.getPropertyValue('--plot-grid').trim() || '#e5e5e5',
    bg: cs.getPropertyValue('--plot-bg').trim() || 'rgba(0,0,0,0)',
  }
}

// Plotly mutates SVG `fill`/`stroke` directly and doesn't resolve `var(--…)`
// references — passing `'var(--plot-font)'` silently falls back to its
// default `#444`. We resolve the CSS variables here and rerun whenever the
// `data-theme` attribute on <html> changes.
export function usePlotTheme(): PlotTheme {
  const [t, setT] = useState<PlotTheme>(() => read())
  useEffect(() => {
    const update = () => setT(read())
    update()
    const obs = new MutationObserver(update)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mql = matchMedia('(prefers-color-scheme: dark)')
    mql.addEventListener('change', update)
    return () => {
      obs.disconnect()
      mql.removeEventListener('change', update)
    }
  }, [])
  return t
}
