import { useState } from 'react'
import { fmtDate } from '../lib/terms'
import { useJson } from '../lib/useJson'

type DayKey = 'weekday' | 'saturday' | 'sunday'
const DAYS: { key: DayKey; label: string }[] = [
  { key: 'weekday', label: 'Weekday' },
  { key: 'saturday', label: 'Saturday' },
  { key: 'sunday', label: 'Sunday' },
]

interface Direction {
  /** Terminals, most trains' first. */
  to: string[]
  /** Departures, minutes after midnight (≥ 1440: after the next midnight). */
  t: number[]
  /** Each departure's terminal (index into `to`); absent when there's one. */
  e?: number[]
  /** Median minutes to `to[0]`. */
  mins: number
}

interface RailTimesFile {
  days: Record<DayKey, string>
  stations: Record<string, { lines: string[]; days: Partial<Record<DayKey, Direction[]>> }>
}

/** Service hours shown in the bars: 4am to 3am. */
const H0 = 4
const H1 = 27

/** 262 → "4:22a"; 1518 → "1:18a". */
function clock(m: number): string {
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')}${h < 12 ? 'a' : 'p'}`
}

const hourLabel = (h: number) => `${h % 12 || 12}${h % 24 < 12 ? 'a' : 'p'}`

const dur = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60 ? `${m % 60} min` : ''}`.trim())

/** Trains per hour, as a strip of bars. */
function HourBars({ t }: { t: number[] }) {
  const n = Array.from({ length: H1 - H0 }, () => 0)
  for (const m of t) {
    const h = Math.floor(m / 60)
    if (h >= H0 && h < H1) n[h - H0]++
  }
  const top = Math.max(...n, 1)
  return (
    <span className="hour-bars" aria-hidden>
      <span className="bars">
        {n.map((c, i) => <span key={i} style={{ height: `${c ? 15 + 85 * c / top : 0}%` }} />)}
      </span>
      <span className="axis">
        {[6, 12, 18, 24].map((h) => <span key={h} style={{ left: `${100 * (h - H0) / (H1 - H0)}%` }}>{hourLabel(h)}</span>)}
      </span>
    </span>
  )
}

/** Letters marking trains to other terminals: "Jersey Ave." → "J". */
function marks(to: string[]): string[] {
  const used = new Set<string>()
  return to.map((name, i) => {
    if (i === 0) return ''
    const c = [...name.toUpperCase()].find((ch) => /[A-Z]/.test(ch) && !used.has(ch)) ?? String(i)
    used.add(c)
    return c
  })
}

/** Departures by hour, like a printed stop timetable. */
function Timetable({ d }: { d: Direction }) {
  const mk = marks(d.to)
  const rows = new Map<number, { m: number; mark: string }[]>()
  d.t.forEach((m, i) => {
    const h = Math.floor(m / 60)
    rows.set(h, [...rows.get(h) ?? [], { m: m % 60, mark: mk[d.e?.[i] ?? 0] }])
  })
  return (
    <div className="timetable">
      <table>
        <tbody>
          {[...rows].map(([h, ms]) => (
            <tr key={h}>
              <th>{hourLabel(h)}</th>
              <td>{ms.map(({ m, mark }, i) => <span key={i}>{String(m).padStart(2, '0')}{mark && <sup>{mark}</sup>}</span>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.to.length > 1 && (
        <div className="muted small">
          {d.to.slice(1).map((name, i) => <span key={name}>{i > 0 && ' · '}<sup>{mk[i + 1]}</sup> ends at {name}</span>)}
        </div>
      )}
    </div>
  )
}

function StationTimes({ name, info, day }: { name: string; info: RailTimesFile['stations'][string]; day: DayKey }) {
  const [open, setOpen] = useState(false)
  const dirs = info.days[day] ?? []
  return (
    <div className="station-times">
      <div className="st-head">
        <strong>{name}</strong> <span className="muted">{info.lines.join(', ')}</span>
        {dirs.length > 0 && (
          <button type="button" className="link-button" onClick={() => setOpen(!open)}>
            {open ? 'Hide timetable' : 'Timetable'}
          </button>
        )}
      </div>
      {dirs.length === 0 && <div className="muted small">No trains.</div>}
      <div className={`st-dirs ${open ? 'open' : ''}`}>
        {dirs.map((d) => (
          <div key={d.to[0]} className="st-dir">
            <div className="st-sum">
              <span className="st-to">→ {d.to[0]}</span>
              <span className="muted">
                {d.t.length} train{d.t.length === 1 ? '' : 's'} · {clock(d.t[0])}–{clock(d.t[d.t.length - 1])} · {dur(d.mins)}
              </span>
            </div>
            <HourBars t={d.t} />
            {open && <Timetable d={d} />}
          </div>
        ))}
      </div>
    </div>
  )
}

/** NJ TRANSIT train times at some stations: per direction, how many, when, and how long the ride. */
export default function RailTimes({ names }: { names: string[] }) {
  const file = useJson<RailTimesFile>(names.length ? '/data/rail_times_34.json' : '')
  const [day, setDay] = useState<DayKey>('weekday')
  const shown = file ? names.filter((n) => file.stations[n]) : []
  if (!file || !shown.length) return null
  return (
    <div className="rail-times">
      <div className="rt-days" role="radiogroup" aria-label="Day">
        {DAYS.map(({ key, label }) => (
          <button key={key} type="button" role="radio" aria-checked={day === key} className={day === key ? 'active' : ''} onClick={() => setDay(key)}>
            {label}
          </button>
        ))}
        <span className="muted small">NJ TRANSIT’s schedule for {fmtDate(file.days[day])}</span>
      </div>
      {shown.map((n) => <StationTimes key={n} name={n} info={file.stations[n]} day={day} />)}
    </div>
  )
}
