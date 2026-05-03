// One row in a B08201 long-format parquet.
//
// `release` and `geo_level` are stripped from per-file parquets (constant
// per file) and re-derived in the loader. `hh_size` and `n_vehicles` use
// -1 as the sentinel for "any" (the marginal totals from the cross-tab).
export interface B08201Row extends Record<string, unknown> {
  year: number
  geoid: string
  name: string
  hh_size: number       // -1 = any, 1, 2, 3, 4 (=4+)
  n_vehicles: number    // -1 = any, 0, 1, 2, 3, 4 (=4+)
  estimate: number
  moe: number | null
}

export type Release = '1Y' | '5Y'
export type GeoLevel = 'state' | 'county' | 'place' | 'cousub'

export const VEHICLE_LABELS: Record<number, string> = {
  0: 'No vehicle',
  1: '1 vehicle',
  2: '2 vehicles',
  3: '3 vehicles',
  4: '4+ vehicles',
}

export const VEHICLE_COLORS: Record<number, string> = {
  0: '#6ec0ff',  // car-free → cool blue
  1: '#7fcf80',  // green
  2: '#f2c14e',  // yellow
  3: '#f28d4e',  // orange
  4: '#d96a6a',  // red
}

// One row in a B01003 long-format parquet (for per-capita join).
export interface B01003Row extends Record<string, unknown> {
  year: number
  geoid: string
  name: string
  population: number
  moe: number | null
}

/** Sum-of-N × households-with-N-vehicles, treating "4+" as 4 (slight undercount). */
export function totalVehiclesFromBuckets(byVehicleCount: Record<number, number>): number {
  return (
    1 * (byVehicleCount[1] ?? 0) +
    2 * (byVehicleCount[2] ?? 0) +
    3 * (byVehicleCount[3] ?? 0) +
    4 * (byVehicleCount[4] ?? 0)
  )
}
