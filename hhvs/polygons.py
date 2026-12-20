"""TIGER polygon ingest: download, simplify, and emit GeoJSON/TopoJSON.

Source: https://www2.census.gov/geo/tiger/TIGER<YEAR>/

Layout:
- <YEAR>/COUNTY/tl_<YEAR>_us_county.zip                 (one nationwide file)
- <YEAR>/COUSUB/tl_<YEAR>_<state>_cousub.zip            (per state)
- <YEAR>/PLACE/tl_<YEAR>_<state>_place.zip              (per state)
- <YEAR>/TRACT/tl_<YEAR>_<state>_tract.zip              (per state)
- <YEAR>/CD/tl_<YEAR>_<state>_cd119.zip                 (per state)
- <YEAR>/SLDU/tl_<YEAR>_<state>_sldu.zip                (per state)

We cache raw zips under ``data/raw/tiger/`` and shell out to mapshaper for
topology-preserving simplification, emitting compact TopoJSON to
``www/public/data/<level>[_<state>]_<year>.json``.

mapshaper has to be installed globally (``pnpm add -g mapshaper``).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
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
    # 119th Congress districts; state legislative districts (upper chamber —
    # NJ's Senate and Assembly share one set of 40 districts).
    "cd":     ("CD",     True,  "cd_{state}_{year}.json"),
    "sldu":   ("SLDU",   True,  "sldu_{state}_{year}.json"),
}

# TIGER file-name tokens that differ from the level name.
_FILE_TOKEN = {"cd": "cd119"}

# Levels whose TIGER files lack `NAME`; mapshaper copies it from this field.
_NAME_FIELD = {"cd": "NAMELSAD", "sldu": "NAMELSAD"}


def tiger_zip_url(level: str, year: int, state_fips: str | None) -> str:
    subdir, per_state, _ = _LEVEL_SPEC[level]
    token = _FILE_TOKEN.get(level, level)
    if per_state:
        if not state_fips:
            raise ValueError(f"level={level!r} requires a state FIPS")
        name = f"tl_{year}_{state_fips}_{token}.zip"
    else:
        name = f"tl_{year}_us_{token}.zip"
    return f"{TIGER_BASE}/TIGER{year}/{subdir}/{name}"


def tiger_zip_cache_path(level: str, year: int, state_fips: str | None) -> Path:
    cache_dir = Path(RAW) / "tiger" / f"TIGER{year}" / level
    cache_dir.mkdir(parents=True, exist_ok=True)
    suffix = state_fips if state_fips else "us"
    # Named as on the server: mapshaper names the layer after the zip's stem.
    return cache_dir / f"tl_{year}_{suffix}_{_FILE_TOKEN.get(level, level)}.zip"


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


# ── Water ─────────────────────────────────────────────────────────────────────
#
# TIGER/Line legal boundaries run out into water: Hudson County tracts, munis
# and the county itself reach the NY state line mid-river. (The "cartographic
# boundary" cb_*_500k files don't help: they're clipped to a simplified US
# coastline that treats the Hudson, Newark Bay, etc. as inland.) Erasing each
# county's TIGER AREAWATER bodies ≥ WATER_MIN_M2 clips polygons to the
# shoreline; the threshold skips ponds, which would only add holes and bytes.
WATER_MIN_M2 = 1_000_000
# States whose builds erase water by default (per-state levels: that state's
# water; nationwide county/state files: all of these states' water). Each
# state costs one AREAWATER download per county.
WATER_STATES: frozenset[str] = frozenset({"34"})


def areawater_zips(state_fips: str, year: int = 2024, force: bool = False) -> list[Path]:
    """Every county's (cached) TIGER AREAWATER zip, for one state."""
    import json

    counties = json.loads((Path(WWW_DATA) / "counties.json").read_text())
    return [
        _cached_get(
            f"{TIGER_BASE}/TIGER{year}/AREAWATER/tl_{year}_{sf}{cf}_areawater.zip",
            Path(RAW) / "tiger" / f"TIGER{year}" / "areawater" / f"tl_{year}_{sf}{cf}_areawater.zip",
            force,
        )
        for sf, cf, _ in counties
        if sf == state_fips
    ]


def _erase_water_args(target: str, water: list[Path]) -> list[str]:
    """mapshaper args erasing `water` (loaded via `combine-files` alongside
    `target`, so each is a layer named by its file stem) from `target`."""
    if not water:
        return []
    return [
        "-merge-layers", f"target={','.join(p.stem for p in water)}", "name=water", "force",
        "-filter", f"AWATER >= {WATER_MIN_M2}", "target=water",
        "-erase", "water", f"target={target}",
        "-filter", "remove-empty", f"target={target}",
    ]


def simplify_to_topojson(
    zip_path: Path,
    out_path: Path,
    pct: float,
    keep_fields: tuple[str, ...] = ("GEOID", "NAME", "STATEFP", "ALAND"),
    water: list[Path] | None = None,
    name_field: str | None = None,
) -> None:
    """Run mapshaper to simplify the shapefile inside `zip_path` and write
    a compact TopoJSON to `out_path`, first erasing `water` (AREAWATER zips).

    `pct` is the fraction of vertices to keep (0..1). 0.05 ≈ 95% reduction.
    """
    if shutil.which("mapshaper") is None:
        raise RuntimeError(
            "mapshaper not found on PATH. Install with `pnpm add -g mapshaper`."
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fields_arg = ",".join(keep_fields)
    water = water or []
    layer = zip_path.stem
    name_args = ["-each", f"NAME = {name_field}", f"target={layer}"] if name_field else []
    cmd = [
        "mapshaper",
        "-i", str(zip_path), *map(str, water), *(["combine-files"] if water else []),
        *name_args,
        *_erase_water_args(layer, water),
        "-simplify", "weighted", f"{pct}", "keep-shapes", f"target={layer}",
        "-filter-fields", fields_arg, f"target={layer}",
        "-o", "format=topojson", "id-field=GEOID", f"target={layer}", str(out_path),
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
    water_states: tuple[str, ...] = (),
) -> Path:
    """Download + simplify one (level, year, state) into `out_dir`, erasing
    the water of `water_states` (see `areawater_zips`)."""
    if level not in _LEVEL_SPEC:
        raise ValueError(f"unknown level {level!r}")
    out = output_path(level, year, state_fips, out_dir)
    if out.exists() and not force:
        err(f"exists: {out} (use --force to rebuild)")
        return out
    zip_path = download_zip(level, year, state_fips, force=False)
    water = [z for st in water_states for z in areawater_zips(st, year)]
    simplify_to_topojson(zip_path, out, pct=pct, water=water, name_field=_NAME_FIELD.get(level))
    return out


# ── Wards ─────────────────────────────────────────────────────────────────────
#
# Base layer: 2020 Census voting districts (VTDs), whose names embed the ward
# (e.g. "Hoboken city ward 4 voting district 1"). No current statewide ward
# layer exists (NJOGIS's is 2019-20, "mature support"), so counties with a
# newer authoritative source replace their VTD-derived wards wholesale.

VTD_URL = f"{TIGER_BASE}/TIGER2020PL/LAYER/VTD/2020/tl_2020_{{state}}_vtd20.zip"


@dataclass(frozen=True)
class WardOverride:
    state: str
    county: str
    name: str
    url: str        # ArcGIS FeatureServer layer
    field: str      # "<Muni> Ward <W>" attribute


WARD_OVERRIDES = [
    # Hudson County Elections dashboard ("Boundaries redistricted 2022"):
    # https://hudsoncogis.maps.arcgis.com/apps/dashboards/0c233d4460d14f0e9ccdc2ac29f4aa4e
    WardOverride(
        "34", "017", "hudson",
        "https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Hudson_County_Municipal_Wards/FeatureServer/21",
        "MUNI_Ward",
    ),
]


def _cached_get(url: str, dest: Path, force: bool) -> Path:
    if dest.exists() and dest.stat().st_size > 0 and not force:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    err(f"GET {url}")
    r = httpx.get(url, follow_redirects=True, timeout=120.0)
    r.raise_for_status()
    dest.write_bytes(r.content)
    return dest


def _mapshaper(*args: str) -> None:
    cmd = ["mapshaper", *args]
    err("RUN " + " ".join(cmd))
    res = subprocess.run(cmd, capture_output=True, text=True)
    sys.stderr.write(res.stderr)
    if res.returncode != 0:
        raise RuntimeError(f"mapshaper failed (exit {res.returncode})")


def build_wards(
    state_fips: str,
    munis: list[list[str]],
    out_dir: Path,
    pct: float,
    force: bool,
    tract_year: int = 2024,
) -> Path:
    """Build `wards_<state>.json`: one polygon per municipal ward.

    Each ward is keyed `<cousubGeoid>-<ward>`, joined to `munis`
    (`munis.json` rows) by name within its county. Needs the state's tract
    polygons (`hhvs polygons -l tract`), whose shoreline the wards share.
    """
    import json

    out = Path(out_dir) / f"wards_{state_fips}.json"
    if out.exists() and not force:
        err(f"exists: {out} (use --force to rebuild)")
        return out
    raw_dir = Path(RAW) / "wards"
    tmp_dir = Path(RAW) / "wards" / "tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    # (county, [name words], ward, geometry) from every source.
    rows: list[tuple[str, list[str], str, dict]] = []

    zip_path = _cached_get(
        VTD_URL.format(state=state_fips),
        Path(RAW) / "tiger" / "TIGER2020PL" / "vtd" / f"tl_2020_{state_fips}_vtd20.zip",
        force=False,
    )
    vtd_json = tmp_dir / f"vtd_wards_{state_fips}.geojson"
    _mapshaper(
        "-i", str(zip_path),
        "-each", r"m = NAME20.match(/^(.*?) ward (\S+)\b/i); MUNI = m ? m[1] : null; WARD = m ? m[2] : null",
        "-filter", "WARD !== null",
        "-dissolve", "MUNI,WARD,COUNTYFP20",
        "-proj", "wgs84",
        "-o", "format=geojson", str(vtd_json),
    )
    overrides = [o for o in WARD_OVERRIDES if o.state == state_fips]
    overridden = {o.county for o in overrides}
    for f in json.loads(vtd_json.read_text())["features"]:
        p = f["properties"]
        if p["COUNTYFP20"] in overridden:
            continue
        rows.append((p["COUNTYFP20"], p["MUNI"].split(), p["WARD"], f["geometry"]))
    for o in overrides:
        src = _cached_get(
            f"{o.url}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson",
            raw_dir / f"{o.name}.geojson",
            force=force,
        )
        for f in json.loads(src.read_text())["features"]:
            m = re.match(r"^(.*?) Ward (\S+)$", f["properties"][o.field])
            if not m:
                raise ValueError(f"{o.name}: unparseable {o.field}={f['properties'][o.field]!r}")
            rows.append((o.county, m[1].split(), m[2], f["geometry"]))

    # Match on "<short> <type>" (VTD names) or "<short>" (override names),
    # case-insensitively.
    by_name: dict[tuple[str, str], tuple[str, str]] = {}
    for geoid, lvl, short, typ in (r[:4] for r in munis):
        if lvl != "c" or geoid[:2] != state_fips:
            continue
        by_name[(geoid[2:5], f"{short} {typ}".strip().lower())] = (geoid, short)
        by_name.setdefault((geoid[2:5], short.lower()), (geoid, short))

    features, unmatched = [], []
    for county, words, ward, geom in rows:
        # Some VTD names carry a sub-municipal qualifier before "ward" (e.g.
        # "Salem city East ward 1"); peel trailing words into the ward label.
        hit = None
        for i in range(len(words), 0, -1):
            hit = by_name.get((county, " ".join(words[:i]).lower()))
            if hit:
                ward = " ".join(words[i:] + [ward])
                break
        if hit is None:
            unmatched.append(f"{county}:{' '.join(words)}")
            continue
        muni_geoid, short = hit
        gid = f"{muni_geoid}-{ward.replace(' ', '')}"
        features.append({
            "type": "Feature",
            "properties": {"GEOID": gid, "NAME": f"{short} Ward {ward}", "MUNI": muni_geoid},
            "geometry": geom,
        })
    if unmatched:
        err(f"unmatched munis ({len(set(unmatched))}): {sorted(set(unmatched))}")
    # County-wide sources include ward-less munis as a lone "Ward 1".
    per_muni: dict[str, int] = {}
    for f in features:
        per_muni[f["properties"]["MUNI"]] = per_muni.get(f["properties"]["MUNI"], 0) + 1
    features = [f for f in features if per_muni[f["properties"]["MUNI"]] > 1]
    merged = tmp_dir / f"wards_{state_fips}.geojson"
    merged.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    # The unclipped `merged` feeds the block crosswalk (`apportion`); the map
    # layer is clipped to the shoreline.
    water = areawater_zips(state_fips)
    simplified = tmp_dir / f"wards_{state_fips}_simplified.geojson"
    _mapshaper(
        "-i", str(merged), *map(str, water), "combine-files",
        *_erase_water_args(merged.stem, water),
        "-simplify", "weighted", f"{pct}", "keep-shapes", f"target={merged.stem}",
        "-o", "format=geojson", f"target={merged.stem}", str(simplified),
    )
    # Then to the simplified tracts the map fills: those drop narrow piers,
    # which would otherwise leave ward outlines running over bare water.
    # (Separate run: `-simplify` would simplify the tracts' arcs again.)
    tracts = output_path("tract", tract_year, state_fips, out_dir)
    tract_layer = next(iter(json.loads(tracts.read_text())["objects"]))
    _mapshaper(
        "-i", str(simplified), str(tracts), "combine-files",
        "-clip", tract_layer, f"target={simplified.stem}",
        "-rename-layers", merged.stem, f"target={simplified.stem}",
        "-o", "format=topojson", "id-field=GEOID", "precision=0.00001", f"target={merged.stem}", str(out),
    )
    n_munis = len({f["properties"]["MUNI"] for f in features})
    err(f"wrote {out}: {len(features)} wards in {n_munis} munis, {out.stat().st_size:,} bytes")
    return out


# ── Election districts + officials (Hudson County) ───────────────────────────
#
# Hudson County's elections layer: one polygon per voting district, each
# carrying every official representing it (mayor → US senators). Offices
# like county commissioner / LD / CD vary *within* a muni, so the map looks
# officials up by the district under the cursor.
# TODO: officials belong in the shared `electeds` DB (`$c/hccs/electeds`);
#  this is a snapshot until that ingests local offices.

HUDSON_DISTRICTS_URL = "https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/HC_Wards_and_Committee_Person_Districts/FeatureServer/17"


def _clean(v) -> str | None:
    v = (str(v).strip() if v is not None else "")
    return v or None


_NAME_SUFFIXES = {"Jr.", "Jr", "Sr.", "Sr", "II", "III", "IV"}


def _muni_officials(entries: list[str]) -> list[tuple[str, list[str]]]:
    """Group a district's `AL_CON*` entries ("Name, Role") by role.

    The slots mix at-large members, the district's ward member(s), clerks,
    and role-less council members (e.g. borough councils). Ward members are
    covered by `WARD_CON`, and clerks aren't elected, so both are dropped.
    """
    groups: dict[str, list[str]] = {}
    for e in entries:
        parts = [x.strip() for x in e.split(",")]
        name = parts.pop(0)
        if parts and parts[0] in _NAME_SUFFIXES:
            name = f"{name} {parts.pop(0)}"
        role = ", ".join(parts)
        if re.search(r"clerk", role, re.I) or re.search(r"\bward\b", role, re.I):
            continue
        if re.search(r"at[- ]large", role, re.I):
            key = "At-large"
        elif re.search(r"commissioner", role, re.I):
            key = "Commissioners"
        elif role:
            key = role
        else:
            key = "Council"
        groups.setdefault(key, []).append(name)
    return list(groups.items())


def _ward_council(entries: list[str]) -> list[str]:
    """`WARD_CON*` names, minus muni-wide members some towns list there
    ("…, At-Large", "…, Commissioner" in towns without council wards)."""
    out = []
    for e in entries:
        parts = [x.strip() for x in e.split(",")]
        name = parts.pop(0)
        if parts and parts[0] in _NAME_SUFFIXES:
            name = f"{name} {parts.pop(0)}"
        role = ", ".join(parts)
        if not role or re.search(r"\bward\b|president", role, re.I):
            out.append(name)
    return out


def build_hudson_districts(out_dir: Path, pct: float, force: bool) -> Path:
    """Write `districts_34017.json`: Hudson voting districts + officials."""
    import json

    out = Path(out_dir) / "districts_34017.json"
    if out.exists() and not force:
        err(f"exists: {out} (use --force to rebuild)")
        return out
    src = _cached_get(
        f"{HUDSON_DISTRICTS_URL}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson",
        Path(RAW) / "wards" / "hudson-districts.geojson",
        force=force,
    )
    features = []
    for f in json.loads(src.read_text())["features"]:
        a = f["properties"]
        council = _muni_officials([x for x in (_clean(a.get(f"AL_CON{i}")) for i in range(1, 10)) if x])
        props = {
            "muni": _clean(a["Muni"]),
            "ward": _clean(a["Ward"]),
            "district": _clean(a["District"]),
            "ld": a["LD"], "cd": a["CD"], "hccd": a["HCCD"],
            "mayor": _clean(a["MAYOR"]),
            "council": council,
            "wardCouncil": _ward_council([x for x in (_clean(a["WARD_CON"]), _clean(a["WARD_CON2"])) if x]),
            "commissioner": _clean(a["CountyCommissioner"]),
            "countyExec": _clean(a["CountyExecutive"]),
            "sheriff": _clean(a["CountySheriff"]),
            "stateSenator": _clean(a["StateSenator"]),
            "assembly": [x for x in (_clean(a["Assemblyperson1"]), _clean(a["Assemblyperson2"])) if x],
            "usRep": _clean(a["USRep"]),
            "usSenators": [x for x in (_clean(a["USSenator"]), _clean(a["USSenator2"])) if x],
            "governor": _clean(a["Governor"]),
        }
        features.append({"type": "Feature", "properties": props, "geometry": f["geometry"]})
    tmp = Path(RAW) / "wards" / "tmp" / "hudson-districts.geojson"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    _mapshaper(
        "-i", str(tmp),
        "-simplify", "weighted", f"{pct}", "keep-shapes",
        "-o", "format=topojson", "precision=0.00001", str(out),
    )
    err(f"wrote {out}: {len(features)} districts, {out.stat().st_size:,} bytes")
    return out
