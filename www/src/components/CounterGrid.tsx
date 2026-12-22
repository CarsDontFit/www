import { useEffect, useState } from 'react'
import { useUrlState } from 'use-prms'
import { COUNTERS, dateMs, yearsBetween } from '../lib/counters'
import { sinceParam, untilParam } from '../lib/params'
import type { CrashShare } from '../lib/crashes'

export interface CounterStats {
  households: number
  vehicles: number
  carFree: number
  /** ACS 5-year vintage. */
  year: number
  /** e.g. "apportioned from 22 tracts by 2020 housing units". */
  approx?: string
  crashes?: CrashShare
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
  /** First day after the range, `YYYY-MM-DD`; absent = now (ticking). */
  until?: string
  /** Completes "What …'s constituents have spent on cars": " since he took office in 2016". */
  phrase?: string
}

/** `?until=now`: open-ended, where the page's default range has an end. */
const NOW = 'now'

/**
 * The counters' date range: `?since` (default `defaults.since`) → `?until`
 * (default `defaults.until`, else now, ticking). Presets are fixed or
 * open-ended ranges; "custom" exposes date inputs.
 */
export function useCounterRange(defaults: string | { since: string; until?: string }) {
  const { since: defaultSince, until: defaultUntil } = typeof defaults === 'string' ? { since: defaults } : defaults
  const [since, setSinceParam] = useUrlState('since', sinceParam)
  const [untilRaw, setUntilParam] = useUrlState('until', untilParam)
  const now = useNow()
  const effectiveSince = since || defaultSince
  const effectiveUntil = untilRaw === NOW ? undefined : untilRaw || defaultUntil
  const startMs = dateMs(effectiveSince)
  const endMs = effectiveUntil ? dateMs(effectiveUntil) : now
  return {
    since, defaultSince, defaultUntil, effectiveSince, effectiveUntil,
    /** Only what the URL sets: '' = the default. */
    until: untilRaw === NOW ? '' : untilRaw,
    setSince: (v: string) => setSinceParam(v === defaultSince ? '' : v),
    /** `undefined` (or '') = now. */
    setUntil: (v: string | undefined) => setUntilParam(
      (v || undefined) === defaultUntil ? '' : v || (defaultUntil ? NOW : ''),
    ),
    years: yearsBetween(startMs, endMs),
  }
}

export type CounterRangeState = ReturnType<typeof useCounterRange>

export function matchPreset(range: CounterRangeState, presets: RangePreset[]): RangePreset | undefined {
  return presets.find((p) => p.since === range.effectiveSince && p.until === range.effectiveUntil)
}

export function CounterRange({ range, presets }: { range: CounterRangeState; presets: RangePreset[] }) {
  const { setSince, setUntil, effectiveSince, effectiveUntil } = range
  const preset = matchPreset(range, presets)?.key ?? 'custom'
  const [custom, setCustom] = useState(preset === 'custom')
  const onPreset = (key: string) => {
    setCustom(key === 'custom')
    const p = presets.find((p) => p.key === key)
    if (p) {
      setSince(p.since)
      setUntil(p.until)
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
          <input type="date" value={effectiveSince} max={effectiveUntil} onChange={(e) => setSince(e.target.value)} />
          <span>→</span>
          <input type="date" value={effectiveUntil ?? ''} min={effectiveSince} onChange={(e) => setUntil(e.target.value)} />
          {!effectiveUntil && <span className="asof">now</span>}
        </>
      )}
    </span>
  )
}

const SECONDS_PER_YEAR = 365.2425 * 86400

/**
 * A counter's value. One that gains less than a whole unit a second would look
 * stuck, so it gets hundredths; faster ones, and a fixed range (`live` false),
 * don't need them.
 */
function CounterValue({ value, perYear, live, prefix, suffix }: {
  value: number
  perYear: number
  live: boolean
  prefix?: string
  suffix?: string
}) {
  const [whole, frac] = fmt(value, live && perYear < SECONDS_PER_YEAR ? 2 : 0).split('.')
  return (
    <div className="value">
      {prefix}{whole}{frac && <span className="frac">.{frac}</span>}{suffix}
    </div>
  )
}

/** Running totals: each counter = vehicles × per-vehicle annual rate × years. */
export function CounterGrid({ stats, range }: { stats: CounterStats; range: CounterRangeState }) {
  const { years, effectiveUntil: until } = range
  return (
    <>
      <div className="counter-grid">
        {COUNTERS.map((c) => {
          const local = c.local?.(stats)
          const perYear = local?.perYear ?? stats.vehicles * c.perVehicle
          return (
            <div key={c.key} className="counter">
              <CounterValue value={perYear * years} perYear={perYear} live={!until} prefix={c.prefix} suffix={c.suffix} />
              <div className="label">{c.label}</div>
              <div className="rate">
                ≈ {c.prefix}{fmtBig(perYear)}{c.suffix}/yr · {local?.basis ?? c.basis}
                {(local?.sources ?? c.sources).map((src) => (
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
        Counters = annual figure × {fmt(years, 2)} years elapsed; annual figures are vehicles × a
        per-vehicle rate (vehicle count held at the {stats.year} estimate across the whole range)
        {stats.crashes ? ', except vehicles totaled, which uses crashes here' : ''}.
      </div>
    </>
  )
}

export function jan1(now = Date.now()): string {
  return `${new Date(now).getFullYear()}-01-01`
}

/** `YYYY-MM-DD`, local. */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Ranges any page offers: this year so far, the last 12 months, last year, since 2020. */
export function standardPresets(now = Date.now()): RangePreset[] {
  const d = new Date(now)
  const y = d.getFullYear()
  const yearAgo = ymd(new Date(y - 1, d.getMonth(), d.getDate()))
  return [
    { key: 'ytd', label: `${y} so far`, since: `${y}-01-01`, phrase: ` so far in ${y}` },
    { key: '12m', label: 'Last 12 months', since: yearAgo, phrase: ' in the last 12 months' },
    { key: 'last', label: `${y - 1}`, since: `${y - 1}-01-01`, until: `${y}-01-01`, phrase: ` in ${y - 1}` },
    { key: '2020', label: 'Since 2020', since: '2020-01-01', phrase: ' since 2020' },
  ]
}
