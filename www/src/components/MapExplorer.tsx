import { useCallback, useMemo, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { GeoJsonLayer } from '@deck.gl/layers'
import type { PickingInfo } from '@deck.gl/core'
import { useUrlState } from 'use-prms'
import Toggle, { type ToggleOption } from './Toggle'
import { useParquet } from '../lib/useParquet'
import { useCountyPolygons, type CountyFeature } from '../lib/useCountyPolygons'
import { topLevelByGeoYear } from '../lib/transform'
import {
  releaseParam,
  yearParam,
  mapMetricParam,
  viewportParam,
  DEFAULT_VIEWPORT,
  type MapMetric,
} from '../lib/params'
import { yearsFor } from '../lib/years'
import {
  totalVehiclesFromBuckets,
  type B08201Row,
  type B01003Row,
  type Release,
} from '../lib/types'

const MAP_METRIC_OPTIONS: ToggleOption<MapMetric>[] = [
  { value: 'cf',   label: 'car-free', tooltip: '% of households with 0 vehicles' },
  { value: 'v4',   label: '4+ veh',   tooltip: '% of households with 4+ vehicles' },
  { value: 'pcap', label: '/p',       tooltip: 'Total vehicles per capita' },
]

interface CountyMetric {
  cf: number       // 0..1
  v4: number       // 0..1
  pcap: number     // unbounded, ~0..3
  total: number    // # households
  name: string
}

/** Linear ramp value→RGBA based on metric-specific scale. */
function colorFor(metric: MapMetric, value: number): [number, number, number, number] {
  const ranges: Record<MapMetric, [number, number]> = {
    cf:   [0, 0.4],   // car-free: 0–40% (rarely above)
    v4:   [0, 0.3],   // 4+ veh: 0–30%
    pcap: [0.5, 2.5], // vehicles/person: 0.5–2.5
  }
  const [lo, hi] = ranges[metric]
  const t = Math.max(0, Math.min(1, (value - lo) / (hi - lo)))
  // Endpoints (dim → bright). Dim = desaturated near-bg; bright = the
  // corresponding VEHICLE_COLOR for that bucket.
  const dim:    Record<MapMetric, [number, number, number]> = {
    cf:   [40, 50, 70],
    v4:   [60, 40, 50],
    pcap: [55, 50, 35],
  }
  const bright: Record<MapMetric, [number, number, number]> = {
    cf:   [110, 192, 255],
    v4:   [217, 106, 106],
    pcap: [242, 193,  78],
  }
  const [r1, g1, b1] = dim[metric]
  const [r2, g2, b2] = bright[metric]
  return [
    Math.round(r1 + (r2 - r1) * t),
    Math.round(g1 + (g2 - g1) * t),
    Math.round(b1 + (b2 - b1) * t),
    220,
  ]
}

export default function MapExplorer() {
  const [release] = useUrlState('r', releaseParam)
  const [year] = useUrlState('y', yearParam)
  const [metric, setMetric] = useUrlState('mv', mapMetricParam)
  const [viewport, setViewport] = useUrlState('vp', viewportParam)

  const effectiveRelease: Release = release  // 1Y/5Y both fine for counties
  const availableYears = yearsFor(effectiveRelease)
  const effectiveYear = availableYears.includes(year)
    ? year
    : availableYears[availableYears.length - 1]

  const b08201Url = `/data/b08201_${effectiveRelease.toLowerCase()}_county.parquet`
  const b01003Url = metric === 'pcap'
    ? `/data/b01003_${effectiveRelease.toLowerCase()}_county.parquet`
    : ''
  const { data: b08201, loading: dataLoading, error } = useParquet<B08201Row>(b08201Url)
  const { data: pop } = useParquet<B01003Row>(b01003Url)
  const { counties, loading: polysLoading } = useCountyPolygons(true)

  /** Map of geoid → metric values for the current (year, release). */
  const metricByGeoid = useMemo(() => {
    if (!b08201) return null
    const popByGeoid = new Map<string, number>()
    if (pop) {
      for (const p of pop) {
        if (p.year === effectiveYear && p.population > 0) popByGeoid.set(p.geoid, p.population)
      }
    }
    const out = new Map<string, CountyMetric>()
    const rows = b08201.filter((r) => r.year === effectiveYear)
    for (const p of topLevelByGeoYear(rows)) {
      if (p.total <= 0) continue
      const cf = (p.byVehicleCount[0] ?? 0) / p.total
      const v4 = (p.byVehicleCount[4] ?? 0) / p.total
      const totalVeh = totalVehiclesFromBuckets(p.byVehicleCount)
      const popN = popByGeoid.get(p.geoid)
      const pcap = popN ? totalVeh / popN : 0
      out.set(p.geoid, { cf, v4, pcap, total: p.total, name: p.name })
    }
    return out
  }, [b08201, pop, effectiveYear])

  const valueOf = useCallback((f: CountyFeature) => {
    const m = metricByGeoid?.get(f.id)
    return m ? m[metric] : null
  }, [metricByGeoid, metric])

  const layers = useMemo(() => {
    if (!counties || !metricByGeoid) return []
    return [
      new GeoJsonLayer({
        id: 'counties',
        data: counties,
        pickable: true,
        stroked: true,
        filled: true,
        getFillColor: (f: CountyFeature) => {
          const v = valueOf(f)
          if (v === null) return [0, 0, 0, 0]
          return colorFor(metric, v)
        },
        getLineColor: [255, 255, 255, 30],
        lineWidthMinPixels: 0.4,
        updateTriggers: {
          getFillColor: [metric, metricByGeoid],
        },
      }),
    ]
  }, [counties, metricByGeoid, metric, valueOf])

  const [hover, setHover] = useState<{ x: number; y: number; f: CountyFeature } | null>(null)
  const onHover = useCallback((info: PickingInfo) => {
    if (info.object && info.x !== undefined && info.y !== undefined) {
      setHover({ x: info.x, y: info.y, f: info.object as CountyFeature })
    } else {
      setHover(null)
    }
  }, [])

  const tooltipMetric = hover ? metricByGeoid?.get(hover.f.id) : undefined

  if (error) return <div className="error">Error: {error}</div>

  return (
    <div className="map-explorer">
      <div className="map-canvas">
        <DeckGL
          initialViewState={viewport}
          controller={true}
          layers={layers}
          onHover={onHover}
          onViewStateChange={({ viewState }) => {
            const vs = viewState as { longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number }
            setViewport({
              longitude: vs.longitude,
              latitude: vs.latitude,
              zoom: vs.zoom,
              pitch: vs.pitch,
              bearing: vs.bearing,
            })
          }}
        />
        {(dataLoading || polysLoading) && (
          <div className="map-loading">Loading…</div>
        )}
        {hover && tooltipMetric && (
          <div className="map-tooltip" style={{ left: hover.x + 12, top: hover.y + 12 }}>
            <div className="tt-name">{tooltipMetric.name}</div>
            <div className="tt-row"><span>car-free</span><span>{(tooltipMetric.cf * 100).toFixed(1)}%</span></div>
            <div className="tt-row"><span>4+ veh</span><span>{(tooltipMetric.v4 * 100).toFixed(1)}%</span></div>
            {tooltipMetric.pcap > 0 && (
              <div className="tt-row"><span>veh/person</span><span>{tooltipMetric.pcap.toFixed(2)}</span></div>
            )}
            <div className="tt-row"><span>total HH</span><span>{tooltipMetric.total.toLocaleString()}</span></div>
          </div>
        )}
      </div>
      <div className="map-toolbar">
        <Toggle
          prefix="metric"
          options={MAP_METRIC_OPTIONS}
          value={metric}
          onChange={setMetric}
        />
        <button
          className="reset-view"
          type="button"
          onClick={() => setViewport(DEFAULT_VIEWPORT)}
          title="Reset map view"
        >reset view</button>
      </div>
    </div>
  )
}
