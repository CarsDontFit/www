/**
 * The choropleth ramp, shared by the map and the page sketches: red→green
 * (RdYlGn). Green is the project's "good" end — fewer household vehicles —
 * so high car-free maps green, while high 4+veh / vehicles-per-person map red.
 */
export const COLOR_RAMP: readonly [number, number, number][] = [
  [215,  48,  39],  // red
  [252, 141,  89],  // orange
  [254, 224, 139],  // pale yellow
  [217, 239, 139],  // pale yellow-green
  [145, 207,  96],  // yellow-green
  [ 26, 152,  80],  // green
]

/** Map a value onto COLOR_RAMP → RGBA. `stops`: the (ascending) values its colors stand for. */
export function colorFor(value: number, stops: number[], greenHigh: boolean): [number, number, number, number] {
  const n = stops.length - 1
  let k = 0
  while (k < n - 1 && value >= stops[k + 1]) k++
  const within = (value - stops[k]) / (stops[k + 1] - stops[k])
  let t = Math.max(0, Math.min(1, (k + within) / n))
  if (!greenHigh) t = 1 - t
  const seg = t * (COLOR_RAMP.length - 1)
  const i = Math.min(COLOR_RAMP.length - 2, Math.floor(seg))
  const f = seg - i
  const [r1, g1, b1] = COLOR_RAMP[i]
  const [r2, g2, b2] = COLOR_RAMP[i + 1]
  return [
    Math.round(r1 + (r2 - r1) * f),
    Math.round(g1 + (g2 - g1) * f),
    Math.round(b1 + (b2 - b1) * f),
    255,
  ]
}

/** `COLOR_RAMP.length` stops spread evenly over [lo, hi]. */
export function evenStops(lo: number, hi: number): number[] {
  return COLOR_RAMP.map((_, i) => lo + (hi - lo) * i / (COLOR_RAMP.length - 1))
}
