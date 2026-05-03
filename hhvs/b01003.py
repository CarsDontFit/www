"""B01003: Total Population.

Universe: Total population

Trivial 1-column table; we fetch alongside B08201 so per-capita views
can divide vehicle/household counts by population without a second
data join in the browser. Same (release × year × geo) availability as
B08201.
"""

from __future__ import annotations

from pathlib import Path

from pandas import DataFrame

from hhvs.census import Geo, fetch
from hhvs.b08201 import _build_geoid, _parse_int

VARS = ["B01003_001E", "B01003_001M"]


def fetch_release(
    dataset: str,
    year: int,
    geo: Geo,
    geo_level: str,
    cache_dir: Path | str,
    cached_only: bool = False,
    force: bool = False,
) -> DataFrame:
    """Fetch population estimate + MOE for one (dataset, year, geo)."""
    rows = fetch(dataset, year, VARS, geo, cache_dir=cache_dir, cached_only=cached_only, force=force)
    if not rows:
        return DataFrame(
            columns=["release", "year", "geo_level", "geoid", "name", "population", "moe"]
        )

    release = "5Y" if "acs5" in dataset else "1Y" if "acs1" in dataset else dataset
    out = []
    for r in rows:
        out.append(
            dict(
                release=release,
                year=year,
                geo_level=geo_level,
                geoid=_build_geoid(geo_level, r),
                name=r["NAME"],
                population=_parse_int(r.get("B01003_001E")),
                moe=_parse_int(r.get("B01003_001M")),
            )
        )
    df = DataFrame(out)
    df["population"] = df["population"].astype("Int64")
    df["moe"] = df["moe"].astype("Int64")
    return df
