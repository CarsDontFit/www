/** Time in office, and when a seat is next on the ballot. */
import { roleStatus, type Role } from './juris'

export function fmtDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function fmtMonth(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { year: 'numeric', month: 'short' })
}

/**
 * The next regular election for offices that all come up together. County and
 * municipal terms are staggered and set locally, so they're left out rather
 * than guessed at.
 */
const NEXT_ELECTION: Record<string, string> = {
  'State Senator': '2027-11-02',        // terms end 2028-01-11
  'Assembly Member': '2027-11-02',      // terms end 2028-01-11
  'U.S. Representative': '2028-11-07',  // terms end 2029-01-03
  'Governor': '2029-11-06',             // terms end 2030-01-15
  'Lieutenant Governor': '2029-11-06',
}

/** U.S. senators' six-year terms don't end together. */
const NEXT_SENATE_ELECTION: Record<string, string> = {
  'andy-kim': '2030-11-05',       // term ends 2031-01-03
  'cory-a-booker': '2032-11-02',  // term ends 2033-01-03
}

/** When the seat is next on the ballot: for someone staying on, or about to start. */
export function nextElection(slug: string, r: Role): string | undefined {
  if (r.until || roleStatus(r) === 'past') return undefined
  return r.office === 'U.S. Senator' ? NEXT_SENATE_ELECTION[slug] : NEXT_ELECTION[r.office]
}

/** Time since `since`: "10 yrs", "1 yr", "7 mos". */
export function tenure(since: string, today = new Date().toISOString().slice(0, 10)): string {
  const [y0, m0, d0] = since.split('-').map(Number)
  const [y1, m1, d1] = today.split('-').map(Number)
  const months = (y1 - y0) * 12 + m1 - m0 - (d1 < d0 ? 1 : 0)
  if (months < 1) return 'under a month'
  const [n, unit] = months < 12 ? [months, 'mo'] : [Math.floor(months / 12), 'yr']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

/** A seat's term in a few words: "10 yrs in office · up Nov 2027". */
export function termShort(slug: string, r: Role): string {
  if (roleStatus(r) === 'upcoming') return `takes office ${fmtDate(r.since!)}`
  const next = nextElection(slug, r)
  return [
    r.since && `${tenure(r.since)} in office`,
    r.until ? `leaves ${fmtMonth(r.until)}` : next && `up ${fmtMonth(next)}`,
  ].filter(Boolean).join(' · ')
}

/** The general election in November of `year`: the Tuesday after the first Monday. */
export function generalElection(year: number): string {
  const nov1 = new Date(year, 10, 1).getDay()
  const day = 2 + ((8 - nov1) % 7)
  return `${year}-11-${String(day).padStart(2, '0')}`
}

/** When someone starting a regular term on `since` (in January or February) was elected. */
export function electedOn(since: string): string | undefined {
  const [y, m] = since.split('-').map(Number)
  return m <= 2 ? generalElection(y - 1) : undefined
}
