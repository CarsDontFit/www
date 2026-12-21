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
type Form = 'big' | 'names' | 'faces' | 'value' | 'name' | 'short'

/** Widths of a character in the heading (bold) and the value, at the base size. */
const CHAR_W = 7.2
const VALUE_CHAR_W = 6.5

/** The forms showing members, in pixels: their portraits, the heading's scale, and the
 *  width of a character of their last names (0: faces only). Matches `.map-label` in App.scss. */
const SEAT_FORMS = [
  { form: 'big', avatar: 44, scale: 1.2, charW: 6.6, nameH: 16, gap: 8 },
  { form: 'names', avatar: 30, scale: 1, charW: 5.7, nameH: 13, gap: 6 },
  { form: 'faces', avatar: 30, scale: 1, charW: 0, nameH: 0, gap: 4 },
] as const

/** The forms a label can take, with their sizes in pixels. */
function formsOf({ name, short, value, seats = [] }: MapLabel): { form: Form; w: number; h: number }[] {
  const headW = (scale: number, withValue: boolean) =>
    (name.length * CHAR_W + (withValue && value ? value.length * VALUE_CHAR_W + 6 : 0)) * scale + 10
  return [
    ...(seats.length ? SEAT_FORMS.map(({ form, avatar, scale, charW, nameH, gap }) => {
      const seatsW = seats.reduce((w, { person }) => w + Math.max(avatar, lastName(person).length * charW), 0)
      return {
        form,
        w: Math.max(headW(scale, true), seatsW + gap * (seats.length - 1) + 8),
        h: 16 * scale + 2 + avatar + nameH + 6,
      }
    }) : []),
    ...(value ? [{ form: 'value' as const, w: headW(1, true), h: 20 }] : []),
    { form: 'name', w: headW(1, false), h: 18 },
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
        const named = form === 'big' || form === 'names'
        const cls = ['map-label', l.kind && `ml-${l.kind}`, form === 'big' && 'ml-big']
        return (
          <div key={id} className={cls.filter(Boolean).join(' ')} style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}>
            <div className="ml-head">
              {form === 'short' ? l.short : l.name}
              {l.value && form !== 'name' && form !== 'short' && <span className="ml-value">{l.value}</span>}
            </div>
            {(named || form === 'faces') && (
              <div className={`ml-seats ${named ? 'ml-names' : 'ml-faces'}`}>
                {l.seats!.map(({ slug, person, role }) => (
                  <span key={`${slug}:${role.office}`}>
                    <Avatar person={person} upcoming={roleStatus(role) === 'upcoming'} />
                    {named && <span className="ml-who">{lastName(person)}</span>}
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
