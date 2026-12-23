import { type BitmapLayerProps, BitmapLayer } from '@deck.gl/layers'
import { TileLayer } from '@deck.gl/geo-layers'
import { stadiaTileUrl } from '@rdub/deck-map'

/** The page's theme, else the system's. Read at render: a theme change re-renders the page. */
export function isDarkTheme(): boolean {
  const t = document.documentElement.getAttribute('data-theme')
  if (t === 'light') return false
  if (t === 'dark') return true
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function basemapUrl(dark: boolean): string {
  const apiKey = (import.meta.env.VITE_STADIA_KEY as string | undefined) || undefined
  return stadiaTileUrl(dark ? 'dark' : 'light', { apiKey })
}

/** Stadia raster tiles, light or dark. */
export function basemapLayer(dark: boolean): TileLayer<string> {
  return new TileLayer<string>({
    id: `basemap-${dark ? 'dark' : 'light'}`,
    data: basemapUrl(dark),
    minZoom: 0,
    maxZoom: 19,
    tileSize: 256,
    renderSubLayers: (props) => {
      const { boundingBox } = props.tile
      // The sub-layer props carry the tile's URL as `data`; `image` takes it.
      return new BitmapLayer(props as unknown as Partial<BitmapLayerProps>, {
        data: undefined,
        image: props.data,
        bounds: [boundingBox[0][0], boundingBox[0][1], boundingBox[1][0], boundingBox[1][1]],
      })
    },
  })
}

export function MapAttribution({ extra }: { extra?: React.ReactNode }) {
  return (
    <div className="map-attribution">
      {extra}
      © <a href="https://stadiamaps.com/" target="_blank" rel="noreferrer">Stadia Maps</a>
      {' '}© <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a>
      {' '}© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
    </div>
  )
}
