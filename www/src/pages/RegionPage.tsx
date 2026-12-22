import { useMemo } from 'react'
import { CounterGrid, CounterRange, fmt, jan1, standardPresets, useCounterRange } from '../components/CounterGrid'
import {
  KIND_LABEL, ancestors, jurisTitle, kindOf, seatsFor, useElecteds, useJuris, useJurisByPath,
  type ElectedsFile, type JurisFile,
} from '../lib/electeds'
import { Link } from '../lib/route'
import DistrictBank from '../components/DistrictBank'
import CrashSection from '../components/CrashSection'
import TransitSection from '../components/TransitSection'
import { useCrashShare } from '../lib/crashes'
import { Crumbs, FocusMap, Loading, NotFound, SeatList, useDocTitle } from './shared'

/** `/nj/…`: one jurisdiction (state, county, muni, ward, district). */
export default function RegionPage({ path }: { path: string }) {
  const jf = useJuris()
  const el = useElecteds()
  const byPath = useJurisByPath(jf)
  if (!jf) return <Loading />
  const key = byPath.get(path.replace(/\/+$/, ''))
  if (!key) return <NotFound what="region" />
  return <RegionView key={key} jkey={key} jf={jf} el={el} />
}

const SUB_LABEL: Record<string, string> = {
  county: 'Counties',
  muni: 'Municipalities',
  ward: 'Wards',
  cocom: 'Commissioner districts',
  cd: 'Congressional districts',
  ld: 'Legislative districts',
}

function RegionView({ jkey, jf, el }: { jkey: string; jf: JurisFile; el: ElectedsFile | null }) {
  const juris = jf.juris
  const j = juris[jkey]
  const kind = kindOf(jkey)
  const chain = ancestors(juris, jkey).reverse()
  const range = useCounterRange(jan1())
  const crashes = useCrashShare(jkey)
  const seats = seatsFor(el, jkey)

  // Who else represents this place: containing regions, then the districts
  // its housing falls in (with the share, where it's split).
  const also = useMemo(() => {
    const keys = [...chain.slice(0, -1).reverse(), ...Object.keys(j.in ?? {})]
    return keys.map((k) => ({ key: k, share: j.in?.[k], seats: seatsFor(el, k) }))
      .filter((a) => a.seats.length)
  }, [chain, j, el])

  // Sub-regions: children by `parent`; for districts, the munis they cover.
  const subs = useMemo(() => {
    const groups: Record<string, [string, number | undefined][]> = {}
    for (const [k, v] of Object.entries(juris)) {
      if (v.parent === jkey) (groups[kindOf(k)] ??= []).push([k, undefined])
      const share = v.in?.[jkey]
      if (share !== undefined && kindOf(k) === 'muni') (groups.muni ??= []).push([k, share])
    }
    for (const g of Object.values(groups)) {
      g.sort((a, b) => juris[a[0]].name.localeCompare(juris[b[0]].name, 'en', { numeric: true }))
    }
    return groups
  }, [juris, jkey])

  useDocTitle(`What cars cost ${jurisTitle(juris, jkey)}`)
  const approx = j.tracts ? `apportioned from ${j.tracts} tracts by 2020 housing units` : undefined
  return (
    <>
      <section className="page-head">
        <Crumbs chain={chain} juris={juris} />
        <h2>{jurisTitle(juris, jkey)}</h2>
        <div className="page-sub">
          {KIND_LABEL[kind]}{j.type ? ` (${j.type})` : ''}
          {' · '}{fmt(j.pop)} people · {fmt(j.hh)} households · {fmt(j.veh)} household vehicles
          {' · '}{fmt(100 * j.cf / Math.max(1, j.hh), 1)}% of households car-free
        </div>
      </section>
      <section>
        <FocusMap jkey={jkey} jf={jf} />
      </section>
      <TransitSection jkey={jkey} jf={jf} />
      <CrashSection jkey={jkey} jf={jf} />
      <section>
        <div className="counters">
          <div className="counters-head">
            <strong>What cars cost {jurisTitle(juris, jkey)}</strong>
            <CounterRange range={range} presets={standardPresets()} />
          </div>
          <CounterGrid stats={{ households: j.hh, vehicles: j.veh, carFree: j.cf, year: jf.year, approx, crashes }} range={range} />
        </div>
      </section>
      {(kind === 'ld' || kind === 'cd') && <DistrictBank kind={kind} jf={jf} el={el} district={jkey} />}
      <section className="officials">
        <h2>Elected officials</h2>
        {seats.length
          ? <SeatList seats={seats} />
          : <p className="muted">None recorded for this {KIND_LABEL[kind].toLowerCase()} yet.</p>}
        {also.length > 0 && <h3>Also represented by</h3>}
        {also.map(({ key, share, seats }) => (
          <div key={key} className="also">
            <div className="also-head">
              <Link href={juris[key].path}>{jurisTitle(juris, key)}</Link>
              {share !== undefined && share < 0.995 && (
                <span className="muted"> · {fmt(100 * share, 0)}% of this {KIND_LABEL[kind].toLowerCase()}'s homes</span>
              )}
            </div>
            <SeatList seats={seats} />
          </div>
        ))}
        <p className="muted coverage">
          Coverage so far: Congress, the governor and the state legislature; county commissioners, executives and
          sheriffs statewide; mayors and councils in Hudson County only. <Link href="/sources">Sources</Link>.
        </p>
      </section>
      {Object.keys(subs).length > 0 && (
        <section className="subregions">
          {Object.entries(subs).map(([k, list]) => (
            <div key={k}>
              <h3>{SUB_LABEL[k] ?? k}</h3>
              <ul className="sub-list">
                {list.map(([sk, share]) => (
                  <li key={sk}>
                    <Link href={juris[sk].path}>{kindOf(sk) === 'ward' ? juris[sk].name.replace(/^.* Ward /, 'Ward ') : juris[sk].name}</Link>
                    {share !== undefined && share < 0.995 && <span className="muted"> ({fmt(100 * share, 0)}% of its homes)</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
