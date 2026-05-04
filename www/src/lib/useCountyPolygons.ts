import { useEffect, useState } from 'react'
import { feature } from 'topojson-client'
import type { FeatureCollection, Feature, Geometry } from 'geojson'

// TopoJSON shape produced by `hhvs polygons` (mapshaper output).
interface TigerTopology {
  type: 'Topology'
  objects: Record<string, { type: 'GeometryCollection'; geometries: unknown[] }>
  arcs: number[][][]
  bbox?: number[]
  transform?: { scale: [number, number]; translate: [number, number] }
}

export interface CountyFeature extends Feature<Geometry, { GEOID?: string; NAME?: string; STATEFP?: string }> {
  id: string  // 5-char GEOID = state(2) + county(3)
}

export interface CountyPolygons {
  counties: CountyFeature[] | null
  loading: boolean
  error: string | null
}

let cache: { counties: CountyFeature[] } | null = null
let inflight: Promise<{ counties: CountyFeature[] }> | null = null

async function fetchAndDecode() {
  const res = await fetch('/data/county_2024.json')
  if (!res.ok) throw new Error(`county_2024.json: ${res.status}`)
  const topo = (await res.json()) as TigerTopology
  // mapshaper TopoJSON has one object named after the input file (e.g.
  // "tl_2024_us_county"). Pick the first/only object.
  const objName = Object.keys(topo.objects)[0]
  const obj = topo.objects[objName]
  const fc = feature(topo as never, obj as never) as FeatureCollection<Geometry, { GEOID?: string; NAME?: string; STATEFP?: string }>
  const counties = fc.features.map((f) => ({
    ...f,
    id: String(f.id ?? f.properties?.GEOID ?? ''),
  })) as CountyFeature[]
  return { counties }
}

/** Lazily load and cache the TIGER 2024 county polygons. */
export function useCountyPolygons(enabled: boolean): CountyPolygons {
  const [counties, setCounties] = useState<CountyFeature[] | null>(cache?.counties ?? null)
  const [loading, setLoading] = useState(enabled && !cache)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled || cache) return
    let cancelled = false
    setLoading(true)
    if (!inflight) inflight = fetchAndDecode()
    inflight
      .then((result) => {
        cache = result
        if (cancelled) return
        setCounties(result.counties)
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'unknown')
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [enabled])

  return { counties, loading, error }
}
