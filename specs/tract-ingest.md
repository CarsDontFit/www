# Tract-level B08201 + B01003 ingest

## Why

The map view (see `specs/map-view.md`) needs B08201 at census-tract
resolution. The USDOT BTS [Household Size by Vehicles Available][bts]
ArcGIS layer demonstrates the value: ~85k tracts × 30 cells, render-able
as a national choropleth.

[bts]: https://geodata.bts.gov/datasets/usdot::household-size-by-vehicles-available/explore

## Scope

- **Table**: B08201 (HH × vehicles), all 30 cells (same as existing
  state/county/place/cousub ingest).
- **Population join**: B01003 alongside, same as for sub-state geos.
- **Release**: 5Y only — Census doesn't publish 1Y at tract level.
- **Years**: 2010–2024 (matching ACS5_YEARS, dropping 2009).
- **Geos**: all US tracts. ~84k tracts in 2020-vintage geographies.
- **GEOID format**: 11 chars = state(2) + county(3) + tract(6).

## API mechanics

Census Data API supports tract queries:

```
for=tract:*&in=state:34 county:017
```

Iteration shape (one request per (state, county, batch_of_vars, year)):

- 50+1 states × ~62 counties/state avg = ~3,200 (state, county) pairs
- 30 vars / 49-batch = 1 batch for B08201, 1 for B01003
- 15 years × 2 tables = 30 (year, table) pairs

Total: ~3,200 × 30 = **~96k API requests** for the full ingest.

With a Census API key, the rate is ~500/day unauthenticated, much higher
keyed. With Ryan's `CENSUS_API_KEY` (already set in `~/.envrc`), this
ingest is plausible but slow: at 5 req/sec, ~5.5 hrs total. Cacheable so
re-runs are instant.

## Pipeline addition

Mirror `Geo.tract` factory and update `_fetch_one` in `cli.py` to iterate
state×county pairs the same way `cousub` does today. The fetch cache
naturally extends since `Geo.cache_key()` includes the in-clause.

```python
@classmethod
def tract(cls, state_fips: str, county_fips: str = "*") -> "Geo":
    return cls(
        for_clause="tract:*",
        in_clause=f"state:{state_fips} county:{county_fips}",
    )
```

## Where the county list comes from

Within each state, we need the list of county FIPS to iterate. Two
options:

- (a) Read the existing `b08201_5y_county.parquet` (we already have it
  for every year + state).
- (b) Hardcode a 50-state county map. Wasteful given (a).

Use (a). Add a small helper `state_counties(state_fips, year)` in
`hhvs.census` that reads the cached county-level response.

## Output sizes

Per state, rough estimate:

- Tracts/state: ~1.6k avg (range: 50 RI → 8k CA/TX)
- Rows per (tract, year, cell): 1
- Avg state file: 1.6k × 30 × 15 ≈ 720k rows × ~40 bytes ≈ ~28MB raw,
  ~6MB snappy parquet
- 51 state files × 2 tables ≈ ~600MB total in `www/public/data/`

This is large enough to be uncomfortable to commit. Two paths:

- (a) Commit per-state files but split by year: `b08201_5y_tract_<state>_<year>.parquet`
  → loads only what's needed for the current year, ~400KB per file.
- (b) Move tract files to R2; serve via `vehs.hccs.dev/data/...` proxy.
  This is the natural cutover point for the static-vs-CFW boundary
  discussed in earlier sessions.

**Recommendation**: go with (a) for v1 (still static, easy to deploy).
Plan (b) once total disk usage on the static deploy approaches the host's
limits (~1GB on Cloudflare Pages). Splitting by year also gives per-year
lazy-load on the map view, which we want anyway.

## Schema (per output file)

Same as existing per-state cousub/place outputs, just with longer
GEOIDs:

```
geoid       string  # 11 chars: state(2) + county(3) + tract(6)
name        string  # "Census Tract 22, Hudson County, New Jersey"
hh_size     int8    # -1 (any), 1, 2, 3, 4
n_vehicles  int8    # -1 (any), 0, 1, 2, 3, 4
estimate    Int32
moe         Int32
year        int16
```

## Tract polygons

Separate from the data ingest — see `specs/map-view.md` for polygon
sourcing. Likely TIGER `tl_2020_<state>_tract.zip`, simplified to
`tracts_<state>.json.gz`, written to `www/public/data/`. Rough sizes:

- NJ: ~2k tracts → ~3MB simplified GeoJSON
- TX: ~6k tracts → ~9MB simplified GeoJSON
- US total: ~150–200MB simplified GeoJSON across all states

So polygons go on R2 sooner than the parquet does.

## CLI shape

```
hhvs fetch -l tract                  # add tract to existing levels (heaviest)
hhvs fetch -l tract -s 34            # one-state ingest (cheap; for dev)
hhvs build -l tract                  # parquet build from cached responses
hhvs export                          # already finds new files via glob
hhvs tracts-geom -s 34               # download + simplify TIGER tract zip
hhvs tracts-geom                     # all states
```

## Phasing

1. Implement `Geo.tract` + add `tract` to fetch/build/export flows.
2. Test with NJ only (one state, 21 counties, ~2k tracts).
3. Validate parity with BTS layer: pick a Hudson County tract, compare
   our cell values vs the BTS ArcGIS attribute table.
4. Backfill: ingest all 50+1 states (long-running; in background).
5. Commit one state's parquet to verify deploy/load shape.
6. Decide R2 cutover vs continuing static.
