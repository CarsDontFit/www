import { useMemo } from 'react'
import { Plot } from 'pltly/react'
import type { Layout, PlotData } from 'plotly.js'
import { useParquet } from '../lib/useParquet'
import { topLevelByGeoYear, filterHudsonCousub, shortMuniName } from '../lib/transform'
import { VEHICLE_LABELS, VEHICLE_COLORS, type B08201Row } from '../lib/types'

const VEHICLE_BUCKETS = [0, 1, 2, 3, 4] as const

interface Props {
  year: number
}

export default function HudsonStackedPct({ year }: Props) {
  const { data, loading, error } = useParquet<B08201Row>('/data/b08201_5y_cousub.parquet')

  const traces = useMemo<Partial<PlotData>[]>(() => {
    if (!data) return []
    const hudson = filterHudsonCousub(data)
    const yearRows = hudson.filter((r) => r.year === year)
    const pivoted = topLevelByGeoYear(yearRows)
      .filter((p) => p.total > 0)
      .sort((a, b) => b.total - a.total)

    const munis = pivoted.map((p) => shortMuniName(p.name))

    return VEHICLE_BUCKETS.map((nVeh) => ({
      type: 'bar',
      name: VEHICLE_LABELS[nVeh],
      x: munis,
      y: pivoted.map((p) => (p.byVehicleCount[nVeh] ?? 0) / p.total),
      marker: { color: VEHICLE_COLORS[nVeh] },
      hovertemplate: '%{y:.1%}<extra>%{fullData.name}</extra>',
    }))
  }, [data, year])

  const layout = useMemo<Partial<Layout>>(
    () => ({
      barmode: 'stack',
      hovermode: 'x',
      margin: { t: 10, l: 50, r: 10, b: 100 },
      yaxis: {
        tickformat: ',.0%',
        range: [0, 1],
        gridcolor: 'var(--plot-grid)',
      },
      xaxis: {
        tickangle: -45,
      },
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'center',
        x: 0.5,
      },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      font: { color: 'var(--plot-font)' },
    }),
    [],
  )

  if (loading) return <div className="loading">Loading B08201 5Y cousub data…</div>
  if (error) return <div className="error">Error: {error}</div>
  if (!data) return null

  return (
    <Plot
      data={traces}
      layout={layout}
      config={{ displayModeBar: false, responsive: true }}
      style={{ width: '100%', height: 500 }}
    />
  )
}
