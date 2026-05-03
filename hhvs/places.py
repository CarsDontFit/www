"""Place ↔ county relationship ingest.

Fetches the Census `codes2020/place/st<NN>_<XX>_place2020.txt` files
which list each Census Place with the COUNTY NAME(S) it lies in.
Multi-county places list counties separated by `~~~`.

We don't have land-area shares here, so we treat the relationship as
many-to-many: a place is "in" each listed county. The UI uses this for
the place-level county filter — the user picks a county and we show
every place that lists it.

County names are mapped to FIPS by joining against the existing
B08201 county parquet (which has both `name` and `geoid`).
"""

from __future__ import annotations

import re
import sys
from functools import partial
from pathlib import Path

import httpx
import pandas as pd

from hhvs.census import ALL_STATE_FIPS, FIPS_STATE
from hhvs.paths import PROCESSED, RAW

err = partial(print, file=sys.stderr)

PLACE_CODES_BASE = "https://www2.census.gov/geo/docs/reference/codes2020/place"
RAW_DIR = Path(RAW) / "places2020"


def _state_url(state_fips: str) -> str:
    abbr = FIPS_STATE[state_fips].lower()
    return f"{PLACE_CODES_BASE}/st{state_fips}_{abbr}_place2020.txt"


def _state_cache(state_fips: str) -> Path:
    abbr = FIPS_STATE[state_fips].lower()
    return RAW_DIR / f"st{state_fips}_{abbr}_place2020.txt"


def _fetch_state_raw(state_fips: str, client: httpx.Client, force: bool = False) -> str:
    cache = _state_cache(state_fips)
    if cache.exists() and not force:
        return cache.read_text()
    url = _state_url(state_fips)
    err(f"GET {url}")
    resp = client.get(url)
    resp.raise_for_status()
    text = resp.text
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(text)
    return text


_COUNTY_SUFFIX_RGX = re.compile(r"\s+(County|Parish|Borough|Census Area|Municipio|Municipality|City and Borough|City)$", re.I)


def _strip_county_suffix(name: str) -> str:
    """`Hudson County` → `Hudson`. Robust to AK Borough/Census Area, LA Parish, PR Municipio."""
    return _COUNTY_SUFFIX_RGX.sub("", name).strip()


def _normalize_county_name(name: str) -> str:
    """Normalize for lookup: lowercase, strip whitespace, replace non-ASCII
    with `?` (matches the Census Data API's encoding of accented chars).

    Handles real-world drift between the codes2020 file (UTF-8, "Doña Ana",
    "LaSalle" without space) and the API's name field ("Do?a Ana", "La Salle"
    with space).
    """
    s = name.lower()
    s = re.sub(r"[^\x00-\x7f]", "?", s)
    s = re.sub(r"\s+", "", s)
    return s


def parse_state(text: str) -> pd.DataFrame:
    """Parse one state's place2020 pipe-delimited file. Returns rows with one
    entry per (place, county) — multi-county places get multiple rows."""
    df = pd.read_csv(pd.io.common.StringIO(text), sep="|", dtype=str)
    # Required columns: STATEFP, PLACEFP, PLACENAME, CLASSFP, COUNTIES
    out = []
    for _, r in df.iterrows():
        counties = (r.get("COUNTIES") or "").split("~~~")
        for c in counties:
            c = c.strip()
            if not c:
                continue
            out.append({
                "state_fips": r["STATEFP"],
                "place_fips": r["PLACEFP"],
                "place_geoid": r["STATEFP"] + r["PLACEFP"],
                "place_name": r["PLACENAME"],
                "place_class": r["CLASSFP"],
                "county_name": c,
                "county_short": _strip_county_suffix(c),
            })
    return pd.DataFrame(out)


def _county_fips_lookup(state_fips: str) -> dict[str, str]:
    """Map (lowercased) county short-name → 3-char county FIPS by joining
    against the existing 5Y county parquet. Returns empty dict if no parquet."""
    pq = Path(PROCESSED) / "b08201_5y_county.parquet"
    if not pq.exists():
        err(f"  ! {pq} missing — run `hhvs build` first to populate county FIPS lookup")
        return {}
    df = pd.read_parquet(pq, columns=["geoid", "name"])
    df = df[df["geoid"].str.startswith(state_fips)].drop_duplicates("geoid")
    out: dict[str, str] = {}
    for _, r in df.iterrows():
        # Census `name` is like "Hudson County, New Jersey"
        head = str(r["name"]).split(",")[0].strip()
        short = _strip_county_suffix(head)
        out[_normalize_county_name(short)] = r["geoid"][2:]  # last 3 chars = county FIPS
    return out


def fetch_all(force: bool = False, cached_only: bool = False) -> pd.DataFrame:
    """Fetch + parse all states. Returns one row per (place, county) pair."""
    rows = []
    client = None if cached_only else httpx.Client(timeout=30)
    try:
        for sf in ALL_STATE_FIPS:
            cache = _state_cache(sf)
            if cached_only and not cache.exists():
                continue
            text = (cache.read_text() if (cached_only or (cache.exists() and not force))
                    else _fetch_state_raw(sf, client, force=force))
            df = parse_state(text)
            # Resolve county_short → county_fips via existing parquet
            lookup = _county_fips_lookup(sf)
            df["county_fips"] = df["county_short"].map(_normalize_county_name).map(lookup)
            unmatched = df[df["county_fips"].isna()]["county_short"].unique()
            if len(unmatched):
                err(f"  ! {sf} ({FIPS_STATE[sf]}): {len(unmatched)} unmatched county names: {list(unmatched)[:5]}")
            df = df.dropna(subset=["county_fips"])
            df["county_geoid"] = df["state_fips"] + df["county_fips"]
            rows.append(df)
    finally:
        if client is not None:
            client.close()
    if not rows:
        return pd.DataFrame()
    return pd.concat(rows, ignore_index=True)
