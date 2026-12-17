"""Elected officials index: ``www/public/data/electeds_<state>.json``.

Sources, merged by person (normalized name):

- County commissioners, executives and sheriffs, all 21 counties:
  ``data/officials/nj_county_officials.json`` (hand-compiled; per-county
  sources), including people taking office 2027-01-01.
- Hudson County's precinct layer (``hhvs districts``): mayors, municipal
  councils, ward council members, state legislators, governor.
- US senators and representatives: @unitedstates/congress-legislators (CC0),
  with term dates and official portraits.

Each role names its jurisdiction (``juris_<state>.json`` key) and source ids
(``data/sources.yml``; ``county:<fips>`` = that county's roster sources).
This is a snapshot until the shared electeds DB (``$c/hccs/electeds``)
ingests these.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta
from functools import partial
from pathlib import Path

from hhvs.juris import slugify
from hhvs.paths import DATA, RAW, WWW_DATA
from hhvs.polygons import _cached_get

err = partial(print, file=sys.stderr)

CONGRESS_URL = "https://unitedstates.github.io/congress-legislators/legislators-current.json"
PHOTO_URL = "https://unitedstates.github.io/images/congress/225x275/{bioguide}.jpg"
PARTY = {"Democrat": "D", "Republican": "R", "Independent": "I"}
STATE_ABBR = {"34": "NJ"}

_SUFFIX = re.compile(r",?\s+(Jr\.?|Sr\.?|II|III|IV)$", re.I)


def clean_name(name: str) -> str:
    """Tidy a source's name string: "Celin J.Valdivia" → "Celin J. Valdivia"."""
    name = re.sub(r"\.(?=[A-Z])", ". ", name.strip())
    return re.sub(r"\s+", " ", name)


def name_key(name: str) -> str:
    """Match key: lowercase first + last name, without nicknames, middle
    initials, suffixes or punctuation ("William \"Bill\" O'Dea" → "william odea")."""
    n = re.sub(r"[\"“”][^\"“”]*[\"“”]", " ", name)
    n = _SUFFIX.sub("", n.strip())
    words = [w for w in re.sub(r"[^\w\s]", "", n.lower().replace("-", " ")).split() if len(w) > 1]
    return " ".join([words[0], words[-1]]) if len(words) >= 2 else " ".join(words)


class People:
    def __init__(self):
        self.by_key: dict[str, dict] = {}

    def add(self, name: str, role: dict, party: str | None = None, photo: dict | None = None) -> None:
        name = clean_name(name)
        p = self.by_key.setdefault(name_key(name), {"name": name, "roles": []})
        if party and not p.get("party"):
            p["party"] = party
        if photo:
            p["photo"] = photo
        same = [r for r in p["roles"] if r["office"] == role["office"] and r["juris"] == role["juris"]]
        if same:
            # Same seat from a second source: keep the first, add the source.
            for s in role.get("src", []):
                if s not in same[0]["src"]:
                    same[0]["src"].append(s)
            for k, v in role.items():
                same[0].setdefault(k, v)
            return
        p["roles"].append({k: v for k, v in role.items() if v is not None})

    def has(self, name: str) -> bool:
        return name_key(name) in self.by_key


def congress(state: str, people: People) -> None:
    raw = _cached_get(CONGRESS_URL, Path(RAW) / "officials" / "congress-legislators" / f"legislators-current-{date.today()}.json", force=False)
    abbr = STATE_ABBR[state]
    for leg in json.loads(raw.read_text()):
        terms = leg["terms"]
        cur = terms[-1]
        if cur["state"] != abbr:
            continue
        # Continuous service in this chamber: walk back while terms abut.
        since = cur["start"]
        for t in reversed(terms[:-1]):
            if t["type"] != cur["type"] or date.fromisoformat(t["end"]) < date.fromisoformat(since) - timedelta(days=7):
                break
            since = t["start"]
        if cur["type"] == "sen":
            office, juris = "U.S. Senator", f"state:{state}"
        else:
            office, juris = "U.S. Representative", f"cd:{state}{int(cur['district']):02d}"
        bio = leg["id"]["bioguide"]
        people.add(
            leg["name"].get("official_full") or f"{leg['name']['first']} {leg['name']['last']}",
            {"office": office, "juris": juris, "since": since, "until": cur["end"], "src": ["congress-legislators"]},
            party=PARTY.get(cur["party"], cur["party"][:1]),
            photo={"url": PHOTO_URL.format(bioguide=bio), "credit": "Official portrait (public domain), via @unitedstates/images", "bioguide": bio},
        )


def county_rosters(state: str, juris: dict, people: People) -> None:
    roster = json.loads((Path(DATA) / "officials" / "nj_county_officials.json").read_text())
    for cf, c in roster.items():
        county = f"county:{state}{cf}"
        src = [f"county:{cf}"]
        leaving = set()
        for inc in c.get("incoming", []):
            rep = inc.get("replaces") or ""
            if rep and "/" not in rep and "(" not in rep:
                leaving.add(name_key(rep))

        def seat_juris(seat: str | None) -> tuple[str, str | None]:
            m = re.match(r"district (\d+)$", seat or "")
            if m and f"cocom:{state}{cf}-{m[1]}" in juris:
                return f"cocom:{state}{cf}-{m[1]}", f"District {m[1]}"
            if m:
                return county, f"District {m[1]}"
            return county, "At-large" if seat == "at-large" else seat

        for m in c["commissioners"]:
            j, seat = seat_juris(m.get("seat"))
            people.add(m["name"], {
                "office": "County Commissioner",
                "title": m.get("title") or m.get("role"),
                "seat": seat,
                "juris": j,
                "until": "2026-12-31" if name_key(m["name"]) in leaving else None,
                "src": list(src),
            }, party=m.get("party"))
        for key, office in (("executive", "County Executive"), ("sheriff", "Sheriff")):
            if c.get(key):
                people.add(c[key]["name"], {
                    "office": office, "juris": county,
                    "until": "2026-12-31" if name_key(c[key]["name"]) in leaving else None,
                    "src": list(src),
                }, party=c[key].get("party"))
        for inc in c.get("incoming", []):
            office = {"commissioner": "County Commissioner", "sheriff": "Sheriff", "executive": "County Executive"}[inc["office"]]
            j, seat = seat_juris(inc.get("seat")) if office == "County Commissioner" else (county, None)
            people.add(inc["name"], {
                "office": office, "seat": seat, "juris": j,
                "since": inc["takes_office"], "src": list(src),
            }, party=inc.get("party"))


def hudson_precincts(state: str, juris: dict, people: People) -> None:
    """Municipal + state officials from Hudson's precinct layer (the most
    common value across each muni's / ward's / LD's precincts)."""
    topo = json.loads((Path(WWW_DATA) / f"districts_{state}017.json").read_text())
    rows = [g["properties"] for g in topo["objects"]["hudson-districts"]["geometries"]]
    muni_ids = {v["name"]: k.split(":", 1)[1] for k, v in juris.items() if k.startswith(f"muni:{state}017")}
    src = ["hudson-precincts"]

    def mode(vals):
        vals = [v for v in vals if v]
        return Counter(vals).most_common(1)[0][0] if vals else None

    by_muni = defaultdict(list)
    for r in rows:
        by_muni[r["muni"]].append(r)
    for muni, rs in by_muni.items():
        mid = muni_ids[muni]
        mj = f"muni:{mid}"
        mayor = mode(r["mayor"] for r in rs)
        if mayor:
            people.add(mayor, {"office": "Mayor", "juris": mj, "src": list(src)})
        council = {}
        for r in rs:
            for role, names in r["council"]:
                council.setdefault(role, set()).update(n for n in names if n and n != "<Null>")
        for role, names in council.items():
            for n in sorted(names):
                m = re.match(r"^(.*?)\s+Ward\s+(\S+)$", n)
                if m:
                    people.add(m[1], {"office": "Council Member", "seat": f"Ward {m[2]}", "juris": f"ward:{mid}-{m[2]}", "src": list(src)})
                elif role == "Commissioners":
                    people.add(n, {"office": "Municipal Commissioner", "juris": mj, "src": list(src)})
                elif role == "At-large":
                    people.add(n, {"office": "Council Member", "seat": "At-large", "juris": mj, "src": list(src)})
                elif role == "Council":
                    people.add(n, {"office": "Council Member", "juris": mj, "src": list(src)})
                else:
                    people.add(n, {"office": "Council Member", "title": role, "juris": mj, "src": list(src)})
        wards = defaultdict(list)
        for r in rs:
            if r["ward"]:
                wards[r["ward"]].extend(r["wardCouncil"])
        for w, names in wards.items():
            wj = f"ward:{mid}-{w}"
            # Ward-less towns (a lone "ward 1") list their whole council here.
            seat = f"Ward {w}" if wj in juris else None
            for n in sorted(set(names)):
                people.add(n, {"office": "Council Member", "seat": seat, "juris": wj if seat else mj, "src": list(src)})

    by_ld = defaultdict(list)
    for r in rows:
        if r["ld"]:
            by_ld[int(r["ld"])].append(r)
    for ld, rs in by_ld.items():
        lj = f"ld:{state}{ld:03d}"
        sen = mode(r["stateSenator"] for r in rs)
        if sen:
            people.add(sen, {"office": "State Senator", "juris": lj, "src": list(src)})
        for n in sorted({n for r in rs for n in r["assembly"]}):
            people.add(n, {"office": "Assembly Member", "juris": lj, "src": list(src)})
    gov = mode(r["governor"] for r in rows)
    if gov:
        people.add(gov, {"office": "Governor", "juris": f"state:{state}", "src": list(src)})

    # Cross-checks against the other sources (warn, don't override).
    for r in rows:
        if r["usRep"] and not people.has(r["usRep"]):
            err(f"hudson: US rep {r['usRep']!r} (CD {r['cd']}) not in congress-legislators")
            break
    for cd in sorted({int(r["hccd"]) for r in rows if r["hccd"]}):
        names = {r["commissioner"] for r in rows if r["hccd"] and int(r["hccd"]) == cd and r["commissioner"]}
        for n in names:
            if not people.has(n):
                err(f"hudson: commissioner {n!r} (district {cd}) not in the county roster")


def build(state: str, out_dir: Path) -> Path:
    juris = json.loads((Path(WWW_DATA) / f"juris_{state}.json").read_text())["juris"]
    people = People()
    congress(state, people)
    county_rosters(state, juris, people)
    hudson_precincts(state, juris, people)

    out: dict[str, dict] = {}
    for p in sorted(people.by_key.values(), key=lambda p: p["name"]):
        for r in p["roles"]:
            if r["juris"] not in juris:
                raise ValueError(f"{p['name']}: unknown jurisdiction {r['juris']!r}")
        slug = slugify(p["name"])
        if slug in out:
            raise ValueError(f"slug collision: {slug} ({out[slug]['name']} / {p['name']})")
        out[slug] = p
    path = Path(out_dir) / f"electeds_{state}.json"
    path.write_text(json.dumps({"state": state, "asOf": str(date.today()), "people": out}, ensure_ascii=False, separators=(",", ":")) + "\n")
    offices = Counter(r["office"] for p in out.values() for r in p["roles"])
    err(f"wrote {path}: {len(out)} people; {dict(offices)}; {path.stat().st_size:,} bytes")
    return path
