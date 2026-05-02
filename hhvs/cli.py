"""hhvs CLI: fetch + build + export ACS B08201 data."""

from __future__ import annotations

import sys
from functools import partial
from pathlib import Path

import pandas as pd
from click import Choice, group, option
from utz.cli import flag, opt
from pandas import DataFrame, concat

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
    """Fetch (and cache) raw API responses for one (dataset, year, level)."""
    err(f"\n=== {dataset} {year} {level} ===")
    if level == "state":
        # One request covers all states
        fetch_release(dataset, year, Geo.state(), level, cache_dir)
        return
    for st in states:
        if level == "county":
            geo = Geo.county(st)
        elif level == "place":
            geo = Geo.place(st)
        elif level == "cousub":
            geo = Geo.county_subdivision(st)
        else:
            raise ValueError(level)
        try:
            fetch_release(dataset, year, geo, level, cache_dir)
        except Exception as e:
            err(f"  ! {FIPS_STATE.get(st, st)}: {e}")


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
            dfs = []
            for yr in years:
                df = _build_one(dataset, yr, lvl, cache_dir)
                if df is not None and not df.empty:
                    dfs.append(df)
            if not dfs:
                err(f"  ! no data for {rel} {lvl}")
                continue
            out = concat(dfs, ignore_index=True)
            path = Path(out_dir) / f"b08201_{rel.lower()}_{lvl}.parquet"
            out.to_parquet(path, index=False)
            err(f"wrote {path}: {len(out):,} rows")


def _build_one(dataset: str, year: int, level: str, cache_dir: str) -> DataFrame | None:
    """Read all cached responses for (dataset, year, level) and concat to one frame."""
    if level == "state":
        return fetch_release(dataset, year, Geo.state(), level, cache_dir, cached_only=True)
    parts = []
    for st in ALL_STATE_FIPS:
        if level == "county":
            geo = Geo.county(st)
        elif level == "place":
            geo = Geo.place(st)
        elif level == "cousub":
            geo = Geo.county_subdivision(st)
        else:
            raise ValueError(level)
        df = fetch_release(dataset, year, geo, level, cache_dir, cached_only=True)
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

    The web app loads these via hyparquet — far more compact than JSON
    and lazily loadable column-by-column.
    """
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    in_path = Path(in_dir)
    parquets = sorted(in_path.glob("b08201_*.parquet"))
    if not parquets:
        err(f"no parquet files under {in_path}")
        return
    for p in parquets:
        df = pd.read_parquet(p)
        df = df.dropna(subset=["estimate"])
        # Re-derive these from filename in the front-end; saves space.
        constants = {
            c: df[c].iloc[0]
            for c in ["release", "geo_level"]
            if df[c].nunique() == 1
        }
        df = df.drop(columns=list(constants.keys()))
        # Narrow integer dtypes — keeps file size down AND avoids INT64 →
        # JS BigInt on the browser side (which makes `===` comparisons against
        # plain numbers silently fail).
        df = df.assign(
            year=df["year"].astype("int16"),
            hh_size=df["hh_size"].astype("int8"),
            n_vehicles=df["n_vehicles"].astype("int8"),
            estimate=df["estimate"].astype("Int32"),
            moe=df["moe"].astype("Int32"),
        )
        out = Path(out_dir) / (p.stem + ".parquet")
        # snappy because hyparquet (browser-side reader) doesn't support zstd
        # without the optional `hyparquet-compressors` plugin.
        df.to_parquet(out, index=False, compression="snappy")
        size = out.stat().st_size
        err(f"wrote {out}: {len(df):,} rows, {size:,} bytes ({size / 1e6:.2f} MB)")


if __name__ == "__main__":
    cli()
