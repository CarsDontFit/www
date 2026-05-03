# Map view (deck.gl)

## Goal

A map-based view of household vehicle ownership, modeled after Ryan's other
deck.gl projects ([crashes][crashes], [ctbk][ctbk], [jct][jct]) and the
USDOT BTS [Household Size by Vehicles Available][bts] reference layer, but
with better filtering, a 3D extrusion option, and color encodings tuned to
the cf / 4+ / pcap framings the bar-chart Explorer already uses.

[crashes]: https://github.com/hudcostreets/njdot
[ctbk]: https://github.com/runsascoded/ctbk.dev
[jct]: https://github.com/hudcostreets/jct
[bts]: https://geodata.bts.gov/datasets/usdot::household-size-by-vehicles-available/explore

## Geo unit

**Tract** (Census 2020). Tracts give the right resolution for choropleths —
typically ~3–4k people each, smaller than MCDs in dense areas, larger in
sparse ones, and they tile the entire country without gaps.

This is a new ingest target — see `specs/tract-ingest.md`. It blocks the
map view but is independently useful (per-tract bar charts, the BTS view,
etc.).

Optional secondary units (probably as a level toggle on the map):

- **County** — fast overview, useful for "where are car-free clusters" zoomed out
- **MCD** — already-ingested, polygons available from TIGER, useful in strong-MCD states
- **Place** — already-ingested, but disjoint coverage; would show as colored dots/blobs over an otherwise-empty basemap; lower priority

## Polygon source

For tracts: **TIGER 2020 tract shapefiles** (`tl_2020_<state>_tract.zip`),
one zip per state, ~10–80MB raw. We need them as something the browser can
load efficiently:

Option A — **PMTiles** (vector): one nationwide PMTiles file with all tracts,
served from R2 via CFW range requests. Best for end-state UX: panning from
NJ to TX has no per-state load latency. Generation: tippecanoe → pmtiles.
~50–150MB; users only fetch tiles in viewport.

Option B — **per-state simplified GeoJSON**: one `tracts_<state>.json.gz`
(simplified to tolerance ≈10m), loaded eagerly when a state is picked.
~1–8MB per state. Simpler ops (no tile server, no PMTiles tooling), but
worse cross-state UX.

**Recommendation: start with B** for parity with current per-state parquet
pattern; migrate to A when (a) we want cross-state panning, or (b) we move
parquet to R2 (the same CFW can serve PMTiles).

## Data join

For each tract polygon, attach the metric being visualized:

- `cf` (% car-free): `cell(0,*) / total`
- `v4` (% 4+ vehicles): `cell(4,*) / total`
- `pcap` (vehicles per capita): joined from B01003 population
- `total` (total HH): for an alternative size encoding

Join shape: client receives `{geoid → metric}` (a flat object) for the
current `(release, year, level, view, sort)`. The polygon layer reads the
metric off each feature's `geoid` property. Computation lives in the
existing `topLevelByGeoYear` + sortKey logic.

## Layers

1. **Basemap** — `BasemapLayer` over MapTiler (or OSM), low-saturation in
   dark mode, light in light mode. Reuse the theme conventions from
   `crashes` if practical.
2. **Tract choropleth** — `GeoJsonLayer` (or `MVTLayer` for PMTiles).
   - Fill color: linear ramp from `theme.bg` → `VEHICLE_COLORS[0]` (cf
     blue) for the % car-free encoding. Other view modes get their own
     ramps (cf=blue, v4=red, pcap=brown/yellow).
   - Stroke: very subtle (alpha ~0.2), darker in light mode.
   - Hover: outline in white/yellow + show the standard tooltip with
     `total / cf% / v4% / pcap`.
   - Click: pin/select; show a small detail card (mini stacked bar?).
3. **3D extrusion** (optional toggle, `?3d=1`):
   - `extruded: true`, `getElevation: total * k` where k auto-scales.
   - Pitch the camera, drop the basemap labels for clarity.
   - Color encoding stays the same; height encodes magnitude (households).
4. **Heatmap** (optional toggle, `?heat=1`):
   - `HeatmapLayer` keyed on tract centroids weighted by `cf` (or selected
     view metric).
   - Useful for "where are car-free households concentrated" without
     mentally normalizing tract sizes.
5. **Selection / search overlay** — when a single tract is selected from
   the Omnibar (or click), zoom-to-fit and render its polygon highlighted.

## URL state

Reuse the existing param scheme:

- `view=cf|v4|pcap|total` (already partially modeled)
- `sort` is irrelevant on a map; ignore.
- Map-specific:
  - `m=t|c|s` map mode: tract / cousub / state choropleth (default `t`)
  - `vp=lon,lat,z[,p,b]` viewport (longitude, latitude, zoom, optional
    pitch + bearing). Mirrors what `crashes` does. Default is whatever
    state is selected → fit-to-bounds on first load.
  - `3d=1` enable extrusion
  - `heat=1` enable heatmap layer

The Bar/Map switch lives at the page level (a top-level toggle: `Bar | Map`)
rather than as a view sub-mode, so the toolbar can be specialized per view.

## Tab vs page

Two reasonable shapes:

(a) **Single page, tabbed**: `<App>` renders either `<BarExplorer>` or
    `<MapExplorer>` based on a top-level `view=bar|map` URL param. The two
    share state (year, level, etc.) but have different toolbars.
(b) **Separate routes**: `/` for bars, `/map` for map. Nicer for embeds and
    deep links; needs router (currently we're routerless).

**Recommendation: (a)** for now; defer router until embed needs force it.

## Performance

- Per-state tract count: 1k–8k. Eager load is fine (per-state simplified
  GeoJSON ≤ 8MB).
- Once we have a CFW + R2: switch to PMTiles for nationwide tract panning.
- If the join object is the bottleneck (1M+ tracts × 30 cells × 15 years
  is the ingest footprint), per-(view, year) precomputed `metric_<state>_<year>_<view>.json`
  is fine.

## What we ship in v1

Minimum viable map:

1. Tract polygons for one state at a time (per-state GeoJSON)
2. Choropleth fill keyed on `cf` (car-free %)
3. Hover tooltip with stats
4. Click → select + show side panel
5. View toggle: cf / v4 / pcap

Defer to v2:

- 3D extrusion
- Heatmap layer
- PMTiles + cross-state panning
- Time slider (animate year)

## Open questions

- Tract names: TIGER ships "Census Tract 22" — generic. We'd want
  neighborhood/place context in the tooltip (e.g. "Census Tract 22 ·
  Jersey City"). Reverse-geocode each tract centroid against the place
  layer at ingest time, store as a `context` field. This is a small
  additional lookup; skip for v1.
- Theme: deck.gl basemap themes don't auto-follow `data-theme`. We'll
  need to pass theme tokens through and switch tile sources / layer
  colors on theme change.
- Mobile: pan/zoom on small screens needs careful drag/pinch handling
  (see how `crashes` does it).

## Dependencies

```
deck.gl @^9          # latest stable
@deck.gl/react
@deck.gl/layers
@deck.gl/geo-layers  # for MVTLayer / TileLayer
maplibre-gl ^4       # basemap
```

These are the same versions the sibling projects use. Check `crashes` /
`ctbk` `package.json` for the exact set.
