import { useEffect, useState } from 'react'
import { useUrlState } from 'use-prms'
import { COUNTERS, dateMs, yearsBetween } from '../lib/counters'
import { sinceParam, untilParam } from '../lib/params'

export interface CounterStats {
  households: number
  vehicles: number
  carFree: number
  /** ACS 5-year vintage. */
  year: number
  /** e.g. "apportioned from 22 tracts by 2020 housing units". */
  approx?: string
}

export function fmt(v: number, digits = 0): string {
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function fmtBig(v: number): string {
  if (v >= 1e9) return `${fmt(v / 1e9, 2)}B`
  if (v >= 1e6) return `${fmt(v / 1e6, 1)}M`
  if (v >= 1e3) return `${fmt(v / 1e3, 0)}K`
  return fmt(v)
}

/** `Date.now()`, re-rendered every `ms`. */
export function useNow(ms = 100): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [ms])
  return now
}

export interface RangePreset {
  key: string
  label: string
  /** `YYYY-MM-DD`. */
  since: string
}

/**
 * The counters' date range: `?since` (default `defaultSince`) → `?until`
 * (default now, ticking). Presets are open-ended ranges; "custom" exposes
 * date inputs.
 */
export function useCounterRange(defaultSince: string) {
  const [since, setSince] = useUrlState('since', sinceParam)
  const [until, setUntil] = useUrlState('until', untilParam)
  const now = useNow()
  const startMs = dateMs(since || defaultSince)
  const endMs = until ? dateMs(until) : now
  return {
    since, until, setSince, setUntil, defaultSince,
    effectiveSince: since || defaultSince,
    years: yearsBetween(startMs, endMs),
  }
}

export type CounterRangeState = ReturnType<typeof useCounterRange>

export function CounterRange({ range, presets }: { range: CounterRangeState; presets: RangePreset[] }) {
  const { since, until, setSince, setUntil, defaultSince, effectiveSince } = range
  const preset = !until ? presets.find((p) => p.since === effectiveSince)?.key ?? 'custom' : 'custom'
  const [custom, setCustom] = useState(preset === 'custom')
  const onPreset = (key: string) => {
    setCustom(key === 'custom')
    const p = presets.find((p) => p.key === key)
    if (p) {
      setSince(p.since === defaultSince ? '' : p.since)
      setUntil('')
    }
  }
  return (
    <span className="range">
      <select value={custom ? 'custom' : preset} onChange={(e) => onPreset(e.target.value)}>
        {presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        <option value="custom">Custom range…</option>
      </select>
      {(custom || preset === 'custom') && (
        <>
          <input type="date" value={effectiveSince} max={until || undefined} onChange={(e) => setSince(e.target.value === defaultSince ? '' : e.target.value)} />
          <span>→</span>
          <input type="date" value={until} min={since || defaultSince} onChange={(e) => setUntil(e.target.value)} />
          {!until && <span className="asof">now</span>}
        </>
      )}
    </span>
  )
}

/** Totals under this show hundredths while they tick. */
const FRACTION_BELOW = 1e8

/**
 * A counter's value. Small running totals tick too slowly in whole units to
 * look alive, so they get hundredths; a fixed range (`live` false) doesn't
 * tick, and big totals move fast enough (and are long enough) without.
 */
function CounterValue({ value, live, prefix, suffix }: { value: number; live: boolean; prefix?: string; suffix?: string }) {
  const [whole, frac] = fmt(value, live && value < FRACTION_BELOW ? 2 : 0).split('.')
  return (
    <div className="value">
      {prefix}{whole}{frac && <span className="frac">.{frac}</span>}{suffix}
    </div>
  )
}

/** Running totals: each counter = vehicles × per-vehicle annual rate × years. */
export function CounterGrid({ stats, range }: { stats: CounterStats; range: CounterRangeState }) {
  const { years, until } = range
  return (
    <>
      <div className="counter-grid">
        {COUNTERS.map((c) => {
          const perYear = stats.vehicles * c.perVehicle
          return (
            <div key={c.key} className="counter">
              <CounterValue value={perYear * years} live={!until} prefix={c.prefix} suffix={c.suffix} />
              <div className="label">{c.label}</div>
              <div className="rate">
                ≈ {c.prefix}{fmtBig(perYear)}{c.suffix}/yr · {c.basis}
                {c.sources.map((src) => (
                  <span key={src.url}> · <a href={src.url} target="_blank" rel="noreferrer">{src.label}</a></span>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <div className="counter-basis">
        {fmt(stats.vehicles)} household vehicles across {fmt(stats.households)} households
        ({fmt(100 * stats.carFree / stats.households, 1)}% car-free) — ACS 5-year {stats.year}
        {stats.approx ? `, ${stats.approx}` : ''}.
        Counters = vehicles × per-vehicle rate × {fmt(years, 2)} years elapsed (vehicle count held at
        the {stats.year} estimate across the whole range).
      </div>
    </>
  )
}

export function jan1(now = Date.now()): string {
  return `${new Date(now).getFullYear()}-01-01`
}

export function standardPresets(now = Date.now()): RangePreset[] {
  const y = new Date(now).getFullYear()
  return [
    { key: 'ytd', label: `${y} year to date`, since: `${y}-01-01` },
    { key: '2020', label: 'Since 2020', since: '2020-01-01' },
  ]
}
