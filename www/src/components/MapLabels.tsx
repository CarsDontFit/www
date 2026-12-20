import { useEffect, useMemo, useRef, useState } from 'react'
import { WebMercatorViewport } from '@deck.gl/core'
import { bboxOf } from '../lib/geo'
import { placeLabels, type LabelSpec, type PlacedLabel, type Rect } from '../lib/labels'
import { roleStatus, type Seat } from '../lib/electeds'
import type { PolygonFeature } from '../lib/usePolygons'
import type { Viewport } from '../lib/params'
import Avatar, { lastName } from './Avatar'

/** A region to name on the map. */
export interface MapLabel {
  id: string
  feature: PolygonFeature
  /** "LD-17", "Hudson". */
  name: string
  /** For a spot too small for `name`: "17". */
  short?: string
  /** The value the map is colored by: "9.7%". */
  value?: string
  /** Its members, where there's room for them. */
  seats?: Seat[]
  /** District kind, to match its outline. */
  kind?: 'ld' | 'cd'
}

/** What a label shows, largest to smallest. */
type Form = 'names' | 'faces' | 'value' | 'name' | 'short'

const CHAR_W = 7.2

/** The forms a label can take, with their sizes in pixels. */
function formsOf({ name, short, value, seats = [] }: MapLabel): { form: Form; w: number; h: number }[] {
  const nameW = name.length * CHAR_W + 10
  const headW = nameW + (value ? value.length * 6.5 + 6 : 0)
  return [
    ...(seats.length ? [
      { form: 'names' as const, w: Math.max(headW, seats.length * 68 + 8), h: 76 },
      { form: 'faces' as const, w: Math.max(headW, seats.length * 34 + 8), h: 56 },
    ] : []),
    ...(value ? [{ form: 'value' as const, w: headW, h: 20 }] : []),
    { form: 'name', w: nameW, h: 18 },
    ...(short ? [{ form: 'short' as const, w: short.length * CHAR_W + 6, h: 16 }] : []),
  ]
}

/** How long the camera rests before labels are placed again. */
const SETTLE_MS = 120

/** Region names over the map, each in the visible part of its region. They let
 *  the pointer through, so a label can be clicked like the region under it. */
export default function MapLabels({ labels, viewport, first }: {
  labels: MapLabel[]
  viewport: Viewport
  /** Placed before the others. */
  first?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ width: el.offsetWidth, height: el.offsetHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const vp = useMemo(
    () => (size?.width && size.height ? new WebMercatorViewport({ ...viewport, ...size }) : null),
    [viewport, size],
  )
  const [placed, setPlaced] = useState<PlacedLabel[]>([])
  const byId = useMemo(() => new Map(labels.map((l) => [l.id, { ...l, forms: formsOf(l) }])), [labels])
  useEffect(() => {
    const el = ref.current
    if (!vp || !el) return
    const timer = setTimeout(() => {
      const at = el.getBoundingClientRect()
      const obstacles = [...el.parentElement!.querySelectorAll('.map-info, .map-legend, .map-attribution')].map((o): Rect => {
        const r = o.getBoundingClientRect()
        return { x: r.x - at.x - 4, y: r.y - at.y - 4, w: r.width + 8, h: r.height + 8 }
      })
      const area = (f: PolygonFeature) => { const [w, s, e, n] = bboxOf(f); return (e - w) * (n - s) }
      const specs = [...byId.values()]
        .sort((a, b) => Number(b.id === first) - Number(a.id === first) || area(b.feature) - area(a.feature))
        .map((l): LabelSpec => ({ id: l.id, feature: l.feature, sizes: l.forms }))
      setPlaced(placeLabels(specs, vp, obstacles))
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [vp, byId, first])

  return (
    <div className="map-labels" ref={ref} aria-hidden>
      {vp && placed.map(({ id, size, at }) => {
        const l = byId.get(id)
        const form = l?.forms[size]?.form
        if (!l || !form) return null
        const [x, y] = vp.project(at)
        return (
          <div key={id} className={`map-label ${l.kind ? `ml-${l.kind}` : ''}`} style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}>
            <div className="ml-head">
              {form === 'short' ? l.short : l.name}
              {l.value && form !== 'name' && form !== 'short' && <span className="ml-value">{l.value}</span>}
            </div>
            {(form === 'names' || form === 'faces') && (
              <div className={`ml-seats ml-${form}`}>
                {l.seats!.map(({ slug, person, role }) => (
                  <span key={`${slug}:${role.office}`}>
                    <Avatar slug={slug} person={person} upcoming={roleStatus(role) === 'upcoming'} />
                    {form === 'names' && <span className="ml-who">{lastName(slug, person)}</span>}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
