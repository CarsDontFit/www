"""Sources registry → ``www/public/data/sources.json`` (rendered at ``/sources``).

``data/sources.yml`` (hand-maintained) plus each county's officials sources
from ``data/officials/nj_county_officials.json``, with every URL whose host
refuses automated fetches flagged for checking by hand.
"""

from __future__ import annotations

import json
import sys
from functools import partial
from pathlib import Path
from urllib.parse import urlparse

import yaml

from hhvs.paths import DATA, WWW_DATA

err = partial(print, file=sys.stderr)


def build(out_dir: Path = Path(WWW_DATA)) -> Path:
    reg = yaml.safe_load((Path(DATA) / "sources.yml").read_text())
    refused = set(reg.get("refused_hosts", []))
    roster = json.loads((Path(DATA) / "officials" / "nj_county_officials.json").read_text())
    counties = []
    for cf, c in roster.items():
        links = [{"url": u, "host": urlparse(u).hostname, "refused": urlparse(u).hostname in refused} for u in c.get("sources", [])]
        counties.append({"fips": cf, "name": c["name"], "asOf": c.get("as_of"), "sources": links})
    for sid, s in reg["sources"].items():
        if s["category"] not in {c["id"] for c in reg["categories"]}:
            raise ValueError(f"{sid}: unknown category {s['category']!r}")
    out = Path(out_dir) / "sources.json"
    out.write_text(json.dumps({
        "categories": reg["categories"],
        "sources": reg["sources"],
        "refusedHosts": sorted(refused),
        "counties": counties,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    n_ref = sum(l["refused"] for c in counties for l in c["sources"])
    err(f"wrote {out}: {len(reg['sources'])} sources, {len(counties)} counties, {n_ref} county links on refusing hosts")
    return out
