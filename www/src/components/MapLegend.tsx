import type { ReactNode } from 'react'

export type Rgb = readonly [number, number, number]

/** A kind of line on the map. */
export interface LineKey {
  label: string
  color: Rgb
  width: number
  /** Stations, drawn on rail lines. */
  dot?: boolean
}

/** What the map's colors and lines mean. */
export default function MapLegend({ title, ticks, gradient, note, lines, docked }: {
  /** What the fill shows. */
  title: string
  /** Values evenly spaced along the color bar; none = no bar. */
  ticks?: string[]
  gradient?: string
  note?: ReactNode
  lines: LineKey[]
  /** Render in flow below the map (phones) rather than over it. */
  docked?: boolean
}) {
  return (
    <div className={`map-legend ${docked ? 'docked' : ''}`}>
      <div className="lg-title">{title}</div>
      {ticks && (
        <div className="lg-scale">
          <div className="lg-bar" style={{ background: gradient }} />
          <div className="lg-ticks">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
        </div>
      )}
      {note && <div className="lg-note">{note}</div>}
      {lines.length > 0 && (
        <ul className="lg-lines">
          {lines.map(({ label, color, width, dot }) => (
            <li key={label}>
              <svg width="22" height="10" aria-hidden>
                <line x1="0" x2="22" y1="5" y2="5" stroke={`rgb(${color})`} strokeWidth={width} />
                {dot && <circle cx="11" cy="5" r="3" fill="#fff" stroke={`rgb(${color})`} strokeWidth="1.5" />}
              </svg>
              {label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
