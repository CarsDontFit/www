import { useCrashes } from '../lib/crashes'
import { bboxOf } from '../lib/geo'
import { kindOf, type JurisFile } from '../lib/juris'
import { useFocus } from '../pages/shared'
import { fmt } from './CounterGrid'

const { log2, max, round } = Math

/** crashes.hccs.dev's map, framing `bbox` in about `width` pixels (its `llz`: lat, lon, zoom). */
export function crashMapUrl(bbox: [number, number, number, number] | undefined, width = 900): string {
  if (!bbox) return 'https://crashes.hccs.dev/map'
  const [x0, y0, x1, y1] = bbox
  const span = max(x1 - x0, (y1 - y0) * 1.3, 0.005)
  const zoom = round(log2(width * 360 / (256 * span)) * 10) / 10
  return `https://crashes.hccs.dev/map?llz=${((y0 + y1) / 2).toFixed(4)}+${((x0 + x1) / 2).toFixed(4)}+${zoom}`
}

/** "1.3" for small numbers, "15" for bigger ones. */
const num = (v: number) => fmt(v, v > 0 && v < 10 ? 1 : 0)

/** Crashes in a place a year, from police reports, with NJ's per-resident rates beside them. */
export default function CrashSection({ jkey, jf, mapShown }: { jkey: string; jf: JurisFile; mapShown?: boolean }) {
  const file = useCrashes()
  const { feature } = useFocus(jkey)
  const here = file?.juris[jkey]
  const nj = file?.juris['state:34']
  if (!file || !here || !nj) return null
  const isState = kindOf(jkey) === 'state'
  const pop = jf.juris[jkey].pop
  const njPop = jf.juris['state:34'].pop
  const per100k = (v: number, p: number) => {
    const r = 1e5 * v / p
    return `${fmt(r, r < 100 ? 1 : 0)} per 100K residents`
  }
  const [y0, y1] = file.years
  const tiles = [
    { v: num(here.n), label: 'crashes a year', nj: per100k(nj.n, njPop), rate: per100k(here.n, pop) },
    { v: num(here.k), label: 'people killed a year', nj: per100k(nj.k, njPop), rate: per100k(here.k, pop) },
    { v: num(here.si), label: 'seriously injured a year', nj: per100k(nj.si, njPop), rate: per100k(here.si, pop) },
    { v: num(here.pk + here.bk), label: 'people walking or biking killed a year', nj: per100k(nj.pk + nj.bk, njPop), rate: per100k(here.pk + here.bk, pop) },
  ]
  return (
    <section className="transit crashes">
      <h2>Crashes here</h2>
      <div className="transit-tiles">
        {tiles.map(({ v, label, nj, rate }) => (
          <div key={label} className="tile">
            <div className="tile-v">{v}</div>
            <div className="tile-l">{label}</div>
            <div className="tile-nj">{rate}{!isState && <> · NJ: {nj}</>}</div>
          </div>
        ))}
      </div>
      <p className="muted">
        Yearly averages, {y0}–{y1}, from police crash reports (NJDOT, cleaned by the
        {' '}<a href="https://crashes.hccs.dev" target="_blank" rel="noreferrer">NJ crashes project</a>). They count
        crashes inside the area, including on highways through it; towns split between districts are divided by where
        people live.{kindOf(jkey) === 'ward' && <> A ward’s figures are its town’s, split by where the town’s crashes were; those without a usable location are spread in proportion.</>}{!mapShown && <> <a href={crashMapUrl(feature ? bboxOf(feature) : undefined)} target="_blank" rel="noreferrer">Map of every crash here</a>.</>}
      </p>
    </section>
  )
}
