"""Census Data API client.

Reference: https://www.census.gov/data/developers/data-sets.html

Without an API key, calls are limited to 500 requests/IP/day. To register a free
key, see https://api.census.gov/data/key_signup.html and set the `CENSUS_API_KEY`
environment variable.
"""

from __future__ import annotations

import gzip
import json
import os
import sys
from dataclasses import dataclass
from functools import partial
from os.path import join
from pathlib import Path

import re

import httpx

err = partial(print, file=sys.stderr)

API_BASE = "https://api.census.gov/data"
MAX_VARS_PER_REQUEST = 49  # Census API limit is 50; reserve 1 for NAME


@dataclass(frozen=True)
class Geo:
    """A `for=` / `in=` geography spec for the Census Data API."""
    for_clause: str
    in_clause: str | None = None

    @classmethod
    def state(cls, state_fips: str = "*") -> "Geo":
        return cls(for_clause=f"state:{state_fips}")

    @classmethod
    def county(cls, state_fips: str = "*") -> "Geo":
        return cls(for_clause="county:*", in_clause=f"state:{state_fips}")

    @classmethod
    def place(cls, state_fips: str = "*") -> "Geo":
        return cls(for_clause="place:*", in_clause=f"state:{state_fips}")

    @classmethod
    def county_subdivision(cls, state_fips: str, county_fips: str = "*") -> "Geo":
        return cls(
            for_clause="county subdivision:*",
            in_clause=f"state:{state_fips} county:{county_fips}",
        )

    @classmethod
    def tract(cls, state_fips: str, county_fips: str = "*") -> "Geo":
        return cls(
            for_clause="tract:*",
            in_clause=f"state:{state_fips} county:{county_fips}",
        )

    def cache_key(self) -> str:
        ks = self.for_clause.replace(":", "-").replace(" ", "_").replace("*", "all")
        if self.in_clause:
            ki = self.in_clause.replace(":", "-").replace(" ", "_").replace("*", "all")
            return f"{ks}__{ki}"
        return ks


def _api_key() -> str | None:
    return os.environ.get("CENSUS_API_KEY") or None


def _build_url(dataset: str, year: int, vars: list[str], geo: Geo) -> str:
    get = ",".join(["NAME", *vars])
    parts = [f"{API_BASE}/{year}/{dataset}?get={get}", f"for={geo.for_clause}"]
    if geo.in_clause:
        parts.append(f"in={geo.in_clause}")
    return "&".join(parts)


def _keyed(url: str) -> str:
    """`url` with the API key, if any. Only for the request itself: log and raise with `url`."""
    key = _api_key()
    return f"{url}&key={key}" if key else url


_TABLE_RGX = re.compile(r"^([A-Z]\d+)")


def _table_name(vars: list[str]) -> str:
    """Extract the Census table name (e.g. 'B08201') from a variable list.

    Variables are like `B08201_001E` / `B01003_001M`. We use the table
    prefix in the cache path so two tables with the same (dataset, year,
    geo) don't collide on disk.
    """
    if not vars:
        return "unknown"
    m = _TABLE_RGX.match(vars[0])
    return m.group(1).lower() if m else "unknown"


def _cache_path(cache_dir: Path, dataset: str, year: int, geo: Geo, batch_idx: int, table: str) -> Path:
    return cache_dir / f"{dataset.replace('/', '-')}__{year}__{table}__{geo.cache_key()}__b{batch_idx}.json.gz"


def _write_cache(cache_file: Path, payload) -> None:
    """Write `payload` as gzipped JSON to `cache_file`, atomically.

    Without `os.rename`, an interrupted write leaves a truncated `.gz`
    which then fails to decompress on later reads.
    """
    tmp = cache_file.with_suffix(cache_file.suffix + ".tmp")
    with gzip.open(tmp, "wt") as f:
        json.dump(payload, f)
    tmp.replace(cache_file)


def _read_cache(cache_file: Path):
    """Read gzipped JSON cache. Deletes + returns None on corruption.

    Catches a broad `Exception` because corrupt gzips can raise
    `zlib.error` (which is `Exception`-derived but not `OSError`).
    """
    try:
        with gzip.open(cache_file, "rt") as f:
            return json.load(f)
    except Exception as e:
        err(f"  ! corrupt cache {cache_file.name}: {e} — deleting")
        cache_file.unlink()
        return None


def fetch(
    dataset: str,
    year: int,
    vars: list[str],
    geo: Geo,
    cache_dir: Path | str,
    client: httpx.Client | None = None,
    force: bool = False,
    cached_only: bool = False,
) -> list[dict]:
    """Fetch a Census Data API table.

    Auto-batches `vars` into chunks of `MAX_VARS_PER_REQUEST`, caches each
    raw batch response gzipped under `cache_dir`, and returns a list of dicts
    (one per geography) merged across batches and joined on the geo key.

    If `cached_only` is True, no network requests are made; cache misses
    return an empty list.
    """
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    own_client = client is None and not cached_only
    client = client or (None if cached_only else httpx.Client(timeout=60))

    batches = [
        vars[i : i + MAX_VARS_PER_REQUEST]
        for i in range(0, len(vars), MAX_VARS_PER_REQUEST)
    ]
    table = _table_name(vars)
    rows_by_batch: list[list[list[str]]] = []
    try:
        for i, batch_vars in enumerate(batches):
            cache_file = _cache_path(cache_dir, dataset, year, geo, i, table)
            raw = _read_cache(cache_file) if (cache_file.exists() and not force) else None
            if raw is None:
                if cached_only:
                    return []
                url = _build_url(dataset, year, batch_vars, geo)
                err(f"GET {url}")
                resp = client.get(_keyed(url))
                if 400 <= resp.status_code < 500:
                    # 400 = bad params (e.g. dataset/year/geo combo unsupported),
                    # 404 = not found. Either way: no data — cache an empty list.
                    err(f"  {resp.status_code}: skipping (no data for this combo)")
                    _write_cache(cache_file, [])
                    return []
                if resp.status_code != 200:
                    # Not `raise_for_status()`: its message has the full URL, key included.
                    where = resp.headers.get("location", "")
                    hint = " (CENSUS_API_KEY missing, wrong, or not yet activated)" if "key" in where else ""
                    raise RuntimeError(f"{resp.status_code} for GET {url}{' → ' + where if where else ''}{hint}")
                raw = resp.json()
                _write_cache(cache_file, raw)
            rows_by_batch.append(raw)
    finally:
        if own_client and client is not None:
            client.close()

    # If any batch is empty (sentinel for "no data"), the whole query returned nothing.
    if any(not b for b in rows_by_batch):
        return []
    return _merge_batches(rows_by_batch)


def _merge_batches(batches: list[list[list[str]]]) -> list[dict]:
    """Merge a list of Census API responses (each `[header, *rows]`) on geo keys.

    The Census API returns one geography per row; geo identifier columns
    (e.g. `state`, `county`, `place`) appear after the requested variables.
    Multiple batches for the same query return rows in the same order, but
    we merge on geo identifiers to be safe.
    """
    if not batches:
        return []

    merged: dict[tuple, dict] = {}
    for batch in batches:
        if not batch:
            continue
        header, *data_rows = batch
        # Geo identifier columns come after `NAME` and the requested vars.
        # They're whatever isn't NAME or doesn't end in E/M (estimate/MOE markers).
        geo_cols = [
            c for c in header
            if c == "NAME" or not (c.endswith("E") or c.endswith("M"))
        ]
        # NAME is shared but we use the FIPS-style geo identifiers as the merge key
        key_cols = [c for c in geo_cols if c != "NAME"]

        for row in data_rows:
            d = dict(zip(header, row))
            key = tuple(d[c] for c in key_cols)
            if key in merged:
                merged[key].update(d)
            else:
                merged[key] = d

    return list(merged.values())


# ── State FIPS ────────────────────────────────────────────────────────────────

STATE_FIPS: dict[str, str] = {
    "AL": "01", "AK": "02", "AZ": "04", "AR": "05", "CA": "06", "CO": "08",
    "CT": "09", "DE": "10", "DC": "11", "FL": "12", "GA": "13", "HI": "15",
    "ID": "16", "IL": "17", "IN": "18", "IA": "19", "KS": "20", "KY": "21",
    "LA": "22", "ME": "23", "MD": "24", "MA": "25", "MI": "26", "MN": "27",
    "MS": "28", "MO": "29", "MT": "30", "NE": "31", "NV": "32", "NH": "33",
    "NJ": "34", "NM": "35", "NY": "36", "NC": "37", "ND": "38", "OH": "39",
    "OK": "40", "OR": "41", "PA": "42", "RI": "44", "SC": "45", "SD": "46",
    "TN": "47", "TX": "48", "UT": "49", "VT": "50", "VA": "51", "WA": "53",
    "WV": "54", "WI": "55", "WY": "56",
}
FIPS_STATE: dict[str, str] = {v: k for k, v in STATE_FIPS.items()}

# Sorted list of state FIPS, all 50 + DC (excluding territories)
ALL_STATE_FIPS: list[str] = sorted(STATE_FIPS.values())


# ── State → counties helper ───────────────────────────────────────────────────

_STATE_COUNTIES_CACHE: dict[tuple[str, int | None], list[str]] = {}


def state_counties(
    state_fips: str,
    year: int | None = None,
    parquet_path: Path | str | None = None,
) -> list[str]:
    """Return sorted list of 3-char county FIPS within `state_fips`.

    Reads from the cached `b08201_5y_county.parquet`, which is built by
    `cdf build -l county` and covers every (year, state, county) tuple
    we have ACS data for. If `year` is given, only counties present that
    year are returned; otherwise the union across all years.

    Used by tract-level fetch to know which (state, county) pairs to
    iterate over for the API's `in=state:XX county:YYY` clause.
    """
    if parquet_path is None:
        from cdf.paths import PROCESSED
        parquet_path = Path(PROCESSED) / "b08201_5y_county.parquet"
    parquet_path = Path(parquet_path)
    key = (str(parquet_path), year)
    if key in _STATE_COUNTIES_CACHE:
        full = _STATE_COUNTIES_CACHE[key]
    else:
        import pandas as pd
        cols = ["geoid", "year"] if year is not None else ["geoid"]
        df = pd.read_parquet(parquet_path, columns=cols)
        if year is not None:
            df = df[df["year"] == year]
        full = sorted(df["geoid"].drop_duplicates().tolist())
        _STATE_COUNTIES_CACHE[key] = full
    return [g[2:] for g in full if g.startswith(state_fips) and len(g) == 5]
