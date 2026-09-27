"""Tract → ward crosswalk weights, from 2020 Census blocks.

ACS publishes B08201 down to tracts, but tracts don't nest in wards. Each
2020 block carries its housing-unit count (`HOUSING20`) and an internal
point, and blocks nest in tracts; assigning blocks to wards by internal
point gives, per (tract, ward), the share of the tract's housing units in
that ward. A ward's estimate is then `Σ tract_value × weight` — housing-
weighted (dasymetric) apportionment, far better than area weighting where
tracts span parks, rail yards, or water.

Output `ward_tracts_<state>.json`: `{"<wardId>": [["<tractGeoid>", w], …]}`,
`w` = share of the tract's housing units inside the ward (0..1].
"""

from __future__ import annotations

import csv
import json
import subprocess
import sys
from collections import defaultdict
from functools import partial
from pathlib import Path

from hhvs.paths import RAW
from hhvs.polygons import TIGER_BASE, _cached_get, _mapshaper

err = partial(print, file=sys.stderr)


def blocks_csv(state_fips: str) -> Path:
    """Block attributes (GEOID, housing units, internal point) as CSV."""
    zip_path = _cached_get(
        f"{TIGER_BASE}/TIGER2020/TABBLOCK20/tl_2020_{state_fips}_tabblock20.zip",
        Path(RAW) / "tiger" / "TIGER2020" / "tabblock20" / f"tl_2020_{state_fips}_tabblock20.zip",
        force=False,
    )
    out = zip_path.with_suffix(".csv")
    if out.exists() and out.stat().st_size > 0:
        return out
    cmd = [
        "ogr2ogr", "-f", "CSV", str(out),
        f"/vsizip/{zip_path}/tl_2020_{state_fips}_tabblock20.shp",
        "-select", "GEOID20,HOUSING20,INTPTLAT20,INTPTLON20",
        "-where", "HOUSING20 > 0",
    ]
    err("RUN " + " ".join(cmd))
    subprocess.run(cmd, check=True)
    return out


def build_ward_crosswalk(state_fips: str, wards_geojson: Path, out_dir: Path) -> Path:
    """Write `ward_tracts_<state>.json` from blocks joined to `wards_geojson`
    (unsimplified ward polygons with a `GEOID` property)."""
    blocks = blocks_csv(state_fips)
    joined = Path(RAW) / "wards" / "tmp" / f"blocks_wards_{state_fips}.csv"
    _mapshaper(
        "-i", str(blocks), "string-fields=GEOID20",
        "-points", "x=INTPTLON20", "y=INTPTLAT20",
        "-join", str(wards_geojson), "fields=GEOID",
        "-o", str(joined),
    )
    tract_hu: dict[str, int] = defaultdict(int)
    tract_ward_hu: dict[tuple[str, str], int] = defaultdict(int)
    with joined.open() as f:
        for r in csv.DictReader(f):
            hu = int(float(r["HOUSING20"]))
            tract = r["GEOID20"][:11]
            tract_hu[tract] += hu
            if r.get("GEOID"):
                tract_ward_hu[(tract, r["GEOID"])] += hu
    by_ward: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for (tract, ward), hu in sorted(tract_ward_hu.items()):
        by_ward[ward].append((tract, round(hu / tract_hu[tract], 4)))
    out = Path(out_dir) / f"ward_tracts_{state_fips}.json"
    out.write_text(json.dumps(by_ward, separators=(",", ":")))
    n_pairs = sum(len(v) for v in by_ward.values())
    err(f"wrote {out}: {len(by_ward)} wards, {n_pairs} tract-ward pairs, {out.stat().st_size:,} bytes")
    return out
