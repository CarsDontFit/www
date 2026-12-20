"""Jurisdictions: every region an elected official can represent, with the
ACS household / vehicle totals the counters scale by.

Kinds (keys are ``<kind>:<id>``):

- ``state:34``, ``county:34017``, ``muni:3401732250`` (county subdivision):
  ACS publishes these directly.
- ``ward:3401736000-E`` (``hhvs wards``), ``cd:3408`` (TIGER CD119),
  ``ld:34033`` (TIGER SLDU), ``cocom:34017-5`` (county commissioner
  districts): ACS has no tables for them, so their totals are apportioned
  from tracts by 2020-block housing units (`apportion.tract_weights`).

Each also gets a page path (``/nj/hudson/hoboken/ward-2``) and its parent
(for breadcrumbs). Output: ``www/public/data/juris_<state>.json``.
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from functools import partial
from pathlib import Path

import pandas as pd

from hhvs.apportion import block_regions, tract_weights
from hhvs.paths import PROCESSED, RAW, WWW_DATA
from hhvs.polygons import (
    _cached_get,
    _erase_water_args,
    _mapshaper,
    areawater_zips,
    download_zip,
)

err = partial(print, file=sys.stderr)

STATE_SLUGS = {"34": "nj"}


def slugify(s: str) -> str:
    s = s.lower().replace("&", " and ").replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


# ── County commissioner districts ────────────────────────────────────────────
#
# Most NJ counties elect commissioners at-large. Of the districted ones, only
# Hudson publishes a current district layer (redrawn 2022; layer data last
# edited 2026-02-06). Atlantic's machine-readable lines (NJOGIS) predate its
# 2022 redistricting, and Essex's are unconfirmed, so both are left out: their
# district commissioners map to the whole county for now.


@dataclass(frozen=True)
class CocomSource:
    state: str
    county: str
    name: str       # county name
    url: str        # ArcGIS FeatureServer layer
    field: str      # district-number attribute


COCOM_SOURCES = [
    CocomSource(
        "34", "017", "Hudson",
        "https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Hudson_County_Commissioner_Districts/FeatureServer/4",
        "NAME",
    ),
]


def cocom_geojson(state: str, force: bool = False) -> Path:
    """Unsimplified commissioner districts for `state` (GeoJSON, `GEOID` =
    ``<state><county>-<n>``)."""
    out = Path(RAW) / "cocom" / f"cocom_{state}.geojson"
    features = []
    for src in (s for s in COCOM_SOURCES if s.state == state):
        raw = _cached_get(
            f"{src.url}/query?where=1%3D1&outFields={src.field}&outSR=4326&f=geojson",
            Path(RAW) / "cocom" / f"{slugify(src.name)}.geojson",
            force=force,
        )
        for f in json.loads(raw.read_text())["features"]:
            n = str(f["properties"][src.field]).strip()
            features.append({
                "type": "Feature",
                "properties": {
                    "GEOID": f"{src.state}{src.county}-{n}",
                    "NAME": f"{src.name} County Commissioner District {n}",
                    "COUNTY": f"{src.state}{src.county}",
                },
                "geometry": f["geometry"],
            })
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    return out


def build_cocom_topojson(state: str, out_dir: Path, pct: float, force: bool = False) -> Path:
    """`cocom_<state>.json`: commissioner districts, clipped to the shoreline."""
    src = cocom_geojson(state, force=force)
    out = Path(out_dir) / f"cocom_{state}.json"
    water = areawater_zips(state)
    _mapshaper(
        "-i", str(src), *map(str, water), "combine-files",
        *_erase_water_args(src.stem, water),
        "-simplify", "weighted", f"{pct}", "keep-shapes", f"target={src.stem}",
        "-o", "format=topojson", "id-field=GEOID", "precision=0.00001", f"target={src.stem}", str(out),
    )
    err(f"wrote {out} ({out.stat().st_size:,} bytes)")
    return out


def build_outlines_topojson(state: str, out_dir: Path, year: int = 2024, pct: float = 0.05) -> Path:
    """`outlines_<state>.json`: the state's counties (`county` layer) and
    their union (`state` layer), shoreline-clipped and heavily simplified:
    context for OG cards, which can't afford the national county file."""
    zip_path = download_zip("county", year, None)
    layer = zip_path.stem
    water = areawater_zips(state)
    out = Path(out_dir) / f"outlines_{state}.json"
    _mapshaper(
        "-i", str(zip_path), *map(str, water), "combine-files",
        "-filter", f"STATEFP == '{state}'", f"target={layer}",
        *_erase_water_args(layer, water),
        "-simplify", "weighted", f"{pct}", "keep-shapes", f"target={layer}",
        "-filter-fields", "GEOID,NAME", f"target={layer}",
        "-rename-layers", "county", f"target={layer}",
        "-dissolve", "target=county", "+", "name=state",
        "-each", f"GEOID = '{state}'", "target=state",
        "-o", "format=topojson", "id-field=GEOID", "precision=0.0001", "target=county,state", str(out),
    )
    err(f"wrote {out} ({out.stat().st_size:,} bytes)")
    return out


def tiger_geojson(level: str, state: str, year: int = 2024) -> Path:
    """Unsimplified TIGER polygons (GeoJSON, `GEOID` + `NAMELSAD`)."""
    zip_path = download_zip(level, year, state)
    out = Path(RAW) / "tiger" / "tmp" / f"{level}_{state}_{year}.geojson"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True)
        _mapshaper("-i", str(zip_path), "-filter-fields", "GEOID,NAMELSAD", "-o", "format=geojson", str(out))
    return out


# ── ACS totals ───────────────────────────────────────────────────────────────


STATS = ("hh", "cf", "v4", "veh", "pop")


def acs_totals(level: str, state: str, year: int) -> pd.DataFrame:
    """Per-geoid households, car-free and 4+-vehicle households, vehicles (4+
    counted as 4), population, for one ACS 5Y level/year within `state`."""
    b = pd.read_parquet(
        Path(PROCESSED) / f"b08201_5y_{level}.parquet",
        columns=["year", "geoid", "name", "hh_size", "n_vehicles", "estimate"],
        filters=[("year", "==", year), ("hh_size", "==", -1)],
    )
    b = b[b.geoid.str.startswith(state)]
    piv = b.pivot_table(index=["geoid", "name"], columns="n_vehicles", values="estimate", aggfunc="sum").fillna(0)
    out = pd.DataFrame({
        "hh": piv[-1],
        "cf": piv[0],
        "v4": piv[4],
        "veh": piv[1] + 2 * piv[2] + 3 * piv[3] + 4 * piv[4],
    }).reset_index().set_index("geoid")
    p = pd.read_parquet(
        Path(PROCESSED) / f"b01003_5y_{level}.parquet",
        columns=["year", "geoid", "population"],
        filters=[("year", "==", year)],
    )
    p = p[p.geoid.str.startswith(state)].set_index("geoid")["population"]
    out["pop"] = p.reindex(out.index).fillna(0)
    return out


def _stats(row) -> dict:
    return {k: int(round(row[k])) for k in STATS}


def apportioned(tracts: pd.DataFrame, weights: dict[str, list[tuple[str, float]]]) -> dict[str, dict]:
    """Σ tract totals × housing-unit weight, per region."""
    out = {}
    for region, pairs in weights.items():
        acc = dict.fromkeys(STATS, 0.0)
        for tract, w in pairs:
            if tract in tracts.index:
                r = tracts.loc[tract]
                for k in acc:
                    acc[k] += float(r[k]) * w
        out[region] = {**{k: int(round(v)) for k, v in acc.items()}, "tracts": len(pairs)}
    return out


def _ordinal_district(name: str) -> str:
    """"Congressional District 8" → "8"; "State Senate District 33" → "33"."""
    m = re.search(r"(\d+)\s*$", name)
    if not m:
        raise ValueError(f"no district number in {name!r}")
    return str(int(m[1]))


def build(state: str, year: int, out_dir: Path, force: bool = False) -> Path:
    """Write `juris_<state>.json`."""
    st_slug = STATE_SLUGS[state]
    munis = json.loads((Path(WWW_DATA) / "munis.json").read_text())
    counties = [r for r in json.loads((Path(WWW_DATA) / "counties.json").read_text()) if r[0] == state]

    err(f"ACS 5Y {year} totals")
    st = acs_totals("state", state, year)
    co = acs_totals("county", state, year)
    cs = acs_totals("cousub", state, year)
    tr = acs_totals("tract", state, year)

    juris: dict[str, dict] = {}
    srow = st.loc[state]
    juris[f"state:{state}"] = {"name": srow["name"], "path": f"/{st_slug}", **_stats(srow)}

    county_slug: dict[str, str] = {}
    for sf, cf, name in counties:
        geoid = sf + cf
        short = re.sub(r"\s+County$", "", name)
        county_slug[geoid] = slugify(short)
        juris[f"county:{geoid}"] = {
            "name": f"{short} County",
            "path": f"/{st_slug}/{county_slug[geoid]}",
            "parent": f"state:{state}",
            **(_stats(co.loc[geoid]) if geoid in co.index else {}),
        }

    # Munis: county subdivisions; slug = short name, or "<short>-<type>" when
    # two in one county share a short name (e.g. Washington borough/township).
    rows = [r for r in munis if r[1] == "c" and r[0].startswith(state)]
    seen: dict[tuple[str, str], int] = {}
    for geoid, _, short, typ in rows:
        seen[(geoid[:5], slugify(short))] = seen.get((geoid[:5], slugify(short)), 0) + 1
    muni_path: dict[str, str] = {}
    for geoid, _, short, typ in rows:
        cgeoid = geoid[:5]
        slug = slugify(short) if seen[(cgeoid, slugify(short))] == 1 else slugify(f"{short} {typ}")
        muni_path[geoid] = f"{juris[f'county:{cgeoid}']['path']}/{slug}"
        juris[f"muni:{geoid}"] = {
            "name": f"{short} {typ}".strip() if seen[(cgeoid, slugify(short))] > 1 else short,
            "type": typ,
            "path": muni_path[geoid],
            "parent": f"county:{cgeoid}",
            **(_stats(cs.loc[geoid]) if geoid in cs.index else {}),
        }

    # Wards (`hhvs wards` must have run: its unsimplified output feeds this).
    wards_src = Path(RAW) / "wards" / "tmp" / f"wards_{state}.geojson"
    ward_names = {f["properties"]["GEOID"]: f["properties"] for f in json.loads(wards_src.read_text())["features"]}
    for wid, st_ in apportioned(tr, tract_weights(state, wards_src, "wards")).items():
        props = ward_names[wid]
        muni = props["MUNI"]
        w = wid.split("-", 1)[1]
        juris[f"ward:{wid}"] = {
            "name": props["NAME"],
            "path": f"{muni_path[muni]}/ward-{slugify(w)}",
            "parent": f"muni:{muni}",
            **st_,
        }

    for kind, level, label in (("cd", "cd", "Congressional District"), ("ld", "sldu", "Legislative District")):
        src = tiger_geojson(level, state)
        names = {f["properties"]["GEOID"]: f["properties"]["NAMELSAD"] for f in json.loads(src.read_text())["features"]}
        for gid, st_ in apportioned(tr, tract_weights(state, src, kind)).items():
            n = _ordinal_district(names[gid])
            juris[f"{kind}:{gid}"] = {
                "name": f"{label} {n}",
                "path": f"/{st_slug}/{kind}-{n}",
                "parent": f"state:{state}",
                **st_,
            }

    cocom_src = cocom_geojson(state, force=force)
    cocom_props = {f["properties"]["GEOID"]: f["properties"] for f in json.loads(cocom_src.read_text())["features"]}
    for gid, st_ in apportioned(tr, tract_weights(state, cocom_src, "cocom")).items():
        props = cocom_props[gid]
        n = gid.split("-", 1)[1]
        juris[f"cocom:{gid}"] = {
            "name": props["NAME"],
            "path": f"{juris[f'county:{props['COUNTY']}']['path']}/district-{n}",
            "parent": f"county:{props['COUNTY']}",
            **st_,
        }

    # Overlaps: for each county / muni / ward, the districts its housing
    # units fall in (share of its 2020 housing units, ≥ 1%), so pages can
    # list everyone who represents it.
    layers = {
        "muni": block_regions(state, tiger_geojson("cousub", state), "muni"),
        "ward": block_regions(state, wards_src, "wards"),
        "cd": block_regions(state, tiger_geojson("cd", state), "cd"),
        "ld": block_regions(state, tiger_geojson("sldu", state), "ld"),
        "cocom": block_regions(state, cocom_src, "cocom"),
    }
    region_hu: dict[str, int] = {}
    pair_hu: dict[tuple[str, str], int] = {}
    for block, (hu, _) in layers["cd"].items():
        if not hu:
            continue
        here = {"county": f"county:{block[:5]}"}
        for kind in ("muni", "ward"):
            g = layers[kind].get(block, (0, ""))[1]
            if g:
                here[kind] = f"{kind}:{g}"
        for outer in here.values():
            region_hu[outer] = region_hu.get(outer, 0) + hu
            for kind in ("cd", "ld", "cocom"):
                g = layers[kind].get(block, (0, ""))[1]
                if g:
                    pair_hu[(outer, f"{kind}:{g}")] = pair_hu.get((outer, f"{kind}:{g}"), 0) + hu
    for (outer, inner), hu in sorted(pair_hu.items()):
        share = hu / region_hu[outer]
        if share >= 0.01 and outer in juris:
            juris[outer].setdefault("in", {})[inner] = round(share, 3)

    # Apportioned layers that tile the state should sum to ~the state total.
    for kind in ("cd", "ld"):
        hh = sum(v["hh"] for k, v in juris.items() if k.startswith(f"{kind}:"))
        err(f"check: Σ {kind} households = {hh:,} vs state {juris[f'state:{state}']['hh']:,}")
    paths = [v["path"] for v in juris.values()]
    dups = sorted({p for p in paths if paths.count(p) > 1})
    if dups:
        raise ValueError(f"duplicate page paths: {dups[:10]}")

    out = Path(out_dir) / f"juris_{state}.json"
    out.write_text(json.dumps({"year": year, "release": "5Y", "juris": juris}, separators=(",", ":")) + "\n")
    counts: dict[str, int] = {}
    for k in juris:
        counts[k.split(":")[0]] = counts.get(k.split(":")[0], 0) + 1
    err(f"wrote {out}: {counts}, {out.stat().st_size:,} bytes")
    return out
