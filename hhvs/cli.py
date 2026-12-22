"""hhvs CLI: fetch + build + export ACS B08201 data."""

from __future__ import annotations

import sys
from functools import partial
from pathlib import Path

import click
import pandas as pd
from click import Choice, group, option
from utz.cli import arg, flag, opt
from pandas import DataFrame, concat

import json

from hhvs import apportion, b01003, b08201, b25044, crashes, electeds, juris, places, polygons, sources, transit
from hhvs.b08201 import fetch_release
from hhvs.census import ALL_STATE_FIPS, Geo, FIPS_STATE, state_counties
from hhvs.paths import DATA, PROCESSED, RAW, WWW_DATA

err = partial(print, file=sys.stderr)


# ── ACS release / year availability ───────────────────────────────────────────

# ACS 1Y was annual from 2005; missing year 2020 (replaced by experimental
# supplemental release). Since 2010 is when B08201 stabilized in its current
# form across most geos, we default to 2010+.
ACS1_YEARS = list(range(2010, 2025))  # 2010..2024 inclusive
ACS1_SKIP_YEARS = {2020}

# ACS 5Y: end-year 2009..2024 (released Dec 2010..Dec 2025)
ACS5_YEARS = list(range(2009, 2025))


@group()
def cli():
    """Household-vehicles data pipeline (ACS B08201)."""


# ── fetch ─────────────────────────────────────────────────────────────────────


@cli.command("fetch")
@opt("-l", "--level", type=Choice(["state", "county", "place", "cousub", "tract"]), multiple=True,
     help="Geo level(s) to fetch (default: all)")
@opt("-r", "--release", type=Choice(["1Y", "5Y"]), multiple=True,
     help="ACS release(s) (default: both)")
@opt("-y", "--year", type=int, multiple=True, help="Year(s) (default: all available)")
@opt("-s", "--state", multiple=True, help="State FIPS (e.g. 34); default: all states for sub-state geos")
@flag("-f", "--force", help="Re-fetch even if cached")
@opt("-c", "--cache-dir", default=RAW, show_default=True, help="Raw response cache dir")
def fetch_cmd(level, release, year, state, force, cache_dir):
    """Fetch raw Census Data API responses (cached as gzipped JSON)."""
    levels = level or ("state", "county", "place", "cousub")
    releases = release or ("1Y", "5Y")
    states = state or ALL_STATE_FIPS

    for rel in releases:
        years = year or (
            [y for y in ACS1_YEARS if y not in ACS1_SKIP_YEARS] if rel == "1Y" else ACS5_YEARS
        )
        dataset = f"acs/acs{rel[0]}"
        for yr in years:
            for lvl in levels:
                if lvl in ("cousub", "tract") and rel == "1Y":
                    # County subdivisions and tracts only available in 5Y
                    continue
                _fetch_one(dataset, yr, lvl, states, cache_dir, force)


def _fetch_one(dataset: str, year: int, level: str, states: tuple, cache_dir: str, force: bool):
    """Fetch (and cache) raw API responses for one (dataset, year, level).

    `state`/`county`/`place` accept `state:*` (wildcard), so one API call
    covers the whole country. `county subdivision` requires a specific
    state, so we iterate. We fetch B08201 (households × vehicles) and
    B01003 (population) for each combo so the front-end can compute
    per-capita metrics.
    """
    err(f"\n=== {dataset} {year} {level} ===")
    geos: list[Geo]
    if level == "state":
        geos = [Geo.state()]
    elif level == "county":
        geos = [Geo.county()]
    elif level == "place":
        geos = [Geo.place()]
    elif level == "cousub":
        geos = [Geo.county_subdivision(st) for st in states]
    elif level == "tract":
        # ACS tracts: state must be specified (no `state:*`), but `county:*`
        # within a state works — one API call per state per (year, table).
        geos = [Geo.tract(st) for st in states]
    else:
        raise ValueError(level)
    for geo in geos:
        try:
            b08201.fetch_release(dataset, year, geo, level, cache_dir, force=force)
            b01003.fetch_release(dataset, year, geo, level, cache_dir, force=force)
        except Exception as e:
            err(f"  ! {geo.cache_key()}: {e}")


# ── build ─────────────────────────────────────────────────────────────────────


@cli.command("build")
@opt("-l", "--level", type=Choice(["state", "county", "place", "cousub", "tract"]), multiple=True)
@opt("-r", "--release", type=Choice(["1Y", "5Y"]), multiple=True)
@opt("-s", "--state", multiple=True, help="State FIPS subset (sub-state geos only); default: all")
@opt("-c", "--cache-dir", default=RAW, show_default=True)
@opt("-o", "--out-dir", default=PROCESSED, show_default=True)
def build_cmd(level, release, state, cache_dir, out_dir):
    """Combine cached raw JSON into long-format parquet under data/processed/."""
    levels = level or ("state", "county", "place", "cousub")
    releases = release or ("1Y", "5Y")
    states = state or ALL_STATE_FIPS
    Path(out_dir).mkdir(parents=True, exist_ok=True)

    for rel in releases:
        years = (
            [y for y in ACS1_YEARS if y not in ACS1_SKIP_YEARS] if rel == "1Y" else ACS5_YEARS
        )
        dataset = f"acs/acs{rel[0]}"
        for lvl in levels:
            if lvl in ("cousub", "tract") and rel == "1Y":
                continue
            for table_name, mod in [("b08201", b08201), ("b01003", b01003)]:
                dfs = []
                for yr in years:
                    df = _build_one(mod, dataset, yr, lvl, cache_dir, states)
                    if df is not None and not df.empty:
                        dfs.append(df)
                if not dfs:
                    err(f"  ! no data for {rel} {lvl} ({table_name})")
                    continue
                out = concat(dfs, ignore_index=True)
                path = Path(out_dir) / f"{table_name}_{rel.lower()}_{lvl}.parquet"
                out.to_parquet(path, index=False)
                err(f"wrote {path}: {len(out):,} rows")


def _build_one(
    mod,
    dataset: str,
    year: int,
    level: str,
    cache_dir: str,
    states: tuple = tuple(ALL_STATE_FIPS),
) -> DataFrame | None:
    """Read all cached responses for (dataset, year, level) and concat to one frame."""
    if level == "state":
        return mod.fetch_release(dataset, year, Geo.state(), level, cache_dir, cached_only=True)
    if level == "county":
        return mod.fetch_release(dataset, year, Geo.county(), level, cache_dir, cached_only=True)
    if level == "place":
        return mod.fetch_release(dataset, year, Geo.place(), level, cache_dir, cached_only=True)
    if level == "cousub":
        geo_factory = Geo.county_subdivision
    elif level == "tract":
        geo_factory = Geo.tract
    else:
        raise ValueError(level)
    parts = []
    for st in states:
        df = mod.fetch_release(dataset, year, geo_factory(st), level, cache_dir, cached_only=True)
        if not df.empty:
            parts.append(df)
    if not parts:
        return None
    return concat(parts, ignore_index=True)


# ── export ────────────────────────────────────────────────────────────────────


@cli.command("export")
@opt("-i", "--in-dir", default=PROCESSED, show_default=True)
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True)
def export_cmd(in_dir, out_dir):
    """Copy processed parquet files into the Vite app's data dir.

    Files are split per-state for `place` and `cousub` levels (sub-state
    geos with high cardinality). State and county fit comfortably as
    single all-states files. The web app loads via hyparquet.
    """
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    in_path = Path(in_dir)
    parquets = sorted(in_path.glob("b0*.parquet"))
    if not parquets:
        err(f"no parquet files under {in_path}")
        return
    for p in parquets:
        df, level = _web_frame(pd.read_parquet(p))
        if level in ("place", "cousub", "tract"):
            # Split per-state — first 2 chars of GEOID = state FIPS.
            df = df.assign(_st=df["geoid"].str[:2])
            for st, group in df.groupby("_st"):
                out = Path(out_dir) / f"{p.stem}_{st}.parquet"
                _write_parquet(group.drop(columns=["_st"]), out)
        else:
            out = Path(out_dir) / (p.stem + ".parquet")
            _write_parquet(df, out)


def _web_frame(df: DataFrame) -> tuple[DataFrame, str | None]:
    """A processed frame, trimmed for the web app; and its geo level."""
    # B08201 has `estimate`; B01003 has `population`. Drop suppressed cells.
    value_col = "estimate" if "estimate" in df.columns else "population"
    df = df.dropna(subset=[value_col])
    constants = {
        c: df[c].iloc[0]
        for c in ["release", "geo_level"]
        if df[c].nunique() == 1
    }
    df = df.drop(columns=list(constants.keys()))
    # Narrow integer dtypes — saves bytes AND avoids INT64 → JS BigInt
    # (which silently broke `===` comparisons against plain Numbers).
    narrow: dict = {"year": df["year"].astype("int16")}
    if "hh_size" in df.columns:
        narrow["hh_size"] = df["hh_size"].astype("int8")
        narrow["n_vehicles"] = df["n_vehicles"].astype("int8")
    if "estimate" in df.columns:
        narrow["estimate"] = df["estimate"].astype("Int32")
    if "population" in df.columns:
        narrow["population"] = df["population"].astype("Int32")
    narrow["moe"] = df["moe"].astype("Int32")
    return df.assign(**narrow), constants.get("geo_level")


@cli.command("block-groups")
@opt("-c", "--cache-dir", default=f"{RAW}/acs-sf", show_default=True, help="Where the ACS summary files are kept")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@opt("-y", "--year", type=int, default=2024, show_default=True, help="ACS 5-year release (end year)")
@arg("state", default="34")
def block_groups_cmd(cache_dir, out_dir, year, state):
    """Households by vehicles available (B25044, as B08201-shaped rows) and
    population (B01003) by block group, ACS 5-year, from the Census summary
    files: `b25044_5y_bg_<state>.parquet` and `b01003_5y_bg_<state>.parquet`.
    Polygons: `hhvs polygons -l bg -s <state>`."""
    for table, rows in [("b25044", b25044.vehicles), ("b01003", b25044.population)]:
        df, _ = _web_frame(rows(year, state, Path(cache_dir)))
        _write_parquet(df, Path(out_dir) / f"{table}_5y_bg_{state}.parquet")


def _write_parquet(df: DataFrame, out: Path) -> None:
    # snappy because hyparquet doesn't support zstd without an optional plugin.
    df.to_parquet(out, index=False, compression="snappy")
    size = out.stat().st_size
    err(f"wrote {out}: {len(df):,} rows, {size:,} bytes ({size / 1e6:.2f} MB)")


# ── geo names index ──────────────────────────────────────────────────────────


@cli.command("counties-json")
@opt("-i", "--in-path", default=str(Path(PROCESSED) / "b08201_5y_county.parquet"), show_default=True)
@opt("-o", "--out-path", default=str(Path(WWW_DATA) / "counties.json"), show_default=True)
def counties_json_cmd(in_path, out_path):
    """Derive a compact `counties.json` from the 5Y county parquet.

    Output: an array `[[stateFips, countyFips, shortName], ...]`, sorted by
    state then name. Used by the Omnibar to autocomplete counties without
    paying for the full parquet load.
    """
    df = pd.read_parquet(in_path, columns=["geoid", "name"]).drop_duplicates("geoid")
    out = []
    for _, r in df.iterrows():
        # Census `name` is "Hudson County, New Jersey"
        head = str(r["name"]).split(",")[0].strip()
        short = places._strip_county_suffix(head) if hasattr(places, "_strip_county_suffix") else head
        geoid = str(r["geoid"])
        out.append([geoid[:2], geoid[2:], short])
    out.sort(key=lambda r: (r[0], r[2]))
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    err(f"wrote {out_path}: {len(out):,} counties, {Path(out_path).stat().st_size:,} bytes")


# States where MCDs (county subdivisions) are functioning local governments —
# mirrors `STRONG_MCD_STATES` in `www/src/lib/states.ts`.
STRONG_MCD_STATES = {"09", "23", "25", "26", "27", "33", "34", "36", "42", "44", "50", "55"}
MUNI_TYPE_WORDS = ("city", "town", "township", "borough", "village", "CDP", "charter township", "plantation")


def _split_muni_name(head: str) -> tuple[str, str]:
    """`"Absecon city"` → `("Absecon", "city")`; `"Jersey City city"` → `("Jersey City", "city")`."""
    for word in sorted(MUNI_TYPE_WORDS, key=len, reverse=True):
        if head.endswith(" " + word):
            return head[: -len(word) - 1], word
    return head, ""


@cli.command("munis-json")
@opt("-o", "--out-path", default=str(Path(WWW_DATA) / "munis.json"), show_default=True)
def munis_json_cmd(out_path):
    """Derive a compact `munis.json` omnibar index of municipalities.

    One unit per state, matching the chart's auto-picked level: MCDs
    (county subdivisions) in `STRONG_MCD_STATES`, places elsewhere.
    Output rows: `[geoid, level ("c"|"p"), shortName, typeWord]`, sorted by
    geoid. MCD geoids embed the county (`SSCCCNNNNN`); place geoids don't, so
    place rows append their county FIPS list (from `places_by_county_<st>.json`;
    multi-county places list every county they overlap).
    """
    place_counties: dict[str, list[str]] = {}
    for path in sorted(Path(WWW_DATA).glob("places_by_county_*.json")):
        st = path.stem.rsplit("_", 1)[1]
        for cf, c in json.loads(path.read_text()).items():
            for pl in c["places"]:
                place_counties.setdefault(st + pl["p"], []).append(cf)
    out = []
    for level, code in (("cousub", "c"), ("place", "p")):
        df = pd.read_parquet(Path(PROCESSED) / f"b08201_5y_{level}.parquet", columns=["geoid", "name", "year"])
        df = df[df.year == df.year.max()].drop_duplicates("geoid")
        for geoid, name in zip(df.geoid.astype(str), df.name.astype(str)):
            strong = geoid[:2] in STRONG_MCD_STATES
            if strong != (level == "cousub"):
                continue
            head = name.split(",")[0].strip()
            if head.startswith("County subdivisions not defined"):
                continue
            short, typ = _split_muni_name(head)
            row = [geoid, code, short, typ]
            if code == "p" and geoid in place_counties:
                row.append(sorted(place_counties[geoid]))
            out.append(row)
    out.sort(key=lambda r: r[0])
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    err(f"wrote {out_path}: {len(out):,} munis, {Path(out_path).stat().st_size:,} bytes")


# ── place-county relationship ────────────────────────────────────────────────


@cli.command("places-by-county")
@flag("-f", "--force", help="Re-fetch even if cached")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True)
def places_by_county_cmd(force, out_dir):
    """Build per-state place→county index, write JSON to www/public/data/.

    For each state, writes `places_by_county_<state>.json`:
        { "<countyFips3>": {
              "name": "<short county name>",
              "places": [
                  {"p": "<placeFips5>", "n": "<placeName>", "c": "<C5|U1|...>"},
                  ...
              ]
          },
          ...
        }

    Multi-county places appear in every county they overlap. The 5-char
    placeFips can be combined with the state FIPS to reconstruct the
    7-char place GEOID used by the B08201 parquet files.
    """
    err("Fetching place codes for all states…")
    df = places.fetch_all(force=force)
    if df.empty:
        err("no place data fetched")
        return
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    written = 0
    for state_fips, sdf in df.groupby("state_fips"):
        county_names = (
            sdf[["county_fips", "county_short"]]
            .drop_duplicates("county_fips")
            .set_index("county_fips")["county_short"]
            .to_dict()
        )
        by_county: dict[str, dict] = {}
        for cfips, cname in sorted(county_names.items(), key=lambda kv: kv[1]):
            cdf = sdf[sdf["county_fips"] == cfips].sort_values("place_name")
            by_county[cfips] = {
                "name": cname,
                "places": [
                    {"p": r["place_fips"], "n": r["place_name"], "c": r["place_class"]}
                    for _, r in cdf.iterrows()
                ],
            }
        out = Path(out_dir) / f"places_by_county_{state_fips}.json"
        with open(out, "w") as f:
            json.dump(by_county, f, separators=(",", ":"))
        size = out.stat().st_size
        err(f"wrote {out}: {len(sdf):,} place-county rows across {len(county_names)} counties, {size:,} bytes")
        written += 1
    err(f"\n{written} state files written")


# ── inspect ──────────────────────────────────────────────────────────────────


@cli.command("pq")
@opt("-c", "--column", help="Show distinct values + counts for this column instead of head rows")
@opt("-n", "--head", default=5, show_default=True, help="Rows to print (head); ignored with --column")
@opt("-w", "--where", help="Pandas query string to filter rows (e.g. 'state=\"34\"')")
@opt("-s", "--select", help="Comma-separated columns to read (default: all)")
@click.argument("path", type=click.Path(exists=True, dir_okay=False))
def pq_cmd(column, head, where, select, path):
    """Inspect a parquet file: schema, row count, head, or a column's distribution.

    Examples:
      hhvs pq data/processed/b08201_5y_state.parquet
      hhvs pq -c year data/processed/b08201_5y_county.parquet
      hhvs pq -c name -w 'geoid.str.startswith("35")' data/processed/b08201_5y_county.parquet
      hhvs pq -s geoid,name www/public/data/b08201_5y_state.parquet
    """
    cols = select.split(",") if select else None
    df = pd.read_parquet(path, columns=cols)
    print(f"{path}: {len(df):,} rows, {len(df.columns)} cols")
    print(f"  columns: {list(df.columns)}")
    if where:
        df = df.query(where, engine="python")
        print(f"  after where: {len(df):,} rows")
    if column:
        if column not in df.columns:
            err(f"  column {column!r} not in {list(df.columns)}")
            return
        vc = df[column].value_counts().sort_index()
        print(f"\n{column}: {len(vc)} distinct values")
        for val, n in vc.items():
            print(f"  {val}\t{n:,}")
    else:
        print(df.head(head).to_string(index=False))


@cli.command("places")
@opt("-s", "--state", required=True, help="State FIPS (e.g. 34)")
@opt("-c", "--county", help="County FIPS within state (3 chars, e.g. 017)")
@opt("-d", "--data-dir", default=WWW_DATA, show_default=True)
def places_cmd(state, county, data_dir):
    """Show places-by-county JSON for one state, optionally filtered to one county.

    Examples:
      hhvs places -s 34
      hhvs places -s 34 -c 017
    """
    path = Path(data_dir) / f"places_by_county_{state}.json"
    if not path.exists():
        err(f"{path} missing — run `hhvs places-by-county` first")
        return
    by_county = json.loads(path.read_text())
    if county:
        entry = by_county.get(county)
        if not entry:
            err(f"county {county} not in {path}")
            return
        print(f"{state}/{county} {entry['name']}: {len(entry['places'])} places")
        for p in entry["places"]:
            print(f"  {p['p']}  {p['c']}  {p['n']}")
    else:
        print(f"{state}: {len(by_county)} counties")
        for cfips, entry in sorted(by_county.items(), key=lambda kv: kv[1]["name"]):
            print(f"  {cfips}  {entry['name']:<24}  {len(entry['places'])} places")


@cli.command("polygons")
@opt("-l", "--level", type=Choice(["state", "county", "cousub", "place", "tract", "bg", "cd", "sldu"]),
     default="county", show_default=True, help="Geo level to ingest")
@opt("-y", "--year", type=int, default=2024, show_default=True, help="TIGER vintage year")
@opt("-s", "--state", multiple=True, help="State FIPS (required for sub-state levels). "
     "Pass multiple to iterate; omit to process all 50+1.")
@opt("-p", "--pct", type=float, default=0.05, show_default=True,
     help="Fraction of vertices to keep after simplification (0..1)")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory for TopoJSON")
@flag("-f", "--force", help="Re-simplify even if output exists")
@opt("-w", "--water-state", multiple=True, help="Erase this state's TIGER AREAWATER (rivers, bays) "
     "from the polygons, clipping them to the shoreline. Default: `polygons.WATER_STATES` (per-state "
     "levels: just the state being built, if listed; none for `-l state`)")
def polygons_cmd(level, year, state, pct, out_dir, force, water_state):
    """Download TIGER shapefiles and emit simplified TopoJSON.

    Examples:
      hhvs polygons -l county                  # nationwide counties → county_2024.json
      hhvs polygons -l cousub -s 34            # NJ MCDs → cousub_34_2024.json
      hhvs polygons -l place  -s 06            # CA places → place_06_2024.json
      hhvs polygons -l tract  -s 34            # NJ tracts → tract_34_2024.json
      hhvs polygons -l cd     -s 34            # NJ congressional districts → cd_34_2024.json
      hhvs polygons -l sldu   -s 34            # NJ legislative districts → sldu_34_2024.json
    """
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    needs_state = level in ("cousub", "place", "tract", "bg", "cd", "sldu")
    if needs_state:
        states = state or ALL_STATE_FIPS
    else:
        states = (None,)
    for st in states:
        # Nationwide state outlines: no water erase by default (no visible
        # gain at that scale, and it bloats the file).
        water = water_state or (
            [] if level == "state"
            else sorted(polygons.WATER_STATES) if st is None
            else [st] if st in polygons.WATER_STATES
            else []
        )
        polygons.build(
            level=level, year=year, state_fips=st, out_dir=out, pct=pct, force=force,
            water_states=tuple(water),
        )



@cli.command("wards")
@opt("-p", "--pct", type=float, default=0.15, show_default=True, help="Fraction of vertices to keep after simplification (0..1)")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory for TopoJSON")
@flag("-f", "--force", help="Rebuild even if output exists")
@arg("states", nargs=-1)
def wards_cmd(pct, out_dir, force, states):
    """Build municipal-ward TopoJSON + tract→ward crosswalk weights.

    Example: `hhvs wards 34` → `wards_34.json`, `ward_tracts_34.json`
    (requires `munis.json`).
    """
    munis = json.loads((Path(WWW_DATA) / "munis.json").read_text())
    for st in states or ("34",):
        polygons.build_wards(st, munis, Path(out_dir), pct=pct, force=force)
        # Unsimplified wards (written by `build_wards`) → tract weights.
        apportion.build_ward_crosswalk(st, Path(RAW) / "wards" / "tmp" / f"wards_{st}.geojson", Path(out_dir))


@cli.command("juris")
@opt("-p", "--pct", type=float, default=0.15, show_default=True, help="Commissioner-district polygons: fraction of vertices to keep")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@opt("-y", "--year", type=int, default=2024, show_default=True, help="ACS 5Y vintage")
@flag("-f", "--force", help="Re-fetch commissioner-district layers")
@arg("states", nargs=-1)
def juris_cmd(pct, out_dir, year, force, states):
    """Jurisdictions (state → ward, congressional / legislative / commissioner
    districts) with ACS totals and page paths: `juris_<state>.json`, plus
    `cocom_<state>.json` polygons and `outlines_<state>.json` (county / state
    outlines for OG cards).

    Needs `hhvs wards` (ward polygons) and `hhvs polygons -l cd|sldu` inputs.
    """
    for st in states or ("34",):
        juris.build_cocom_topojson(st, Path(out_dir), pct=pct, force=force)
        juris.build_outlines_topojson(st, Path(out_dir), year=year)
        juris.build(st, year, Path(out_dir), force=False)


@cli.command("transit")
@opt("-b", "--bus", default=Path(RAW) / "gtfs" / "njt-bus-g2-20261218.zip", show_default=True, type=click.Path(exists=True, path_type=Path), help="NJ TRANSIT bus schedule (developer \"G2\" GTFS zip)")
@opt("-d", "--day", type=click.DateTime(["%Y-%m-%d"]), default="2027-01-12", show_default=True, help="Service day to describe: an ordinary Tuesday-Thursday")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@opt("-r", "--rail", default=Path(RAW) / "gtfs" / "njt-rail-20261218.zip", show_default=True, type=click.Path(exists=True, path_type=Path), help="NJ TRANSIT rail schedule (public GTFS zip)")
@opt("-R", "--riders", default=Path(DATA) / "transit" / "bus_riders.json", show_default=True, type=click.Path(exists=True, path_type=Path), help="Average riders by bus route and year")
@arg("state", default="34")
def transit_cmd(bus, day, out_dir, rail, riders, state):
    """Homes near rail and (frequent) buses, by region: `transit_<state>.json`,
    with `transit_routes_<state>.json` and `rail_<state>.json`."""
    transit.build(state, bus, rail, riders, day.date(), Path(out_dir))


@cli.command("rail-times")
@opt("-d", "--day", type=click.DateTime(["%Y-%m-%d"]), default="2027-01-12", show_default=True, help="A weekday to describe; the Saturday and Sunday after it come too")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@opt("-r", "--rail", default=Path(RAW) / "gtfs" / "njt-rail-20261218.zip", show_default=True, type=click.Path(exists=True, path_type=Path), help="NJ TRANSIT rail schedule (public GTFS zip)")
@arg("state", default="34")
def rail_times_cmd(day, out_dir, rail, state):
    """Each NJ TRANSIT station's departures by direction, on a weekday, Saturday
    and Sunday: `rail_times_<state>.json`."""
    from datetime import timedelta
    wd = day.date()
    sat = wd + timedelta(days=(5 - wd.weekday()) % 7)
    transit.build_rail_times(state, rail, {"weekday": wd, "saturday": sat, "sunday": sat + timedelta(days=1)}, Path(out_dir))


@cli.command("rail-map")
@opt("-d", "--day", type=click.DateTime(["%Y-%m-%d"]), default="2027-01-12", show_default=True, help="Service day: an ordinary Tuesday-Thursday")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@opt("-r", "--rail", default=Path(RAW) / "gtfs" / "njt-rail-20261218.zip", show_default=True, type=click.Path(exists=True, path_type=Path), help="NJ TRANSIT rail schedule (public GTFS zip)")
@arg("state", default="34")
def rail_map_cmd(day, out_dir, rail, state):
    """Rail stations and lines (named, with trains a day), for the map: `rail_<state>.json`.
    `hhvs transit` writes it too."""
    transit.build_rail_map(state, rail, day.date(), Path(out_dir))


@cli.command("bus-map")
@opt("-b", "--bus", default=Path(RAW) / "gtfs" / "njt-bus-g2-20261218.zip", show_default=True, type=click.Path(exists=True, path_type=Path), help="NJ TRANSIT bus schedule (developer \"G2\" GTFS zip)")
@opt("-d", "--day", type=click.DateTime(["%Y-%m-%d"]), default="2027-01-12", show_default=True, help="Service day: an ordinary Tuesday-Thursday")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@arg("state", default="34")
def bus_map_cmd(bus, day, out_dir, state):
    """NJ TRANSIT bus routes and stops, for the map: `bus_<state>.json`."""
    transit.build_bus_map(state, bus, day.date(), Path(out_dir))


@cli.command("tract-shares")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@arg("state", default="34")
def tract_shares_cmd(out_dir, state):
    """Each tract's households and car-free households, latest 5-year ACS
    (`tract_cf_<state>.json`): small enough for the sketch map at the top of
    a page, which can't wait for the full tract table."""
    import json
    import pandas as pd

    src = Path(out_dir) / f"b08201_5y_tract_{state}.parquet"
    df = pd.read_parquet(src, columns=["year", "geoid", "hh_size", "n_vehicles", "estimate"])
    year = int(df.year.max())
    df = df[(df.year == year) & (df.hh_size == -1) & df.n_vehicles.isin([-1, 0])]
    wide = df.pivot(index="geoid", columns="n_vehicles", values="estimate").fillna(0).astype(int)
    tracts = {g: [int(r[-1]), int(r[0])] for g, r in wide.iterrows()}
    out = Path(out_dir) / f"tract_cf_{state}.json"
    out.write_text(json.dumps({"year": year, "note": "geoid: [households, car-free households]", "tracts": tracts}, separators=(",", ":")) + "\n")
    err(f"wrote {out}: {len(tracts)} tracts, ACS 5-year {year}; {out.stat().st_size:,} bytes")


@cli.command("crash-stats")
@opt("-f", "--first", type=int, default=2021, show_default=True, help="First year")
@opt("-l", "--last", type=int, default=2023, show_default=True, help="Last year")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@arg("state", default="34")
def crash_stats_cmd(first, last, out_dir, state):
    """Crashes, deaths, injuries and disabled vehicles a year, per jurisdiction
    (`crashes_<state>.json`), from the crashes project's NJDOT tables. Needs
    `hhvs juris` output."""
    crashes.build(state, first, last, Path(out_dir))


@cli.command("electeds-snapshot")
@opt("-r", "--ref", default="HEAD", show_default=True, help="Commit to copy")
@arg("repo", type=click.Path(exists=True, file_okay=False, path_type=Path))
@arg("states", nargs=-1)
def electeds_snapshot_cmd(ref, repo, states):
    """Copy officials from a clone of hudcostreets/electeds (REPO), as of a
    commit, to `data/officials/electeds_<state>.json`.

    \b
      hhvs electeds-snapshot ../electeds && hhvs electeds && hhvs sources
    """
    for st in states or ("34",):
        electeds.snapshot(st, repo, ref)


@cli.command("pronouns")
@arg("states", nargs=-1)
def pronouns_cmd(states):
    """Pronouns for the snapshot's people with Wikidata ids (one query to
    Wikidata), to `data/officials/pronouns_<state>.json`; `hhvs electeds`
    adds them to the index."""
    for st in states or ("34",):
        electeds.fetch_pronouns(st)


@cli.command("electeds")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
@arg("states", nargs=-1)
def electeds_cmd(out_dir, states):
    """Elected officials index (`electeds_<state>.json`), from the electeds
    project's snapshot (refresh it with `hhvs electeds-snapshot`).

    Needs `hhvs juris` output.
    """
    for st in states or ("34",):
        electeds.build(st, Path(out_dir))


@cli.command("sources")
@opt("-o", "--out-dir", default=WWW_DATA, show_default=True, help="Output directory")
def sources_cmd(out_dir):
    """Sources registry (`data/sources.yml` + each place's officials sources) → `sources.json`."""
    sources.build(Path(out_dir))


if __name__ == "__main__":
    cli()
