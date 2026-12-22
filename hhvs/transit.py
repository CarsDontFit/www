"""Transit near home, for every region: how many homes are close to a rail
station, to a bus stop, and to a bus that comes often.

From NJ TRANSIT's schedules (GTFS: buses, and rail with light rail), plus PATH
and PATCO stations (`data/transit/stations.yml`). Distances are straight lines
from 2020 Census blocks' internal points, weighted by their housing units, so a
region's figures describe its homes, not its land.

- **Near rail**: a station within `RAIL_M` (½ mile, about a 10-minute walk).
- **Near a bus**: a stop with weekday service within `BUS_M` (¼ mile).
- **Near a frequent bus**: such a stop with `FREQUENT_PER_HOUR` or more buses an
  hour in the midday hours. Each side of a street is its own stop, so that's
  one direction's buses, all routes together.

Schedules, not what actually ran. Only NJ TRANSIT's buses (including ones that
private companies run for it): other private buses, jitneys and ferries aren't
in its schedule.

Outputs, in `www/public/data/`:

- `transit_<state>.json`: `regions` by `juris_<state>.json` key or tract GEOID,
  as rows of `cols`.
- `transit_bg_<state>.json`: the same, by block-group GEOID.
- `transit_routes_<state>.json`: bus routes by region, and every route's name,
  trips and riders.
- `rail_<state>.json`: stations and line shapes, for the map.
- `rail_times_<state>.json` (`hhvs rail-times`): each NJ TRANSIT station's
  departures on a weekday, a Saturday and a Sunday, by direction.
- `bus_<state>.json` (`hhvs bus-map`): bus route shapes and stops, for the map.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from datetime import date
from functools import partial
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pandas as pd
import yaml

from hhvs.apportion import block_join, block_regions, blocks_csv
from hhvs.juris import cocom_geojson, tiger_geojson
from hhvs.paths import DATA, RAW
from hhvs.polygons import _mapshaper

err = partial(print, file=sys.stderr)

MILE_M = 1609.344
RAIL_M = MILE_M / 2
BUS_M = MILE_M / 4
#: "Midday", when service is at its everyday level rather than its best.
MIDDAY = (9, 16)
FREQUENT_PER_HOUR = 4

M_PER_DEG_LAT = 111_045.0
M_PER_DEG_LON = 111_320.0

COLS = ("rail", "railMi", "bus", "freq", "perHour")


def read_gtfs(path: Path, name: str, cols: list[str] | None = None) -> pd.DataFrame:
    with ZipFile(path) as z, z.open(name) as f:
        return pd.read_csv(f, dtype=str, skipinitialspace=True, usecols=cols)


def services_on(path: Path, day: date) -> set[str]:
    """Service ids running on `day`."""
    ymd = day.strftime("%Y%m%d")
    with ZipFile(path) as z:
        names = z.namelist()
    out: set[str] = set()
    if "calendar.txt" in names:
        c = read_gtfs(path, "calendar.txt")
        c = c[(c[day.strftime("%A").lower()] == "1") & (c.start_date <= ymd) & (c.end_date >= ymd)]
        out |= set(c.service_id)
    e = read_gtfs(path, "calendar_dates.txt")
    e = e[e.date == ymd]
    return (out | set(e[e.exception_type == "1"].service_id)) - set(e[e.exception_type == "2"].service_id)


def day_stop_times(path: Path, day: date, routes: pd.DataFrame) -> pd.DataFrame:
    """Each stop made on `day` by `routes`' trips: `trip_id`, `route_id`,
    `shape_id`, `stop_id`, `hour`, `last` (nobody can board)."""
    trips = read_gtfs(path, "trips.txt", ["route_id", "service_id", "trip_id", "shape_id"])
    trips = trips[trips.service_id.isin(services_on(path, day)) & trips.route_id.isin(routes.route_id)]
    if trips.empty:
        raise ValueError(f"no trips on {day} in {path}")
    st = read_gtfs(path, "stop_times.txt", ["trip_id", "departure_time", "stop_id", "stop_sequence"])
    st = st.merge(trips[["trip_id", "route_id", "shape_id"]], on="trip_id")
    st["stop_sequence"] = st.stop_sequence.astype(int)
    st["hour"] = st.departure_time.str.split(":").str[0].astype(int)
    st["last"] = st.stop_sequence == st.groupby("trip_id").stop_sequence.transform("max")
    return st


def xy(lon, lat, lat0: float) -> tuple[np.ndarray, np.ndarray]:
    return np.asarray(lon, float) * M_PER_DEG_LON * np.cos(np.radians(lat0)), np.asarray(lat, float) * M_PER_DEG_LAT


STATION_NAMES = {
    "CONVENT": "Convent Station",
    "HOHOKUS": "Ho-Ho-Kus",
    "MLK DRIVE LIGHT RAIL STATION": "MLK Drive",
    "MOUNTAIN STATION": "Mountain Station",
    "MSU": "Montclair State University",
    "NJPAC/CENTRE STREET LIGHT RAIL STATION": "NJPAC/Centre Street",
    "PENN STATION LIGHT RAIL ARRIVAL": "Newark Penn",
    "PENN STATION LIGHT RAIL DEPARTURE": "Newark Penn",
    "SECAUCUS LOWER LEVEL": "Secaucus Junction",
    "SECAUCUS UPPER LEVEL": "Secaucus Junction",
    "WALTER RAND TRANSPORTATION CTR": "Walter Rand Transportation Center",
}


def station_name(s: str) -> str:
    """"LINDENWOLD" → "Lindenwold"; "45TH STREET LIGHT RAIL STATION" → "45th Street"."""
    if s in STATION_NAMES:
        return STATION_NAMES[s]
    s = s.removesuffix(" [RR]")
    for tail in (" LIGHT RAIL STATION", " LIGHT RAIL STA", " HBLR STATION", " RAILROAD STATION", " STATION"):
        s = s.removesuffix(tail)
    out = " ".join({"NJ": "NJ", "NY": "NY", "PHL.": "Phila."}.get(w, w.capitalize()) for w in s.split())
    for sep in "-/":
        out = sep.join(p[:1].upper() + p[1:] for p in out.split(sep))
    return out


def rail(path: Path, day: date) -> tuple[pd.DataFrame, list[dict]]:
    """Stations with service on `day`, and one line shape per route."""
    routes = read_gtfs(path, "routes.txt")
    st = day_stop_times(path, day, routes)
    stops = read_gtfs(path, "stops.txt", ["stop_id", "stop_name", "stop_lat", "stop_lon"])
    s = st.groupby("stop_id").agg(trips=("trip_id", "nunique"), routes=("route_id", lambda r: sorted(set(r)))).reset_index().merge(stops, on="stop_id")
    s["name"] = s.stop_name.map(station_name)
    s["lat"], s["lon"] = s.stop_lat.astype(float), s.stop_lon.astype(float)
    light = set(routes[routes.route_type == "0"].route_id)
    s["kind"] = ["light" if set(r) <= light else "rail" for r in s.routes]
    s["operator"] = "NJ TRANSIT"

    shapes = read_gtfs(path, "shapes.txt", ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"])
    shapes["shape_pt_sequence"] = shapes.shape_pt_sequence.astype(int)
    by_shape = {k: g.sort_values("shape_pt_sequence") for k, g in shapes[shapes.shape_id.isin(st.shape_id)].groupby("shape_id")}
    used = st.drop_duplicates("trip_id").groupby(["route_id", "shape_id"]).size().reset_index(name="n")
    names = routes.set_index("route_id").route_long_name
    # Trains a day by line name: some lines run under two route ids.
    trips = st.assign(name=st.route_id.map(names)).groupby("name").trip_id.nunique()
    lines = []
    for rid, g in used.groupby("route_id"):
        # Every distinct run of stops (branches, short turns): keep shapes that add stops.
        seen: set[str] = set()
        stops_of = st[st.route_id == rid].groupby("shape_id").stop_id.agg(set)
        for sid in sorted(g.shape_id, key=lambda k: (-len(stops_of[k]), k)):
            if stops_of[sid] <= seen:
                continue
            seen |= stops_of[sid]
            p = by_shape[sid]
            lines.append({
                "kind": "light" if rid in light else "rail",
                "name": names[rid],
                "trips": int(trips[names[rid]]),
                "coords": list(zip(p.shape_pt_lon.astype(float), p.shape_pt_lat.astype(float))),
            })
    return s[["name", "lat", "lon", "trips", "kind", "operator"]], lines


def extra_stations() -> tuple[pd.DataFrame, list[dict]]:
    """PATH and PATCO, from `data/transit/stations.yml`."""
    rows, lines = [], []
    for sys_ in yaml.safe_load((Path(DATA) / "transit" / "stations.yml").read_text()).values():
        at = sys_["stations"]
        rows += [{"name": n, "lat": lat, "lon": lon, "trips": None, "kind": "metro", "operator": sys_["operator"]} for n, (lat, lon) in at.items()]
        lines += [{"kind": "metro", "name": sys_["operator"], "coords": [(at[n][1], at[n][0]) for n in line]} for line in sys_["lines"]]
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


def point_regions(points: pd.DataFrame, layers: dict[str, Path], name: str) -> dict[str, dict[str, str]]:
    """Per point `id`: {kind: region GEOID}, from unsimplified `layers`."""
    tmp = Path(RAW) / "gtfs" / "tmp"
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


def all_rail(rail_zip: Path, day: date) -> tuple[pd.DataFrame, list[dict]]:
    """NJ TRANSIT's stations and lines on `day`, with PATH's and PATCO's."""
    err(f"rail: {rail_zip.name}, {day}")
    stations, lines = rail(rail_zip, day)
    more, more_lines = extra_stations()
    stations = pd.concat([stations, more], ignore_index=True)
    stations["id"] = [f"s{i}" for i in range(len(stations))]
    return stations, lines + more_lines


def write_rail_map(state: str, stations: pd.DataFrame, lines: list[dict], layers: dict[str, Path], day: date, out_dir: Path) -> None:
    """`rail_<state>.json`: stations (with the regions they're in) and line shapes, for the map."""
    where = point_regions(stations, layers, "stations")
    out = Path(out_dir) / f"rail_{state}.json"
    out.write_text(json.dumps({
        "day": day.isoformat(),
        "stations": [
            {"name": s.name_, "operator": s.operator, "kind": s.kind, "at": [round(s.lon, 5), round(s.lat, 5)],
             **({"trips": int(s.trips)} if pd.notna(s.trips) else {}), "in": region_keys(where.get(s.id, {}))}
            for s in stations.rename(columns={"name": "name_"}).itertuples()
        ],
        "lines": [
            {"kind": ln["kind"], "name": ln["name"], **({"trips": ln["trips"]} if "trips" in ln else {}), "path": simplify(ln["coords"])}
            for ln in lines
        ],
    }, separators=(",", ":")) + "\n")
    err(f"wrote {out}: {len(stations)} stations, {len(lines)} lines, {out.stat().st_size:,} bytes")


def build_rail_map(state: str, rail_zip: Path, day: date, out_dir: Path) -> None:
    stations, lines = all_rail(rail_zip, day)
    write_rail_map(state, stations, lines, region_layers(state), day, out_dir)


def region_keys(ids: dict[str, str]) -> list[str]:
    """A point's jurisdiction keys, from `point_regions`' ids: its county (from its muni) first."""
    ks = [f"{k}:{g}" for k, g in ids.items()]
    return ([f"county:{ids['muni'][:5]}"] if "muni" in ids else []) + ks


def build(state: str, bus_zip: Path, rail_zip: Path, riders_json: Path, day: date, out_dir: Path) -> None:
    layers = region_layers(state)
    joins = {"muni": "muni", "ward": "wards", "cd": "cd", "ld": "ld", "cocom": "cocom"}

    stations, lines = all_rail(rail_zip, day)

    err(f"bus: {bus_zip.name}, {day}")
    routes = read_gtfs(bus_zip, "routes.txt")
    # The bus feed repeats light rail and the Atlantic City line.
    routes = routes[(routes.route_type == "3") & ~routes.route_long_name.fillna("").str.contains(r"^A\.C\. ?Rail")]
    st = day_stop_times(bus_zip, day, routes)
    board = st[~st["last"]]
    per_stop = board.groupby("stop_id").agg(
        trips=("trip_id", "nunique"),
        midday=("hour", lambda h: int(h.between(MIDDAY[0], MIDDAY[1] - 1).sum())),
    ).reset_index()
    stops = read_gtfs(bus_zip, "stops.txt", ["stop_id", "stop_lat", "stop_lon"]).merge(per_stop, on="stop_id")
    stops["lat"], stops["lon"] = stops.stop_lat.astype(float), stops.stop_lon.astype(float)
    stops["per_hour"] = stops.midday / (MIDDAY[1] - MIDDAY[0])
    stops["id"] = stops.stop_id
    err(f"{len(stops):,} bus stops, {st.trip_id.nunique():,} bus trips; {len(stations)} stations")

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
                round(float(w[b >= FREQUENT_PER_HOUR].sum() / total), 3),
                # Typical home's best nearby stop; null = none within ¼ mile.
                (lambda m: round(m, 2) if m >= 0 else None)(weighted_median(b, w)),
            ]

    meta = {
        "day": day.isoformat(), "railMiles": 0.5, "busMiles": 0.25,
        "midday": list(MIDDAY), "frequentPerHour": FREQUENT_PER_HOUR,
    }
    out = Path(out_dir) / f"transit_{state}.json"
    dump = partial(json.dumps, separators=(",", ":"))
    out.write_text(dump({**meta, "cols": COLS, "regions": regions}) + "\n")
    err(f"wrote {out}: {len(regions)} regions, {out.stat().st_size:,} bytes")
    # Block groups: only the block-group map wants them.
    out_bg = Path(out_dir) / f"transit_bg_{state}.json"
    out_bg.write_text(dump({**meta, "cols": COLS, "regions": bgs}) + "\n")
    err(f"wrote {out_bg}: {len(bgs)} block groups, {out_bg.stat().st_size:,} bytes")
    err(f"state: {dict(zip(COLS, regions[f'state:{state}']))}")

    # ── Stations and lines ──
    write_rail_map(state, stations, lines, layers, day, out_dir)

    # ── Routes by region ──
    stop_where = point_regions(stops, layers, "bus_stops")
    sk = pd.DataFrame([(s, k) for s, ids in stop_where.items() for k in region_keys(ids)], columns=["stop_id", "key"])
    visits = st[["trip_id", "route_id", "stop_id"]].merge(sk, on="stop_id").drop_duplicates(["trip_id", "key"])
    in_region = visits.groupby(["key", "route_id"]).trip_id.nunique().reset_index(name="trips")
    riders = json.loads(Path(riders_json).read_text())["routes"]
    all_trips = st.groupby("route_id").trip_id.nunique()
    info = {}
    for r in routes.itertuples():
        if r.route_id not in all_trips.index:
            continue
        by_year = riders.get(r.route_short_name, {}).get("by_year", {})
        latest = max((y for y, v in by_year.items() if v.get("wk")), default=None)
        info[r.route_id] = {
            "name": r.route_long_name, "trips": int(all_trips[r.route_id]),
            **({"riders": by_year[latest]["wk"], "year": int(latest)} if latest else {}),
        }
    out = Path(out_dir) / f"transit_routes_{state}.json"
    out.write_text(dump({
        "day": day.isoformat(),
        "routes": info,
        "regions": {
            k: [[r, int(n)] for r, n in sorted(zip(g.route_id, g.trips), key=lambda t: (-t[1], t[0]))]
            for k, g in in_region.groupby("key")
        },
    }) + "\n")
    err(f"wrote {out}: {len(info)} routes ({sum('riders' in v for v in info.values())} with riders), {out.stat().st_size:,} bytes")


def minutes(hms: str) -> int:
    """"25:10:00" → 1510: GTFS times run past 24:00 for trips that start the day before."""
    h, m, _ = hms.split(":")
    return int(h) * 60 + int(m)


def rail_times(path: Path, days: dict[str, date]) -> dict[str, dict]:
    """Per station name: its lines, and for each of `days`, departures by direction.

    A direction is a line's GTFS `direction_id`, and lines whose trains mostly end
    at the same terminal merge: Metuchen has "New York Penn" and "Trenton" (some of
    whose trains end at Jersey Ave.); Newark Penn's "New York Penn" has Northeast
    Corridor, Coast Line and Raritan Valley trains. Each one lists every departure (minutes
    after midnight, ≥ 1440 past midnight), the terminal it runs to (an index into
    `to`, omitted when there's only one), and the median minutes to the main
    terminal.
    """
    routes = read_gtfs(path, "routes.txt", ["route_id", "route_long_name"])
    line_of = dict(zip(routes.route_id, routes.route_long_name))
    trips = read_gtfs(path, "trips.txt", ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id"])
    stops = read_gtfs(path, "stops.txt", ["stop_id", "stop_name"])
    name_of = {i: station_name(n) for i, n in zip(stops.stop_id, stops.stop_name)}
    st = read_gtfs(path, "stop_times.txt", ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"])
    st["stop_sequence"] = st.stop_sequence.astype(int)
    st["dep"] = st.departure_time.map(minutes)
    st["arr"] = st.arrival_time.map(minutes)
    st["name"] = st.stop_id.map(name_of)
    ends = st.loc[st.groupby("trip_id").stop_sequence.idxmax(), ["trip_id", "name", "arr"]].rename(columns={"name": "end", "arr": "end_arr"})
    trips = trips.merge(ends, on="trip_id")
    out: dict[str, dict] = defaultdict(lambda: {"lines": set(), "days": {}})
    for key, day in days.items():
        t = trips[trips.service_id.isin(services_on(path, day))]
        x = st.merge(t, on="trip_id")
        x = x[x.name != x.end]  # nobody boards at a trip's last stop
        for name, g in x.groupby("name"):
            out[name]["lines"] |= set(g.route_id.map(line_of))
            dirs = []
            for _, d in g.groupby(["route_id", "direction_id"]):
                # One stop can see a route's train twice (e.g. a loop); keep its first departure.
                d = d.sort_values("dep").drop_duplicates("trip_id")
                to = d.end.value_counts().index.tolist()
                main = d[d.end == to[0]]
                row = {"to": to, "t": d.dep.tolist(), "mins": int((main.end_arr - main.dep).median())}
                if len(to) > 1:
                    idx = {e: i for i, e in enumerate(to)}
                    row["e"] = d.end.map(idx).tolist()
                dirs.append(row)
            # Biggest first; merge lines' directions that share a main terminal.
            merged: dict[str, dict] = {}
            for r in sorted(dirs, key=lambda r: -len(r["t"])):
                m = merged.get(r["to"][0])
                if m is None:
                    merged[r["to"][0]] = r
                    continue
                to = m["to"] + [e for e in r["to"] if e not in m["to"]]
                pairs = sorted(
                    [(t, m["to"][e]) for t, e in zip(m["t"], m.get("e", [0] * len(m["t"])))]
                    + [(t, r["to"][e]) for t, e in zip(r["t"], r.get("e", [0] * len(r["t"])))]
                )
                m["to"], m["t"] = to, [t for t, _ in pairs]
                if len(to) > 1:
                    m["e"] = [to.index(e) for _, e in pairs]
            out[name]["days"][key] = list(merged.values())
    return {n: {"lines": sorted(v["lines"]), "days": v["days"]} for n, v in sorted(out.items())}


def build_rail_times(state: str, rail_zip: Path, days: dict[str, date], out_dir: Path) -> None:
    times = rail_times(rail_zip, days)
    out = Path(out_dir) / f"rail_times_{state}.json"
    out.write_text(json.dumps({"days": {k: str(d) for k, d in days.items()}, "stations": times}, separators=(",", ":")) + "\n")
    err(f"wrote {out}: {len(times)} stations, {out.stat().st_size:,} bytes")


def bus_map(bus_zip: Path, day: date) -> dict:
    """NJ TRANSIT bus routes' shapes (one per distinct run of stops, simplified)
    with their buses on `day`, and every stop with its midday buses an hour."""
    routes = read_gtfs(bus_zip, "routes.txt")
    routes = routes[(routes.route_type == "3") & ~routes.route_long_name.fillna("").str.contains(r"^A\.C\. ?Rail")]
    st = day_stop_times(bus_zip, day, routes)
    board = st[~st["last"]]
    per_stop = board.groupby("stop_id").agg(
        trips=("trip_id", "nunique"),
        midday=("hour", lambda h: int(h.between(MIDDAY[0], MIDDAY[1] - 1).sum())),
    ).reset_index()
    stops = read_gtfs(bus_zip, "stops.txt", ["stop_id", "stop_lat", "stop_lon"]).merge(per_stop, on="stop_id")
    shapes = read_gtfs(bus_zip, "shapes.txt", ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"])
    shapes = shapes[shapes.shape_id.isin(st.shape_id)]
    shapes["shape_pt_sequence"] = shapes.shape_pt_sequence.astype(int)
    by_shape = {k: g.sort_values("shape_pt_sequence") for k, g in shapes.groupby("shape_id")}
    name_of = dict(zip(routes.route_id, routes.route_short_name.fillna(routes.route_id)))
    trips_of = st.drop_duplicates("trip_id").groupby("route_id").size()
    lines = []
    for rid, g in st.groupby("route_id"):
        seen: set[str] = set()
        stops_of = g.groupby("shape_id").stop_id.agg(set)
        for sid in sorted(stops_of.index, key=lambda k: (-len(stops_of[k]), k)):
            if stops_of[sid] <= seen or sid not in by_shape:
                continue
            seen |= stops_of[sid]
            p = by_shape[sid]
            lines.append({
                "route": name_of[rid],
                "trips": int(trips_of[rid]),
                "path": simplify(list(zip(p.shape_pt_lon.astype(float), p.shape_pt_lat.astype(float))), tol=0.0002),
            })
    hours = MIDDAY[1] - MIDDAY[0]
    return {
        "day": str(day),
        "frequentPerHour": FREQUENT_PER_HOUR,
        "lines": sorted(lines, key=lambda l: l["trips"]),
        # [lon, lat, midday buses an hour, buses that day]
        "stops": [
            [round(float(lon), 5), round(float(lat), 5), round(m / hours, 1), int(t)]
            for lon, lat, m, t in zip(stops.stop_lon, stops.stop_lat, stops.midday, stops.trips)
        ],
    }


def build_bus_map(state: str, bus_zip: Path, day: date, out_dir: Path) -> None:
    out = Path(out_dir) / f"bus_{state}.json"
    m = bus_map(bus_zip, day)
    out.write_text(json.dumps(m, separators=(",", ":")) + "\n")
    err(f"wrote {out}: {len(m['lines'])} shapes, {len(m['stops']):,} stops, {out.stat().st_size:,} bytes")

