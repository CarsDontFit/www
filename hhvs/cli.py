"""hhvs CLI: fetch + build + export ACS B08201 data."""

from __future__ import annotations

import sys
from functools import partial
from pathlib import Path

import pandas as pd
from click import Choice, group, option
from utz.cli import flag, opt
from pandas import DataFrame, concat

from hhvs import b01003, b08201
from hhvs.b08201 import fetch_release
from hhvs.census import ALL_STATE_FIPS, Geo, FIPS_STATE
from hhvs.paths import PROCESSED, RAW, WWW_DATA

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
@opt("-l", "--level", type=Choice(["state", "county", "place", "cousub"]), multiple=True,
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
                if lvl == "cousub" and rel == "1Y":
                    continue  # county subdivisions only available in 5Y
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
@opt("-l", "--level", type=Choice(["state", "county", "place", "cousub"]), multiple=True)
@opt("-r", "--release", type=Choice(["1Y", "5Y"]), multiple=True)
@opt("-c", "--cache-dir", default=RAW, show_default=True)
@opt("-o", "--out-dir", default=PROCESSED, show_default=True)
def build_cmd(level, release, cache_dir, out_dir):
    """Combine cached raw JSON into long-format parquet under data/processed/."""
    levels = level or ("state", "county", "place", "cousub")
    releases = release or ("1Y", "5Y")
    Path(out_dir).mkdir(parents=True, exist_ok=True)

    for rel in releases:
        years = (
            [y for y in ACS1_YEARS if y not in ACS1_SKIP_YEARS] if rel == "1Y" else ACS5_YEARS
        )
        dataset = f"acs/acs{rel[0]}"
        for lvl in levels:
            if lvl == "cousub" and rel == "1Y":
                continue
            for table_name, mod in [("b08201", b08201), ("b01003", b01003)]:
                dfs = []
                for yr in years:
                    df = _build_one(mod, dataset, yr, lvl, cache_dir)
                    if df is not None and not df.empty:
                        dfs.append(df)
                if not dfs:
                    err(f"  ! no data for {rel} {lvl} ({table_name})")
                    continue
                out = concat(dfs, ignore_index=True)
                path = Path(out_dir) / f"{table_name}_{rel.lower()}_{lvl}.parquet"
                out.to_parquet(path, index=False)
                err(f"wrote {path}: {len(out):,} rows")


def _build_one(mod, dataset: str, year: int, level: str, cache_dir: str) -> DataFrame | None:
    """Read all cached responses for (dataset, year, level) and concat to one frame."""
    if level == "state":
        return mod.fetch_release(dataset, year, Geo.state(), level, cache_dir, cached_only=True)
    if level == "county":
        return mod.fetch_release(dataset, year, Geo.county(), level, cache_dir, cached_only=True)
    if level == "place":
        return mod.fetch_release(dataset, year, Geo.place(), level, cache_dir, cached_only=True)
    if level != "cousub":
        raise ValueError(level)
    parts = []
    for st in ALL_STATE_FIPS:
        df = mod.fetch_release(dataset, year, Geo.county_subdivision(st), level, cache_dir, cached_only=True)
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
        df = pd.read_parquet(p)
        # B08201 has `estimate`; B01003 has `population`. Drop suppressed cells.
        value_col = "estimate" if "estimate" in df.columns else "population"
        df = df.dropna(subset=[value_col])
        constants = {
            c: df[c].iloc[0]
            for c in ["release", "geo_level"]
            if df[c].nunique() == 1
        }
        level = constants.get("geo_level")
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
        df = df.assign(**narrow)

        if level in ("place", "cousub"):
            # Split per-state — first 2 chars of GEOID = state FIPS.
            df = df.assign(_st=df["geoid"].str[:2])
            for st, group in df.groupby("_st"):
                out = Path(out_dir) / f"{p.stem}_{st}.parquet"
                _write_parquet(group.drop(columns=["_st"]), out)
        else:
            out = Path(out_dir) / (p.stem + ".parquet")
            _write_parquet(df, out)


def _write_parquet(df: DataFrame, out: Path) -> None:
    # snappy because hyparquet doesn't support zstd without an optional plugin.
    df.to_parquet(out, index=False, compression="snappy")
    size = out.stat().st_size
    err(f"wrote {out}: {len(df):,} rows, {size:,} bytes ({size / 1e6:.2f} MB)")


if __name__ == "__main__":
    cli()
