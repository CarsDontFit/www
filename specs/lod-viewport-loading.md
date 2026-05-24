# Spec: LOD-by-zoom + viewport-aware map data loading

## Motivation

Two concerns get conflated when people talk about "national tract data":

1. **Data coverage / ambition.** How fine-grained and how broadly we
   want the data to be available. Default answer: max — tract-nationwide
   is fine to *have*; the cost is mostly storage.
2. **Render / fetch budget.** What gets painted, and what bytes are pulled,
   for any one `(zoom, viewport)`. That is an engineering problem solved
   with standard map-app mechanisms.

The current map conflates them — sub-state levels (MCD / Place / Tract)
are per-state files, so the map literally can't show finer-than-county
nationally (the level toggle force-snaps to State or County when no state
is selected). That's a *current-implementation limit*, not a design
ceiling. This spec lays out the architecture that decouples them.

## Goals

- Treat data coverage as a separate axis from render budget.
- At any `(zoom, viewport)`, paint and fetch only what's needed —
  ≤ a few thousand polygons, never tens of thousands.
- Support a nationwide view that smoothly drills into finer levels as
  the user zooms in, without requiring a discrete "pick a state" step.

## Non-goals

- Replacing the existing static-parquet-per-state architecture wholesale
  (we'll *extend* it).
- Building a generic vector-tile pipeline unless the simpler mechanisms
  prove insufficient.

## Background: precedents in adjacent projects

- **`crashes`** already implements this pattern end-to-end (surveyed for
  `@rdub/deck-map`): H3-binned aggregates at multiple resolutions
  (r5–r9), per-shard parquet files, a `pickFetchPlanV2` viewport→shard
  picker, per-shard caching, idle prewarm of common resolutions. The
  cells-API worker variant does the same with HTTP shards. See
  `~/c/hccs/crashes/www/src/map/{useCrashData,useCellsApi,v2,h3cover}.ts`.
- **`@rdub/deck-map`** is being shaped toward a `<DeckMap>` shell that
  consumers can supply viewport-aware data hooks to.
- The **planned R2 / CFW data-architecture cutover** (`data_architecture`
  memory) is the natural moment to also redo *what loads when* — moving
  to R2 changes the fetch story anyway.

## Mechanisms (in order of weight)

### 1. LOD by zoom

At any zoom, render only the coarsest level that meaningfully resolves —
auto-switch level based on `viewport.zoom`:

```
zoom < 4.5   → state    (~56 polygons)
zoom 4.5..7  → county   (~3,200)
zoom 7..9.5  → MCD/place (per visible state)
zoom > 9.5   → tract     (per visible state)
```

These breakpoints are starting guesses; tune with real viewports.
Toggle (`?ml=`) becomes an override; default follows zoom.

### 2. Viewport-aware loading

At fine zoom, load only the per-state file(s) intersecting the viewport.
The current per-state file layout is already the right substrate — it
just needs a `pickStates(viewport)` picker on top:

- Compute the viewport's geographic bbox.
- Intersect against a small `state_bboxes.json` (one entry per state).
- Load the parquet + polygon files for the intersecting states; cache
  per-(state, year, release).
- For ≤ ~3 visible states this is `O(1)` requests per pan; debounce.

This subsumes the current "must pick a state" UX — the user pans and the
right state(s) just load.

### 3. Spatial pre-filtering of polygons

Even within a single state's tract file, only a fraction of tracts are
on-screen at any zoom > 9.5. deck.gl culls polygons that are fully out
of frame, but it still iterates all of them. For very dense states (CA,
TX, NY) this is fine; if it ever becomes a bottleneck, pre-bin polygons
by H3 r3/r4 cell and query a coarse spatial index first.

### 4. Vector tiles (PMTiles) — last resort

If LOD + viewport-aware fetch ever proves insufficient (or if we want
multi-resolution tile prerendering with proper simplification at each
zoom), the canonical answer is vector tiles via PMTiles:

- Pre-tile each (level, year, release) into a single PMTiles archive.
- Serve from R2 with HTTP Range requests — no tile server.
- deck.gl + `pmtiles` library consumes it directly.

Probably overkill for ACS at this cardinality (a few hundred K polygons
total across all levels); the simpler mechanisms should suffice.

## Implementation outline

Roughly in dependency order. Each phase is shippable on its own.

### Phase 0 — instrumentation
- Surface the current zoom + visible-bbox in a debug overlay (gated by
  `?debug=1` or similar).
- Log fetch counts/sizes per pan, to ground the breakpoints empirically.

### Phase 1 — LOD by zoom (single-state)
- `pickMapLevel(zoom, stateFips)`: returns the auto-level.
- In `MapExplorer`, when `?ml=` is unset, follow `pickMapLevel(viewport.zoom, stateFips)`.
- Update breakpoints once verified in-browser.
- No new data — just smarter level selection over what already loads.

### Phase 2 — viewport-aware loading (multi-state)
- Build `data/state_bboxes.json` (one bbox per state from TIGER) and
  ship to `www/public/data/`.
- A `useViewportStates(viewport)` hook returns the FIPS list whose bbox
  intersects the viewport. Memo + debounce.
- `usePolygons` / `useParquet` extended (or paralleled by
  `usePolygonsMulti` / `useParquetMulti`) to fetch and merge per-state
  shards.
- Existing layer config consumes the merged result transparently.
- The "Tract" / "Place" / "MCD" map levels become *nationally* selectable
  in the sense that pan/zoom Just Works across state borders.

### Phase 3 — selection cleanup
- `?s=` (state) becomes incidental on the map (no longer required to
  enable finer levels). Keep it as the "land here on load" / "what the
  chart filters to" mechanism, decoupled from what the map can render.
- Map clicks continue to drive `?s=` / `?c=` for the chart below.

### Phase 4 — R2 cutover (separate from this spec; tracked elsewhere)
- Move the static parquet + polygon files from `www/public/data/` to R2
  per the `data_architecture` memo.
- The viewport-aware fetchers from Phase 2 are unchanged — just point
  at the R2 base URL.

### Phase 5 — PMTiles (only if needed)
- Generate per-level PMTiles archives.
- Swap polygon loading for `pmtiles` / `@deck.gl/geo-layers`'
  `MVTLayer` / equivalent.

## Risks / open questions

- **Breakpoint tuning** — the zoom thresholds in §1 are guesses; they
  may need to vary by display density (mobile vs. desktop).
- **Cross-state pan jank** — multi-state shard fetches can spike network
  use; prefetch the adjacent states near viewport edges? Cache LRU
  sizing? Worth measuring before optimizing.
- **State-bbox edge cases** — Alaska crosses the antimeridian; CONUS
  fits in a bbox cleanly; bbox-intersect math must handle the AK case.
  Probably hardcode AK as "load when viewport crosses ~-130°W".
- **R2 sequencing** — Phase 2 happens before R2 (still serving from
  `public/`); Phase 4 then redirects without changing the consumer API.
  Worth confirming that order before committing.
- **DVX remote** — the parquet files are DVX-tracked with no remote
  configured today (see `data_architecture`). A CI deploy currently
  can't fetch them. Phase 4 (R2 cutover) resolves that; this spec
  assumes that or local builds in the interim.

## Out of scope (for now)

- Live data (we're still on annual ACS snapshots).
- 3D extrusion behavior at LOD transitions — extrusion should fade in
  at the same zoom where tracts appear; can be tightened later.
- Per-county / per-MCD sub-state shards (smaller than per-state) — not
  worth the file-count overhead unless per-state files prove too big.
