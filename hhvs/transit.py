"""Transit near home, for every region: how many homes are close to a rail
station, to a bus stop, and to a bus that comes often.

From NJ TRANSIT's schedules as https://njt.hccs.dev processes them: one build
of its statewide schedule files (`NJT_BUILD`), each describing an ordinary
weekday, Saturday and Sunday it picks. Plus PATH and PATCO stations
(`data/transit/stations.yml`), which NJ TRANSIT's schedules don't have.
Distances are straight lines from 2020 Census blocks' internal points, weighted
by their housing units, so a region's figures describe its homes, not its land.

- **Near rail**: a station within `RAIL_M` (½ mile, about a 10-minute walk).
- **Near a bus**: a stop with weekday service within `BUS_M` (¼ mile).
- **Near a frequent bus**: such a stop with the build's `frequentPerHour` (4)
  or more buses an hour in its `midday` hours. Each side of a street is its own
  stop, so that's one direction's buses, all routes together.

Schedules, not what actually ran. Only NJ TRANSIT's buses (including ones that
private companies run for it): other private buses, jitneys and ferries aren't
in its schedule.

Inputs, downloaded once into `data/raw/njt/`: the build's `rail-stations`,
`rail-times`, `bus-map` and `bus-stops`, and riders by route and year
(`routes.json`).

Outputs, in `www/public/data/`:

- `transit_<state>.json`: `regions` by `juris_<state>.json` key or tract GEOID,
  as rows of `cols`.
- `transit_bg_<state>.json`: the same, by block-group GEOID.
- `transit_routes_<state>.json`: bus routes by region, and every route's name,
  trips and riders.
- `rail_<state>.json`: stations (with the regions they're in) and line shapes,
  for the map.
- `rail_times_<state>.json`: njt's `rail-times`, as is: each NJ TRANSIT
  station's departures on the weekday, Saturday and Sunday, by direction.
- `bus_<state>.json`: njt's `bus-map`, as is: bus route shapes and stops, for
  the map.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from functools import partial
from pathlib import Path

import httpx
import numpy as np
import pandas as pd
import yaml

from hhvs.apportion import block_regions, blocks_csv
from hhvs.httpfile import USER_AGENT, download
from hhvs.juris import cocom_geojson, tiger_geojson
from hhvs.paths import DATA, RAW
from hhvs.polygons import _mapshaper

err = partial(print, file=sys.stderr)

NJT = "https://njt.hccs.dev"
#: The njt schedule build these figures describe. `hhvs transit -b latest`
#: uses the newest and prints its id, to pin here.
NJT_BUILD = "20261218-1523-B_20261203T192509Z-6b11c215-317771_r2"
PRODUCTS = ("rail-stations", "rail-times", "bus-map", "bus-stops")

MILE_M = 1609.344
RAIL_M = MILE_M / 2
BUS_M = MILE_M / 4

M_PER_DEG_LAT = 111_045.0
M_PER_DEG_LON = 111_320.0

COLS = ("rail", "railMi", "bus", "freq", "perHour")


def latest_build() -> str:
    r = httpx.get(f"{NJT}/api/schedule", headers={"User-Agent": USER_AGENT}, timeout=60)
    r.raise_for_status()
    return r.json()["latest"]


def njt_files(build: str, cache_dir: Path) -> dict[str, dict]:
    """The build's products, and riders by route (`riders`), downloaded once into `cache_dir`."""
    out = {
        name: json.loads(download(f"{NJT}/api/schedule/{build}/{name}.json", cache_dir / build / f"{name}.json").read_text())
        for name in PRODUCTS
    }
    out["riders"] = json.loads(download(f"{NJT}/data/routes.json", cache_dir / "routes.json").read_text())
    return out


def xy(lon, lat, lat0: float) -> tuple[np.ndarray, np.ndarray]:
    return np.asarray(lon, float) * M_PER_DEG_LON * np.cos(np.radians(lat0)), np.asarray(lat, float) * M_PER_DEG_LAT


def extra_stations() -> tuple[pd.DataFrame, list[dict]]:
    """PATH and PATCO, from `data/transit/stations.yml`."""
    rows, lines = [], []
    for sys_ in yaml.safe_load((Path(DATA) / "transit" / "stations.yml").read_text()).values():
        at = sys_["stations"]
        rows += [{"name": n, "lat": lat, "lon": lon, "trips": None, "kind": "metro", "operator": sys_["operator"]} for n, (lat, lon) in at.items()]
        lines += [{"kind": "metro", "name": sys_["operator"], "path": simplify([(at[n][1], at[n][0]) for n in line])} for line in sys_["lines"]]
    return pd.DataFrame(rows), lines


def simplify(coords: list[tuple[float, float]], tol: float = 0.0004) -> list[list[float]]:
    """Douglas-Peucker, in degrees (≈ 40 m)."""
    pts = np.array(coords)
    keep = np.zeros(len(pts), bool)
    keep[[0, -1]] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        a, b, mid = pts[i], pts[j], pts[i + 1:j]
        d = b - a
        n = np.hypot(*d)
        dist = np.hypot(*(mid - a).T) if n == 0 else np.abs(d[0] * (mid[:, 1] - a[1]) - d[1] * (mid[:, 0] - a[0])) / n
        k = int(dist.argmax())
        if dist[k] > tol:
            keep[i + 1 + k] = True
            stack += [(i, i + 1 + k), (i + 1 + k, j)]
    return [[round(x, 4), round(y, 4)] for x, y in pts[keep]]


def all_rail(rail: dict) -> tuple[pd.DataFrame, list[dict]]:
    """NJ TRANSIT's stations and lines (njt's `rail-stations`), with PATH's and PATCO's."""
    njt = pd.DataFrame(rail["stations"])
    njt["lon"], njt["lat"] = njt["at"].str[0], njt["at"].str[1]
    njt["operator"] = "NJ TRANSIT"
    more, more_lines = extra_stations()
    stations = pd.concat([njt[["name", "lat", "lon", "trips", "kind", "operator"]], more], ignore_index=True)
    stations["id"] = [f"s{i}" for i in range(len(stations))]
    lines = [{k: ln[k] for k in ("kind", "name", "trips", "path") if k in ln} for ln in rail["lines"]]
    return stations, lines + more_lines


def bus_stops(bus: dict) -> pd.DataFrame:
    """njt's `bus-stops` rows, with `per_hour`: midday buses an hour.

    The file rounds that to 0.1. The midday buses are a whole number, and
    buses-over-hours values are more than 0.1 apart, so the count comes back
    exactly; figures then match those from the schedule itself."""
    stops = pd.DataFrame(bus["stops"], columns=bus["cols"])
    hours = bus["midday"][1] - bus["midday"][0]
    stops["per_hour"] = (stops.perHour * hours).round() / hours
    if not ((stops.per_hour - stops.perHour).abs() <= .05 + 1e-9).all():
        raise ValueError("bus-stops' perHour isn't midday buses over midday hours, rounded to 0.1")
    return stops


def point_regions(points: pd.DataFrame, layers: dict[str, Path], name: str) -> dict[str, dict[str, str]]:
    """Per point `id`: {kind: region GEOID}, from unsimplified `layers`."""
    tmp = Path(RAW) / "transit" / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    src = tmp / f"{name}.csv"
    points[["id", "lon", "lat"]].to_csv(src, index=False)
    out: dict[str, dict[str, str]] = defaultdict(dict)
    for kind, polys in layers.items():
        joined = tmp / f"{name}_{kind}.csv"
        _mapshaper("-i", str(src), "string-fields=id", "-points", "x=lon", "y=lat", "-join", str(polys), "fields=GEOID", "-o", str(joined))
        j = pd.read_csv(joined, dtype=str).dropna(subset=["GEOID"])
        for i, g in zip(j.id, j.GEOID):
            out[i][kind] = g
    return out


def region_layers(state: str) -> dict[str, Path]:
    return {
        "muni": tiger_geojson("cousub", state),
        "ward": Path(RAW) / "wards" / "tmp" / f"wards_{state}.geojson",
        "cd": tiger_geojson("cd", state),
        "ld": tiger_geojson("sldu", state),
        "cocom": cocom_geojson(state),
    }


def region_keys(ids: dict[str, str]) -> list[str]:
    """A point's jurisdiction keys, from `point_regions`' ids: its county (from its muni) first."""
    ks = [f"{k}:{g}" for k, g in ids.items()]
    return ([f"county:{ids['muni'][:5]}"] if "muni" in ids else []) + ks


def write_json(out: Path, obj: dict) -> None:
    out.write_text(json.dumps(obj, separators=(",", ":")) + "\n")


def build(state: str, build_id: str, njt: dict[str, dict], out_dir: Path) -> None:
    layers = region_layers(state)
    joins = {"muni": "muni", "ward": "wards", "cd": "cd", "ld": "ld", "cocom": "cocom"}
    rail, bus = njt["rail-stations"], njt["bus-stops"]
    day = bus["day"]
    if rail["day"] != day:
        raise ValueError(f"rail-stations describes {rail['day']}, bus-stops {day}")
    freq = bus["frequentPerHour"]

    stations, lines = all_rail(rail)
    stops = bus_stops(bus)
    err(f"njt build {build_id}, {day}: {len(stops):,} bus stops, {len(bus['patterns']):,} stop patterns; {len(stations)} stations")

    # ── Each block's nearest station, and best bus stop within ¼ mile ──
    blocks = pd.read_csv(blocks_csv(state), dtype={"GEOID20": str})
    lat, lon = blocks.INTPTLAT20.astype(float).to_numpy(), blocks.INTPTLON20.astype(float).to_numpy()
    rail_m = np.empty(len(blocks))
    best = np.full(len(blocks), -1.0)  # buses per hour; -1 = no stop nearby
    order = np.argsort(lat)
    slat, slon, sph = (stops[c].to_numpy() for c in ("lat", "lon", "per_hour"))
    by_lat = np.argsort(slat)
    slat, slon, sph = slat[by_lat], slon[by_lat], sph[by_lat]
    pad = BUS_M / M_PER_DEG_LAT
    for i in range(0, len(order), 1000):
        ix = order[i:i + 1000]
        lat0 = float(lat[ix].mean())
        bx, by = xy(lon[ix], lat[ix], lat0)
        tx, ty = xy(stations.lon, stations.lat, lat0)
        rail_m[ix] = np.hypot(bx[:, None] - tx, by[:, None] - ty).min(axis=1)
        lo, hi = np.searchsorted(slat, [lat[ix].min() - pad, lat[ix].max() + pad])
        if hi > lo:
            px, py = xy(slon[lo:hi], slat[lo:hi], lat0)
            near = np.hypot(bx[:, None] - px, by[:, None] - py) <= BUS_M
            best[ix] = np.where(near, sph[lo:hi], -1.0).max(axis=1)
    blocks["rail_m"], blocks["best"] = rail_m, best

    # ── Roll up to regions ──
    region_of = {k: block_regions(state, layers[k], joins[k]) for k in layers}
    keys: dict[str, pd.Series] = {
        "state": pd.Series(f"state:{state}", index=blocks.index),
        "county": "county:" + blocks.GEOID20.str[:5],
        "tract": blocks.GEOID20.str[:11],
        "bg": blocks.GEOID20.str[:12],
    }
    for kind, by_block in region_of.items():
        ids = blocks.GEOID20.map(lambda b: by_block.get(b, (0, ""))[1])
        keys[kind] = (kind + ":" + ids).where(ids != "")
    hu = blocks.HOUSING20.astype(float).to_numpy()

    def weighted_median(v: np.ndarray, w: np.ndarray) -> float:
        o = np.argsort(v)
        return float(v[o][np.searchsorted(np.cumsum(w[o]), w.sum() / 2)])

    regions: dict[str, list] = {}
    bgs: dict[str, list] = {}
    for kind, key in keys.items():
        for k, g in blocks.groupby(key):
            w = hu[g.index]
            r, b = g.rail_m.to_numpy(), g.best.to_numpy()
            total = w.sum()
            if not total:
                continue
            (bgs if kind == "bg" else regions)[k] = [
                round(float(w[r <= RAIL_M].sum() / total), 3),
                round(weighted_median(r, w) / MILE_M, 2),
                round(float(w[b >= 0].sum() / total), 3),
                round(float(w[b >= freq].sum() / total), 3),
                # Typical home's best nearby stop; null = none within ¼ mile.
                (lambda m: round(m, 2) if m >= 0 else None)(weighted_median(b, w)),
            ]

    meta = {
        "day": day, "schedule": build_id, "railMiles": 0.5, "busMiles": 0.25,
        "midday": bus["midday"], "frequentPerHour": freq,
    }
    out_dir = Path(out_dir)
    out = out_dir / f"transit_{state}.json"
    write_json(out, {**meta, "cols": COLS, "regions": regions})
    err(f"wrote {out}: {len(regions)} regions, {out.stat().st_size:,} bytes")
    # Block groups: only the block-group map wants them.
    out = out_dir / f"transit_bg_{state}.json"
    write_json(out, {**meta, "cols": COLS, "regions": bgs})
    err(f"wrote {out}: {len(bgs)} block groups, {out.stat().st_size:,} bytes")
    err(f"state: {dict(zip(COLS, regions[f'state:{state}']))}")

    # ── Stations and lines ──
    where = point_regions(stations, layers, "stations")
    out = out_dir / f"rail_{state}.json"
    write_json(out, {
        "day": day,
        "schedule": build_id,
        "stations": [
            {"name": s.name_, "operator": s.operator, "kind": s.kind, "at": [round(s.lon, 5), round(s.lat, 5)],
             **({"trips": int(s.trips)} if pd.notna(s.trips) else {}), "in": region_keys(where.get(s.id, {}))}
            for s in stations.rename(columns={"name": "name_"}).itertuples()
        ],
        "lines": lines,
    })
    err(f"wrote {out}: {len(stations)} stations, {len(lines)} lines, {out.stat().st_size:,} bytes")

    # ── Routes by region: a route's buses that stop in a region to pick people up ──
    where = point_regions(stops, layers, "bus_stops")
    stop_keys = [region_keys(where.get(i, {})) for i in stops.id]
    in_region: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for p in bus["patterns"]:
        for k in {k for i in p["stops"] for k in stop_keys[i]}:
            in_region[k][p["route"]] += p["trips"]
    riders = njt["riders"]["routes"]
    info = {}
    for rid, r in bus["routes"].items():
        by_year = riders.get(r["short"], {}).get("by_year", {})
        latest = max((y for y, v in by_year.items() if v.get("wk")), default=None)
        info[rid] = {
            "name": r["name"], "trips": r["trips"],
            **({"riders": by_year[latest]["wk"], "year": int(latest)} if latest else {}),
        }
    out = out_dir / f"transit_routes_{state}.json"
    write_json(out, {
        "day": day,
        "schedule": build_id,
        "routes": info,
        "regions": {k: [[r, n] for r, n in sorted(v.items(), key=lambda t: (-t[1], t[0]))] for k, v in sorted(in_region.items())},
    })
    err(f"wrote {out}: {len(info)} routes ({sum('riders' in v for v in info.values())} with riders), {out.stat().st_size:,} bytes")

    # ── njt's rail times and bus map, as is ──
    for name, file in (("rail-times", f"rail_times_{state}.json"), ("bus-map", f"bus_{state}.json")):
        out = out_dir / file
        write_json(out, njt[name])
        err(f"wrote {out} (njt's {name}): {out.stat().st_size:,} bytes")
