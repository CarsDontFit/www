import type { B08201Row } from './types'

/**
 * Pick the top-level cells (any HH size, specific vehicle count) and pivot
 * into one row per (geoid, year) with columns 0..4 = households-with-N-vehicles.
 */
export function topLevelByGeoYear(rows: B08201Row[]): {
  geoid: string
  name: string
  year: number
  total: number
  byVehicleCount: Record<number, number>
}[] {
  const m = new Map<string, {
    geoid: string
    name: string
    year: number
    total: number
    byVehicleCount: Record<number, number>
  }>()
  for (const r of rows) {
    if (r.hh_size !== -1) continue
    const k = `${r.geoid}|${r.year}`
    if (!m.has(k)) {
      m.set(k, {
        geoid: r.geoid,
        name: r.name,
        year: r.year,
        total: 0,
        byVehicleCount: {},
      })
    }
    const entry = m.get(k)!
    if (r.n_vehicles === -1) entry.total = r.estimate
    else entry.byVehicleCount[r.n_vehicles] = r.estimate
  }
  return [...m.values()]
}

/**
 * Filter rows to a Hudson County, NJ municipality subset by GEOID prefix.
 * GEOID structure for cousub: state(2) + county(3) + cousub(5) = 10 chars.
 * NJ = 34, Hudson = 017 → prefix 34017.
 */
export function filterHudsonCousub(rows: B08201Row[]): B08201Row[] {
  return rows.filter((r) => r.geoid.startsWith('34017'))
}

/** Strip "city, Hudson County, New Jersey" / "township, Hudson County, …" suffixes. */
export function shortMuniName(name: string): string {
  return name.replace(/\s*(city|town|township|borough|village|CDP),\s*Hudson County,\s*New Jersey\s*$/i, '')
}
