"""Sources registry → ``www/public/data/sources.json`` (rendered at ``/sources``).

``data/sources.yml`` (hand-maintained) plus each place's officials sources from
the electeds snapshot (``hhvs electeds-snapshot``), with every URL whose host
refuses automated fetches flagged for checking by hand.
"""

from __future__ import annotations

import json
import sys
from functools import partial
from pathlib import Path
from urllib.parse import urlparse

import yaml

from hhvs import electeds
from hhvs.paths import DATA, WWW_DATA

err = partial(print, file=sys.stderr)


def build(out_dir: Path = Path(WWW_DATA), state: str = "34") -> Path:
    reg = yaml.safe_load((Path(DATA) / "sources.yml").read_text())
    refused = set(reg.get("refused_hosts", []))
    snap = json.loads(electeds.snapshot_path(state).read_text())
    places = {}
    for area, f in snap["files"].items():
        places[electeds.place_key(area)] = {
            "name": f["name"],
            "asOf": f["as_of"],
            # A folder where a place has several files.
            "file": f"{snap['repo']}/{'blob' if f['path'].endswith('.yml') else 'tree'}/{snap['sha']}/{f['path']}",
            "sources": [{"url": u, "host": urlparse(u).hostname, "refused": urlparse(u).hostname in refused} for u in f["sources"]],
        }
    # Dates that come from the snapshot rather than by hand.
    reg["sources"]["electeds"]["as_of"] = f"{snap['committed']} (commit {snap['sha'][:7]})"
    for sid, s in reg["sources"].items():
        if s["category"] not in {c["id"] for c in reg["categories"]}:
            raise ValueError(f"{sid}: unknown category {s['category']!r}")
    out = Path(out_dir) / "sources.json"
    out.write_text(json.dumps({
        "categories": reg["categories"],
        "sources": reg["sources"],
        "refusedHosts": sorted(refused),
        "places": places,
    }, ensure_ascii=False, separators=(",", ":")) + "\n")
    n_ref = sum(l["refused"] for p in places.values() for l in p["sources"])
    err(f"wrote {out}: {len(reg['sources'])} sources, {len(places)} places, {n_ref} of their links on refusing hosts")
    return out
