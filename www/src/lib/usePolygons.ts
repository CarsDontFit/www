import { useEffect, useState } from 'react'
import { feature, neighbors } from 'topojson-client'
import type { FeatureCollection, Feature, Geometry } from 'geojson'

interface TigerTopology {
  type: 'Topology'
  objects: Record<string, { type: 'GeometryCollection'; geometries: unknown[] }>
  arcs: number[][][]
  bbox?: [number, number, number, number]  // [minLon, minLat, maxLon, maxLat]
  transform?: { scale: [number, number]; translate: [number, number] }
}

export interface PolygonFeature extends Feature<Geometry, { GEOID?: string; NAME?: string; STATEFP?: string; ALAND?: number; MUNI?: string }> {
  id: string
}

export interface PolygonResult {
  features: PolygonFeature[] | null
  bbox: [number, number, number, number] | null  // minLon, minLat, maxLon, maxLat
  /** Features sharing a border with each, by index (small sets only). */
  adjacent: number[][] | null
  loading: boolean
  error: string | null
}

type CachedPolygons = Omit<PolygonResult, 'loading' | 'error' | 'features'> & { features: PolygonFeature[] }

/** Sets up to this size get `adjacent`: districts, not tracts. */
const ADJACENT_MAX = 100

const cache = new Map<string, CachedPolygons>()
const inflight = new Map<string, Promise<CachedPolygons>>()

function computeBounds(features: PolygonFeature[]): [number, number, number, number] | null {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords)) return
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lon = coords[0] as number
      const lat = coords[1] as number
      if (lon < minLon) minLon = lon
      if (lat < minLat) minLat = lat
      if (lon > maxLon) maxLon = lon
      if (lat > maxLat) maxLat = lat
      return
    }
    for (const c of coords) visit(c)
  }
  for (const f of features) {
    if (f.geometry && 'coordinates' in f.geometry) visit(f.geometry.coordinates)
  }
  if (!isFinite(minLon)) return null
  return [minLon, minLat, maxLon, maxLat]
}

async function fetchAndDecode(url: string): Promise<CachedPolygons> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const topo = (await res.json()) as TigerTopology
  const objName = Object.keys(topo.objects)[0]
  const obj = topo.objects[objName]
  const fc = feature(topo as never, obj as never) as unknown as FeatureCollection<
    Geometry,
    { GEOID?: string; NAME?: string; STATEFP?: string; ALAND?: number }
  >
  const features = fc.features.map((f) => ({
    ...f,
    id: String(f.id ?? f.properties?.GEOID ?? ''),
  })) as PolygonFeature[]
  const bbox = (topo.bbox && topo.bbox.length === 4 ? topo.bbox : null) ?? computeBounds(features)
  const adjacent = features.length <= ADJACENT_MAX ? neighbors(obj.geometries as never) : null
  return { features, bbox, adjacent }
}

/** Lazily fetch and cache simplified TIGER TopoJSON. Pass `''` to skip. */
export function usePolygons(url: string): PolygonResult {
  const initial = url ? cache.get(url) : undefined
  const [features, setFeatures] = useState<PolygonFeature[] | null>(initial?.features ?? null)
  const [bbox, setBbox] = useState<[number, number, number, number] | null>(initial?.bbox ?? null)
  const [adjacent, setAdjacent] = useState<number[][] | null>(initial?.adjacent ?? null)
  const [loading, setLoading] = useState(Boolean(url) && !cache.has(url))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!url) {
      setFeatures(null); setBbox(null); setAdjacent(null); setLoading(false); setError(null)
      return
    }
    const cached = cache.get(url)
    if (cached) {
      setFeatures(cached.features); setBbox(cached.bbox); setAdjacent(cached.adjacent); setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    let p = inflight.get(url)
    if (!p) {
      p = fetchAndDecode(url)
      inflight.set(url, p)
    }
    p.then((result) => {
      cache.set(url, result)
      inflight.delete(url)
      if (cancelled) return
      setFeatures(result.features); setBbox(result.bbox); setAdjacent(result.adjacent); setLoading(false)
    }).catch((e: unknown) => {
      inflight.delete(url)
      if (cancelled) return
      setError(e instanceof Error ? e.message : 'unknown')
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [url])

  return { features, bbox, adjacent, loading, error }
}
