#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# dependencies = ["click", "httpx", "pyyaml"]
# ///
"""Ingest federal officials from @unitedstates/congress-legislators.

Public-domain YAML, no key required. Covers all members of Congress
(historical + current) plus presidents + vice presidents back to 1789.

This is a stub — implements just enough to load `legislators-current.yaml`
and `legislators-historical.yaml` into a SQLite DB at the path passed
on the command line.

Run from the repo root:
    ./electeds/ingest/federal.py --db electeds/data/electeds.db
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path
from functools import partial

import click
import httpx
import yaml

err = partial(print, file=sys.stderr)

UPSTREAM_BASE = "https://raw.githubusercontent.com/unitedstates/congress-legislators/main"
SOURCES = [
    "legislators-current.yaml",
    "legislators-historical.yaml",
]


@click.command()
@click.option("--db", required=True, type=click.Path(), help="SQLite DB path")
@click.option("--cache-dir", default="tmp/electeds", help="Cache for upstream YAML")
def main(db: str, cache_dir: str) -> None:
    db_path = Path(db)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    Path(cache_dir).mkdir(parents=True, exist_ok=True)

    schema = Path(__file__).resolve().parent.parent / "schema.sql"
    conn = sqlite3.connect(db_path)
    conn.executescript(schema.read_text())

    for src in SOURCES:
        path = Path(cache_dir) / src
        if not path.exists():
            url = f"{UPSTREAM_BASE}/{src}"
            err(f"GET {url}")
            r = httpx.get(url, timeout=60)
            r.raise_for_status()
            path.write_bytes(r.content)
        data = yaml.safe_load(path.read_text())
        n_off, n_term = _load(conn, data, source="congress-legislators")
        err(f"  {src}: {n_off} officials, {n_term} terms")

    conn.commit()
    conn.close()
    err(f"Wrote {db_path}")


def _load(conn: sqlite3.Connection, records: list[dict], source: str) -> tuple[int, int]:
    n_off = n_term = 0
    for rec in records:
        bio_id = rec.get("id", {}).get("bioguide") or rec["id"].get("govtrack")
        if not bio_id:
            continue
        name = rec["name"]
        full = name.get("official_full") or " ".join(filter(None, [name.get("first"), name.get("last")]))
        bio = rec.get("bio", {})
        conn.execute(
            "INSERT OR IGNORE INTO officials(id,full_name,given_name,family_name,birth_date,death_date,source)"
            " VALUES(?,?,?,?,?,?,?)",
            (bio_id, full, name.get("first"), name.get("last"), bio.get("birthday"), None, source),
        )
        n_off += 1
        for term in rec.get("terms", []):
            office = {"sen": "us_senator", "rep": "us_representative"}.get(term["type"], term["type"])
            conn.execute(
                "INSERT INTO terms(official_id,office,jurisdiction_geoid,district,party,start_date,end_date,source)"
                " VALUES(?,?,?,?,?,?,?,?)",
                (
                    bio_id,
                    office,
                    None,
                    str(term.get("district")) if "district" in term else None,
                    term.get("party"),
                    term["start"],
                    term.get("end"),
                    source,
                ),
            )
            n_term += 1
    return n_off, n_term


if __name__ == "__main__":
    main()
