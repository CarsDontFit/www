"""Block groups: households by vehicles available (B25044) and population (B01003).

B08201 (household size by vehicles) stops at tracts; B25044 (tenure by
vehicles) goes down to block groups. Its owner and renter households by 0 / 1 /
2 / 3 / 4 / 5+ vehicles sum to the same 0 / 1 / 2 / 3 / 4+ buckets as B08201's
all-households rows (`hh_size` -1), so the map reads both alike. There is no
household-size split.

The rows come from the ACS table-based summary files (one pipe-delimited file
per table, every geography), not the Data API, which wants a key for the
county-by-county block-group calls:
https://www.census.gov/programs-surveys/acs/data/summary-file.html

MOEs of sums are the root of the summed squared MOEs (the Census Bureau's
approximation).
"""

from __future__ import annotations

import sys
from functools import partial
from math import sqrt
from pathlib import Path

import httpx
import pandas as pd
from pandas import DataFrame

err = partial(print, file=sys.stderr)

SF_URL = "https://www2.census.gov/programs-surveys/acs/summary_file/{year}/table-based-SF/data/5YRData/acsdt5y{year}-{table}.dat"
UA = "cars.dont.fit data build (https://cars.dont.fit)"

# n_vehicles (-1 = all households) → B25044 cells summed: 003-008 owners, 010-015 renters.
BUCKETS: dict[int, list[int]] = {
    -1: [1],
    0: [3, 10],
    1: [4, 11],
    2: [5, 12],
    3: [6, 13],
    4: [7, 8, 14, 15],
}


def summary_file(table: str, year: int, cache_dir: Path) -> Path:
    """The table's 5-year summary file, downloaded once into `cache_dir`."""
    path = cache_dir / f"acsdt5y{year}-{table}.dat"
    if not path.exists():
        url = SF_URL.format(year=year, table=table)
        err(f"downloading {url}")
        cache_dir.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".part")
        with httpx.stream("GET", url, headers={"User-Agent": UA}, timeout=600) as r:
            r.raise_for_status()
            with tmp.open("wb") as f:
                for chunk in r.iter_bytes():
                    f.write(chunk)
        tmp.rename(path)
    return path


def _block_groups(path: Path, state: str) -> DataFrame:
    """The state's block-group rows (summary level 150), geoid as the 12-digit FIPS."""
    df = pd.read_csv(path, sep="|", dtype={"GEO_ID": str})
    df = df[df.GEO_ID.str.startswith(f"1500000US{state}")]
    return df.assign(geoid=df.GEO_ID.str[9:]).drop(columns="GEO_ID").set_index("geoid")


def _name(geoid: str) -> str:
    tract = int(geoid[5:11])
    t = f"{tract // 100}" + (f".{tract % 100:02d}" if tract % 100 else "")
    return f"Block Group {geoid[11]} · Census Tract {t}"


def _cell(df: DataFrame, table: str, kind: str, n: int):
    """Census sentinels (≤ -100M: suppressed / not applicable) → NA."""
    s = df[f"{table.upper()}_{kind}{n:03d}"]
    return s.where(s > -100_000_000)


def vehicles(year: int, state: str, cache_dir: Path) -> DataFrame:
    """B08201-shaped rows (`hh_size` -1) for the state's block groups."""
    df = _block_groups(summary_file("b25044", year, cache_dir), state)
    out = []
    for n_veh, cells in BUCKETS.items():
        est = sum(_cell(df, "b25044", "E", c) for c in cells)
        moe = sum(_cell(df, "b25044", "M", c) ** 2 for c in cells) ** .5
        out.append(DataFrame(dict(hh_size=-1, n_vehicles=n_veh, estimate=est, moe=moe.round()), index=df.index))
    return _rows(pd.concat(out), year, ["estimate", "moe"])


def population(year: int, state: str, cache_dir: Path) -> DataFrame:
    df = _block_groups(summary_file("b01003", year, cache_dir), state)
    return _rows(DataFrame(dict(population=_cell(df, "b01003", "E", 1), moe=_cell(df, "b01003", "M", 1)), index=df.index), year, ["population", "moe"])


def _rows(df: DataFrame, year: int, ints: list[str]) -> DataFrame:
    df = df.reset_index()
    df.insert(0, "release", "5Y")
    df.insert(1, "year", year)
    df.insert(2, "geo_level", "bg")
    df.insert(4, "name", df.geoid.map(_name))
    return df.astype({c: "Int64" for c in ints})
