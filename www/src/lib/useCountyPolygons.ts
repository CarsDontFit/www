import { useEffect, useState } from 'react'
import { feature } from 'topojson-client'
import type { FeatureCollection, Feature, Geometry } from 'geojson'

// Topology shape we expect from us-atlas counties-10m.json
interface UsAtlasTopology {
  type: 'Topology'
  objects: {
    counties: { type: 'GeometryCollection'; geometries: unknown[] }
    states: { type: 'GeometryCollection'; geometries: unknown[] }
    nation: { type: 'GeometryCollection'; geometries: unknown[] }
  }
  arcs: number[][][]
  bbox?: number[]
  transform?: { scale: [number, number]; translate: [number, number] }
}

export interface CountyFeature extends Feature<Geometry, { name: string }> {
  id: string  // 5-char GEOID = state(2) + county(3)
}

export interface CountyPolygons {
  counties: CountyFeature[] | null
  states: Feature<Geometry>[] | null
  loading: boolean
  error: string | null
}

let cache: { counties: CountyFeature[]; states: Feature<Geometry>[] } | null = null
let inflight: Promise<{ counties: CountyFeature[]; states: Feature<Geometry>[] }> | null = null

async function fetchAndDecode() {
  const res = await fetch('/data/counties-10m.json')
  if (!res.ok) throw new Error(`counties-10m.json: ${res.status}`)
  const topo = (await res.json()) as UsAtlasTopology
  // topojson-client `feature` returns a FeatureCollection when given a
  // GeometryCollection.
  const countiesFc = feature(topo as never, topo.objects.counties as never) as FeatureCollection<Geometry, { name: string }>
  const statesFc = feature(topo as never, topo.objects.states as never) as FeatureCollection<Geometry>
  // Pad numeric ids to 5-char GEOIDs (us-atlas uses raw integers).
  const counties = countiesFc.features.map((f) => ({
    ...f,
    id: String(f.id ?? '').padStart(5, '0'),
  })) as CountyFeature[]
  return { counties, states: statesFc.features }
}

/** Lazily load and cache the us-atlas counties-10m polygons. */
export function useCountyPolygons(enabled: boolean): CountyPolygons {
  const [counties, setCounties] = useState<CountyFeature[] | null>(cache?.counties ?? null)
  const [states, setStates] = useState<Feature<Geometry>[] | null>(cache?.states ?? null)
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
        setStates(result.states)
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'unknown')
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [enabled])

  return { counties, states, loading, error }
}
