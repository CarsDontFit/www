"""TIGER polygon ingest: download, simplify, and emit GeoJSON/TopoJSON.

Source: https://www2.census.gov/geo/tiger/TIGER<YEAR>/

Layout:
- <YEAR>/COUNTY/tl_<YEAR>_us_county.zip                 (one nationwide file)
- <YEAR>/COUSUB/tl_<YEAR>_<state>_cousub.zip            (per state)
- <YEAR>/PLACE/tl_<YEAR>_<state>_place.zip              (per state)
- <YEAR>/TRACT/tl_<YEAR>_<state>_tract.zip              (per state)

We cache raw zips under ``data/raw/tiger/`` and shell out to mapshaper for
topology-preserving simplification, emitting compact TopoJSON to
``www/public/data/<level>[_<state>]_<year>.json``.

mapshaper has to be installed globally (``pnpm add -g mapshaper``).
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from functools import partial
from os.path import exists, getsize, join
from pathlib import Path

import httpx

from hhvs.paths import RAW, WWW_DATA

err = partial(print, file=sys.stderr)

TIGER_BASE = "https://www2.census.gov/geo/tiger"

# (level → (TIGER subdir, per-state-required, output basename pattern))
_LEVEL_SPEC: dict[str, tuple[str, bool, str]] = {
    "state":  ("STATE",  False, "state_{year}.json"),
    "county": ("COUNTY", False, "county_{year}.json"),
    "cousub": ("COUSUB", True,  "cousub_{state}_{year}.json"),
    "place":  ("PLACE",  True,  "place_{state}_{year}.json"),
    "tract":  ("TRACT",  True,  "tract_{state}_{year}.json"),
}


def tiger_zip_url(level: str, year: int, state_fips: str | None) -> str:
    subdir, per_state, _ = _LEVEL_SPEC[level]
    if per_state:
        if not state_fips:
            raise ValueError(f"level={level!r} requires a state FIPS")
        name = f"tl_{year}_{state_fips}_{level}.zip"
    else:
        name = f"tl_{year}_us_{level}.zip"
    return f"{TIGER_BASE}/TIGER{year}/{subdir}/{name}"


def tiger_zip_cache_path(level: str, year: int, state_fips: str | None) -> Path:
    cache_dir = Path(RAW) / "tiger" / f"TIGER{year}" / level
    cache_dir.mkdir(parents=True, exist_ok=True)
    suffix = state_fips if state_fips else "us"
    return cache_dir / f"tl_{year}_{suffix}_{level}.zip"


def output_path(level: str, year: int, state_fips: str | None, out_dir: Path) -> Path:
    _, per_state, pattern = _LEVEL_SPEC[level]
    name = pattern.format(year=year, state=state_fips or "us")
    if not per_state and "{state}" in pattern:
        raise AssertionError("inconsistent level spec")
    return Path(out_dir) / name


def download_zip(level: str, year: int, state_fips: str | None, force: bool = False) -> Path:
    """Download (and cache) the raw TIGER zip for one (level, year, state)."""
    dest = tiger_zip_cache_path(level, year, state_fips)
    if dest.exists() and not force and dest.stat().st_size > 0:
        err(f"cached: {dest} ({dest.stat().st_size:,} bytes)")
        return dest
    url = tiger_zip_url(level, year, state_fips)
    err(f"GET {url}")
    with httpx.stream("GET", url, follow_redirects=True, timeout=120.0) as r:
        r.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        with tmp.open("wb") as f:
            for chunk in r.iter_bytes(chunk_size=65536):
                f.write(chunk)
        tmp.rename(dest)
    err(f"wrote {dest} ({dest.stat().st_size:,} bytes)")
    return dest


def simplify_to_topojson(
    zip_path: Path,
    out_path: Path,
    pct: float,
    keep_fields: tuple[str, ...] = ("GEOID", "NAME", "STATEFP", "ALAND"),
) -> None:
    """Run mapshaper to simplify the shapefile inside `zip_path` and write
    a compact TopoJSON to `out_path`.

    `pct` is the fraction of vertices to keep (0..1). 0.05 ≈ 95% reduction.
    """
    if shutil.which("mapshaper") is None:
        raise RuntimeError(
            "mapshaper not found on PATH. Install with `pnpm add -g mapshaper`."
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fields_arg = ",".join(keep_fields)
    cmd = [
        "mapshaper",
        "-i", str(zip_path),
        "-simplify", f"weighted", f"{pct}", "keep-shapes",
        "-filter-fields", fields_arg,
        "-o", "format=topojson", "id-field=GEOID", str(out_path),
    ]
    err("RUN " + " ".join(cmd))
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stderr)
        raise RuntimeError(f"mapshaper failed (exit {res.returncode})")
    if res.stderr:
        # mapshaper writes progress info to stderr; surface it.
        sys.stderr.write(res.stderr)
    err(f"wrote {out_path} ({out_path.stat().st_size:,} bytes)")


def build(
    level: str,
    year: int,
    state_fips: str | None,
    out_dir: Path,
    pct: float,
    force: bool,
) -> Path:
    """Download + simplify one (level, year, state) into `out_dir`."""
    if level not in _LEVEL_SPEC:
        raise ValueError(f"unknown level {level!r}")
    out = output_path(level, year, state_fips, out_dir)
    if out.exists() and not force:
        err(f"exists: {out} (use --force to rebuild)")
        return out
    zip_path = download_zip(level, year, state_fips, force=False)
    simplify_to_topojson(zip_path, out, pct=pct)
    return out
