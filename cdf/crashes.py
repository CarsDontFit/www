"""Crashes, deaths, injuries and disabled vehicles a year, per jurisdiction:
``crashes_<state>.json``.

From the crashes project's cleaned NJDOT tables
(https://crashes-data.hccs.dev/raw/njdot/processed/, read over HTTP range
requests). Police record each vehicle's extent of damage (NJTR-1; 2017 on):
"disabling" means it couldn't be driven away. Insurers' total-loss counts
aren't public by town, so the site apportions NJ's statewide count by each
place's share of disabled vehicles.

Towns are matched to NJDOT's county and municipality codes by name. Districts
and counties sum their towns, weighted by the share of each town inside them
(``in`` in ``juris_<state>.json``: housing units, so a split city like Jersey
City is divided by where people live, not where crashes are). Wards split
their town's figures by where its crashes were: each crash's police-reported
coordinates (``olat``/``olon``, longitude's sign fixed) if they fall in one of
its town's wards, else those from its route and milepost (``ilat``/``ilon``);
crashes neither places in the town's wards are spread like the rest.

Port Authority crossings (GWB, Lincoln Tunnel) have their own codes and are
left out, of the towns and of the statewide total the shares divide.

Per-person severity columns are ``<who><how>``: who = d(river), o(ccupant),
p(edestrian), b(icyclist), u(nknown); how = f(atal), s(erious), m(inor),
p(ossible), n(one).
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from datetime import date
from functools import partial
from pathlib import Path

import httpx
import pandas as pd
import pyarrow.parquet as pq

from cdf.httpfile import USER_AGENT, HttpFile
from cdf.paths import RAW
from cdf.polygons import point_regions

err = partial(print, file=sys.stderr)

BASE = "https://crashes-data.hccs.dev/raw/njdot/processed"
CODES = "https://crashes.hccs.dev/njdot/cc2mc2mn.json"
DISABLING = 4
# NJDOT names that don't match the Census's.
ALIASES = {("Essex", "Orange"): "City of Orange", ("Essex", "South Orange"): "South Orange Village", ("Somerset", "Peapack-Gladstone"): "Peapack and Gladstone"}
SUFFIX_TYPES = {"twp": "township", "boro": "borough", "town": "town", "city": "city"}


def match_munis(codes: dict, juris: dict) -> dict[tuple[int, int], str]:
    """(cc, mc) → ``muni:`` key, by name within each county. A bare name
    shared by a township and another town is the other one (NJDOT's "Twp"
    marks townships)."""
    counties = {v["name"].removesuffix(" County"): k for k, v in juris.items() if k.startswith("county:")}
    out = {}
    for cc, cd in codes.items():
        county = counties.get(cd["cn"])
        if not county:
            continue
        munis = [(k, v) for k, v in juris.items() if k.startswith("muni:") and v["parent"] == county]
        for mc, name in cd["mc2mn"].items():
            name = ALIASES.get((cd["cn"], name), name)
            hits = [k for k, v in munis if v["name"].lower() == name.lower()]
            if not hits:
                m = re.fullmatch(r"(.+?) (Twp|Boro|Town|City)", name)
                base, typ = (m[1], SUFFIX_TYPES[m[2].lower()]) if m else (name, None)
                same = [(k, v) for k, v in munis if re.sub(r" (city|township|borough|town|village)$", "", v["name"], flags=re.I).lower() == base.lower()]
                hits = [k for k, v in same if v.get("type") == typ] if typ else [k for k, v in same if v.get("type") != "township"]
            if len(hits) != 1:
                raise ValueError(f"{cd['cn']} {mc} {name!r}: {len(hits)} matches")
            out[(int(cc), int(mc))] = hits[0]
    return out


def ward_shares(
    state: str,
    juris: dict,
    placed: pd.DataFrame,
    vehicles: pd.DataFrame,
    fields: list[str],
    name: str,
) -> dict[str, dict[str, float]]:
    """Each ward's share of its town's figures, per field: the share of the
    town's crashes located in one of its wards that fell in this one (by
    household count where none of a field's crashes were located)."""
    towns = {j["parent"] for k, j in juris.items() if k.startswith("ward:")}
    c = placed[placed.muni.isin(towns)].copy()
    pts = pd.concat([
        # Police coordinates often drop longitude's minus sign; all of NJ is west of Greenwich.
        pd.DataFrame({"id": "o" + c.id.astype(str), "lat": c.olat, "lon": -c.olon.abs()}),
        pd.DataFrame({"id": "i" + c.id.astype(str), "lat": c.ilat, "lon": c.ilon}),
    ]).dropna()
    wards = Path(RAW) / "wards" / "tmp" / f"wards_{state}.geojson"
    where = point_regions(pts, {"ward": wards}, name, Path(RAW) / "crashes" / "tmp")

    def ward(src: str, i, muni: str) -> str | None:
        k = f"ward:{where.get(f'{src}{i}', {}).get('ward')}"
        return k if juris.get(k, {}).get("parent") == muni else None

    c["ward"] = [ward("o", i, m) or ward("i", i, m) for i, m in zip(c.id, c.muni)]
    per_crash = vehicles.assign(dis=(vehicles.damage == DISABLING).fillna(False).astype(int)).groupby("crash_id").agg(veh=("damage", "size"), dis=("dis", "sum"))
    c = c.join(per_crash, on="id")
    c[["veh", "dis"]] = c[["veh", "dis"]].fillna(0)
    c = c.assign(n=1, k=c.tk, i=c.ti, pk=c.pf, bk=c.bf)
    located = c[c.ward.notna()]
    err(f"wards: {len(located):,} of {len(c):,} crashes in {len(towns)} towns with wards placed in one of their town's")
    ward_keys = [k for k in juris if k.startswith("ward:")]
    in_ward = located.groupby("ward")[fields].sum().reindex(ward_keys, fill_value=0)
    in_town = located.groupby("muni")[fields].sum().reindex(sorted(towns), fill_value=0)
    out = {}
    for key in ward_keys:
        town = juris[key]["parent"]
        hh = juris[key]["hh"] / juris[town]["hh"] if juris[town].get("hh") else 0
        out[key] = {f: in_ward.at[key, f] / in_town.at[town, f] if in_town.at[town, f] else hh for f in fields}
    return out


def build(state: str, first: int, last: int, out_dir: Path) -> Path:
    if state != "34":
        raise ValueError("NJ only")
    juris = json.loads((out_dir / f"juris_{state}.json").read_text())["juris"]
    codes = httpx.get(CODES, headers={"User-Agent": USER_AGENT}, timeout=60).raise_for_status().json()
    muni_of = match_munis(codes, juris)

    serious = [f"{w}s" for w in "dopbu"]
    crashes = pq.ParquetFile(HttpFile(f"{BASE}/crashes.parquet")).read(
        columns=["id", "year", "cc", "mc", "tk", "ti", "pf", "bf", *serious, "olat", "olon", "ilat", "ilon"],
    ).to_pandas()
    if "id" not in crashes.columns:  # stored as the pandas index
        crashes = crashes.reset_index()
    crashes = crashes[crashes.year.between(first, last)].copy()
    crashes["muni"] = [muni_of.get((int(c), int(m))) if m == m else None for c, m in zip(crashes.cc, crashes.mc)]
    crashes["si"] = crashes[serious].fillna(0).sum(axis=1)
    vehicles = pq.ParquetFile(HttpFile(f"{BASE}/vehicles.parquet")).read(columns=["crash_id", "damage"]).to_pandas()
    v = vehicles.merge(crashes[["id", "muni"]], left_on="crash_id", right_on="id")
    years = last - first + 1
    placed = crashes[crashes.muni.notna()]
    err(f"{len(crashes):,} crashes {first}–{last}; {len(placed):,} placed in towns; {len(crashes) - len(placed):,} not (Port Authority, unknown)")
    per_muni = placed.groupby("muni").agg(
        n=("id", "size"), k=("tk", "sum"), i=("ti", "sum"), si=("si", "sum"), pk=("pf", "sum"), bk=("bf", "sum"),
    ).join(
        v[v.muni.notna()].groupby("muni").agg(veh=("damage", "size"), dis=("damage", lambda d: int((d == DISABLING).sum()))),
    ).fillna(0)
    fields = list(per_muni.columns)

    totals: dict[str, dict[str, float]] = defaultdict(lambda: dict.fromkeys(fields, 0.0))
    for key, row in per_muni.iterrows():
        j = juris[key]
        shares = {key: 1.0, j["parent"]: 1.0, f"state:{state}": 1.0, **j.get("in", {})}
        for k, w in shares.items():
            for f in fields:
                totals[k][f] += w * row[f]
    for key, row in ward_shares(state, juris, placed, v, fields, f"crashes_{first}_{last}").items():
        totals[key] = {f: row[f] * totals[juris[key]["parent"]][f] for f in fields}
    missing = [k for k in juris if k not in totals]
    if missing:
        err(f"no crashes for {len(missing)}: {missing[:10]}")
    out = {
        "source": f"{BASE}/{{crashes,vehicles}}.parquet",
        "built": str(date.today()),
        "years": [first, last],
        "note": "Per year: crashes (n), people killed (k), seriously injured (si), injured (i), pedestrians (pk) and cyclists (bk) killed, crash-involved vehicles (veh), and those with disabling damage (dis).",
        "juris": {k: {f: round(t[f] / years, 1) for f in fields} for k, t in sorted(totals.items())},
    }
    path = out_dir / f"crashes_{state}.json"
    path.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    nj = out["juris"][f"state:{state}"]
    err(f"wrote {path}: NJ a year: {nj['n']:,.0f} crashes, {nj['k']:,.0f} killed, {nj['si']:,.0f} seriously injured, {nj['dis']:,.0f} vehicles disabled; {len(out['juris'])} places; {path.stat().st_size:,} bytes")
    return path
