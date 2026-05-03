"""B08201: Household Size by Vehicles Available.

Universe: Households

Schema (30 estimates, ACS table B08201):

  001: Total
  002-006: by N vehicles {0, 1, 2, 3, 4+} (universe: all households)
  007: 1-person households (subtotal)
    008-012: 1-person households by N vehicles {0, 1, 2, 3, 4+}
  013: 2-person households (subtotal)
    014-018: 2-person households by N vehicles
  019: 3-person households
    020-024: 3-person households by N vehicles
  025: 4+-person households
    026-030: 4+-person households by N vehicles

Each estimate has a corresponding margin-of-error (`_M` suffix vs `_E`).

Long-format output: one row per (release, year, geo_id, hh_size, n_vehicles).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pandas as pd
from pandas import DataFrame

from hhvs.census import Geo, fetch

# (column_id, hh_size, n_vehicles)
# hh_size: None=any, 1, 2, 3, 4=4-or-more
# n_vehicles: None=any, 0, 1, 2, 3, 4=4-or-more
COLUMNS: list[tuple[str, int | None, int | None]] = [
    ("B08201_001", None, None),
    ("B08201_002", None, 0),
    ("B08201_003", None, 1),
    ("B08201_004", None, 2),
    ("B08201_005", None, 3),
    ("B08201_006", None, 4),
    ("B08201_007", 1, None),
    ("B08201_008", 1, 0),
    ("B08201_009", 1, 1),
    ("B08201_010", 1, 2),
    ("B08201_011", 1, 3),
    ("B08201_012", 1, 4),
    ("B08201_013", 2, None),
    ("B08201_014", 2, 0),
    ("B08201_015", 2, 1),
    ("B08201_016", 2, 2),
    ("B08201_017", 2, 3),
    ("B08201_018", 2, 4),
    ("B08201_019", 3, None),
    ("B08201_020", 3, 0),
    ("B08201_021", 3, 1),
    ("B08201_022", 3, 2),
    ("B08201_023", 3, 3),
    ("B08201_024", 3, 4),
    ("B08201_025", 4, None),
    ("B08201_026", 4, 0),
    ("B08201_027", 4, 1),
    ("B08201_028", 4, 2),
    ("B08201_029", 4, 3),
    ("B08201_030", 4, 4),
]
ESTIMATE_VARS = [f"{c}E" for c, _, _ in COLUMNS]
MOE_VARS = [f"{c}M" for c, _, _ in COLUMNS]
ALL_VARS = ESTIMATE_VARS + MOE_VARS


@dataclass(frozen=True)
class GeoLevel:
    """A combination of geography level + ACS release that the Census API supports."""
    name: str  # 'state', 'county', 'place', 'cousub'
    api_for: str  # the value used in the API `for=` clause


GEO_LEVELS: dict[str, GeoLevel] = {
    "state": GeoLevel("state", "state"),
    "county": GeoLevel("county", "county"),
    "place": GeoLevel("place", "place"),
    "cousub": GeoLevel("cousub", "county subdivision"),
    "tract": GeoLevel("tract", "tract"),
}


def _build_geoid(level: str, row: dict) -> str:
    """Build a stable, hierarchical FIPS-based GEOID for a row."""
    if level == "state":
        return row["state"]
    if level == "county":
        return row["state"] + row["county"]
    if level == "place":
        return row["state"] + row["place"]
    if level == "cousub":
        return row["state"] + row["county"] + row["county subdivision"]
    if level == "tract":
        return row["state"] + row["county"] + row["tract"]
    raise ValueError(f"Unknown geo level: {level}")


def fetch_release(
    dataset: str,
    year: int,
    geo: Geo,
    geo_level: str,
    cache_dir: Path | str,
    cached_only: bool = False,
    force: bool = False,
) -> DataFrame:
    """Fetch B08201 (estimates + MOEs) for one (dataset, year, geo) and return long format.

    Returns a DataFrame with columns:
      release, year, geo_level, geoid, name, hh_size, n_vehicles, estimate, moe
    """
    rows = fetch(dataset, year, ALL_VARS, geo, cache_dir=cache_dir, cached_only=cached_only, force=force)
    if not rows:
        return DataFrame(
            columns=["release", "year", "geo_level", "geoid", "name",
                     "hh_size", "n_vehicles", "estimate", "moe"]
        )

    release = "5Y" if "acs5" in dataset else "1Y" if "acs1" in dataset else dataset

    out = []
    for r in rows:
        geoid = _build_geoid(geo_level, r)
        name = r["NAME"]
        for col_id, hh_size, n_veh in COLUMNS:
            est_str = r.get(f"{col_id}E")
            moe_str = r.get(f"{col_id}M")
            est = _parse_int(est_str)
            moe = _parse_int(moe_str)
            out.append(
                dict(
                    release=release,
                    year=year,
                    geo_level=geo_level,
                    geoid=geoid,
                    name=name,
                    hh_size=hh_size if hh_size is not None else -1,
                    n_vehicles=n_veh if n_veh is not None else -1,
                    estimate=est,
                    moe=moe,
                )
            )
    df = DataFrame(out)
    # Use -1 → NA for hh_size/n_vehicles ("any") so consumers can filter
    # cleanly; estimate/moe are nullable Int64.
    df["estimate"] = df["estimate"].astype("Int64")
    df["moe"] = df["moe"].astype("Int64")
    return df


def _parse_int(s) -> int | None:
    """Census API returns sentinel values for suppressed/null cells.

    -666666666 / -888888888 / -999999999 etc. all mean "no data". We map
    them to None.
    """
    if s is None:
        return None
    try:
        i = int(s)
    except (ValueError, TypeError):
        return None
    if i <= -100_000_000:
        return None
    return i
