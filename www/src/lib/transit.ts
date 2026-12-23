import { useCallback, useMemo } from 'react'
import { useJson } from './useJson'

/** Transit near a region's homes (`hhvs transit`). Shares are 0..1. */
export interface Transit {
  /** Homes within ½ mile of a rail station. */
  rail: number
  /** The typical (median) home's distance to its nearest station, in miles. */
  railMi: number
  /** Homes within ¼ mile of a bus stop with weekday service. */
  bus: number
  /** Homes within ¼ mile of a stop with 4+ buses an hour at midday. */
  freq: number
  /** Midday buses an hour at the typical home's best stop; null = none nearby. */
  perHour: number | null
}

interface TransitFile {
  /** The service day described. */
  day: string
  cols: (keyof Transit)[]
  regions: Record<string, (number | null)[]>
}

/** Look up a region's transit by jurisdiction key (`ld:34018`) or tract GEOID. NJ only. */
/** `bgs`: also block groups (12-digit GEOIDs), from their own file. */
export function useTransit(enabled = true, bgs = false): (key: string) => Transit | undefined {
  const file = useJson<TransitFile>(enabled ? '/data/transit_34.json' : '')
  const bgFile = useJson<TransitFile>(enabled && bgs ? '/data/transit_bg_34.json' : '')
  return useCallback((key) => {
    const f = /^\d{12}$/.test(key) ? bgFile : file
    const row = f?.regions[key]
    return row && Object.fromEntries(f.cols.map((c, i) => [c, row[i]])) as unknown as Transit
  }, [file, bgFile])
}

export type RailKind = 'rail' | 'light' | 'metro'

export interface Station {
  name: string
  operator: string
  kind: RailKind
  at: [lon: number, lat: number]
  /** Trains on the service day, both directions. Absent for PATH and PATCO. */
  trips?: number
  /** Jurisdictions it's in (none outside NJ). */
  in: string[]
}

export interface RailFile {
  day: string
  stations: Station[]
  /** One shape per distinct run of stations. `trips`: the line's trains on the day, both directions (not PATH, PATCO). */
  lines: { kind: RailKind; name: string; trips?: number; path: [number, number][] }[]
}

export function useRail(enabled = true): RailFile | null {
  return useJson<RailFile>(enabled ? '/data/rail_34.json' : '')
}

export interface BusFile {
  day: string
  frequentPerHour: number
  /** Route shapes, fewest buses first: one per distinct run of stops. */
  lines: { route: string; trips: number; path: [number, number][] }[]
  /** [lon, lat, midday buses an hour, buses on the day]. */
  stops: [number, number, number, number][]
}

/** NJ TRANSIT bus routes and stops, for the map (~1.7 MB; load only when shown). */
export function useBus(enabled = true): BusFile | null {
  return useJson<BusFile>(enabled ? '/data/bus_34.json' : '')
}

export interface BusRoute {
  id: string
  name: string
  /** Buses on the service day, both directions: on the whole route, and picking people up in the region. */
  trips: number
  here: number
  /** Average weekday riders on the whole route, and in which year. */
  riders?: number
  year?: number
}

interface RoutesFile {
  day: string
  routes: Record<string, Omit<BusRoute, 'id' | 'here'>>
  /** [route, trips that pick people up in the region], most first. */
  regions: Record<string, [string, number][]>
}

/** NJ TRANSIT bus routes by id: name, buses on the day, riders. */
export function useRouteInfo(enabled = true): RoutesFile['routes'] | null {
  return useJson<RoutesFile>(enabled ? '/data/transit_routes_34.json' : '')?.routes ?? null
}

/** NJ TRANSIT bus routes stopping in a region, busiest there first. */
export function useBusRoutes(key: string): { day: string; routes: BusRoute[] } | null {
  const file = useJson<RoutesFile>('/data/transit_routes_34.json')
  return useMemo(() => file && {
    day: file.day,
    routes: (file.regions[key] ?? []).map(([id, here]) => ({ id, here, ...file.routes[id] })),
  }, [file, key])
}
