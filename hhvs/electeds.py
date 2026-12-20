"""Elected officials index: ``www/public/data/electeds_<state>.json``.

Sources, merged by person:

- County and municipal officials: the electeds project
  (https://github.com/hudcostreets/electeds, served at electeds.hccs.dev).
  ``snapshot`` copies its terms at one commit into
  ``data/officials/electeds_<state>.json``; ``build`` reads that file, so this
  site changes only when a new snapshot is committed.
- US senators and representatives: @unitedstates/congress-legislators (CC0),
  with term dates and official portraits.
- State legislators (Hudson County's districts only) and the governor: Hudson
  County's precinct layer (``hhvs districts``).

People from the electeds project keep their id there as their slug, so
``/e/<slug>`` here is ``/people/<slug>`` on electeds.hccs.dev.

Each role names its jurisdiction (``juris_<state>.json`` key) and its sources:
ids from ``data/sources.yml``, jurisdiction keys (that place's source list in
``sources.json``), or URLs. ``until`` is the first day out of office.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import date, timedelta
from functools import partial
from pathlib import Path

import yaml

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
    """People by slug; a name already seen (``name_key``) is the same person."""

    def __init__(self) -> None:
        self.by_slug: dict[str, dict] = {}
        self.slugs: dict[str, str] = {}

    def add(self, name: str, role: dict, party: str | None = None, photo: dict | None = None, slug: str | None = None) -> None:
        name = clean_name(name)
        slug = slug or self.slugs.get(name_key(name)) or slugify(name)
        self.slugs.setdefault(name_key(name), slug)
        p = self.by_slug.setdefault(slug, {"name": name, "roles": []})
        if party:
            p["party"] = party
        if photo:
            p["photo"] = photo
        p["roles"].append({k: v for k, v in role.items() if v is not None})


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


OFFICES = {
    "county_commissioner": "County Commissioner",
    "county_executive": "County Executive",
    "sheriff": "Sheriff",
    "mayor": "Mayor",
    "municipal_commission": "Municipal Commissioner",
    "municipal_council": "Council Member",
}
ROLE_TITLES = {"director": "Director", "deputy_director": "Deputy Director", "mayor": "Mayor", "deputy_mayor": "Deputy Mayor"}


def snapshot_path(state: str) -> Path:
    return Path(DATA) / "officials" / f"electeds_{state}.json"


def snapshot(state: str, repo: Path, ref: str = "HEAD") -> Path:
    """Copy the electeds project's people and terms for ``state``, as of commit
    ``ref`` of the clone at ``repo``, to ``data/officials/electeds_<state>.json``.

    Parses and checks the seed files with that project's own loader.
    """
    def git(*args: str) -> str:
        return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True).stdout

    sha, committed = git("log", "-1", "--format=%H %cs", ref).split()
    if not git("branch", "-r", "--contains", sha).strip():
        err(f"warning: {sha[:7]} isn't on any remote branch; links to it on GitHub will 404")
    sys.path.insert(0, str(repo))
    from electeds.seeds import PEOPLE_FILE, load_texts

    paths = [p for p in git("ls-tree", "-r", "--name-only", sha, "data").split("\n") if p.endswith(".yml")]
    texts = {p: git("show", f"{sha}:{p}") for p in paths}
    people_path = f"data/{PEOPLE_FILE}"
    seeds = load_texts(texts, people_path if people_path in texts else None)

    files = {}
    for path, text in texts.items():
        if path == people_path or not path.startswith(f"data/{state}/"):
            continue
        doc = yaml.safe_load(text)
        if not doc.get("offices"):
            continue
        files[str(doc["area"]["id"])] = {
            "path": path,
            "name": doc["area"]["name"],
            "as_of": str(doc["as_of"]),
            "sources": doc.get("sources") or [],
        }

    def compact(d: dict) -> dict:
        return {k: v for k, v in d.items() if v not in (None, [])}

    terms = []
    for t in seeds.terms:
        seat = seeds.seats[t.seat_id]
        office = seeds.offices[seat.office_id]
        if office.jurisdiction_id not in files:
            continue
        # A single-seat-label office (a lone mayor, an all-at-large board) needs no seat label.
        labels = {x.label for x in seeds.seats.values() if x.office_id == office.id}
        terms.append(compact({
            "person": t.person_id,
            "office": office.type,
            "jurisdiction": office.jurisdiction_id,
            "area": seat.area_id,
            "seat": seat.label if len(labels) > 1 else None,
            "party": t.party,
            "start": t.start,
            "end": t.end,
            "observed": t.observed,
            "basis": t.basis,
            "notes": t.notes,
            "sources": t.sources if t.sources != files[office.jurisdiction_id]["sources"] else None,
            "roles": [
                compact({"role": r.role, "title": r.title, "start": r.start, "end": r.end})
                for r in seeds.roles if r.person_id == t.person_id and r.office_id == office.id
            ],
        }))
    terms.sort(key=lambda t: (t["jurisdiction"], t["office"], t["area"], t["person"], t.get("start", "")))
    held = {t["person"] for t in terms}
    people = {
        p.id: compact({"name": p.name, "photo_url": p.photo_url, "photo_credit": p.photo_credit})
        for p in sorted(seeds.people.values(), key=lambda p: p.id) if p.id in held
    }
    path = snapshot_path(state)
    path.write_text(json.dumps({
        "repo": "https://github.com/hudcostreets/electeds",
        "sha": sha,
        "committed": committed,
        "files": dict(sorted(files.items())),
        "people": people,
        "terms": terms,
    }, ensure_ascii=False, indent=1) + "\n")
    err(f"wrote {path}: electeds@{sha[:7]} ({committed}), {len(people)} people, {len(terms)} terms, {len(files)} places")
    return path


def place_key(area_id: str) -> str:
    """Jurisdiction key for an electeds area id: `34017` → `county:34017`,
    `3401736000-ward-e` → `ward:3401736000-E`, `34017-commissioner-district-5` → `cocom:34017-5`."""
    if m := re.fullmatch(r"(\d{10})-ward-(\w+)", area_id):
        return f"ward:{m[1]}-{m[2].upper()}"
    if m := re.fullmatch(r"(\d{5})-commissioner-district-(\d+)", area_id):
        return f"cocom:{m[1]}-{m[2]}"
    kinds = {2: "state", 5: "county", 10: "muni"}
    if not area_id.isdigit() or len(area_id) not in kinds:
        raise ValueError(f"unrecognized area id {area_id!r}")
    return f"{kinds[len(area_id)]}:{area_id}"


def electeds_terms(state: str, juris: dict, people: People) -> None:
    snap = json.loads(snapshot_path(state).read_text())
    today = str(date.today())
    for t in snap["terms"]:
        p = snap["people"][t["person"]]
        key = place_key(t["area"])
        home = place_key(t["jurisdiction"])
        # Board titles turn over at each reorganization; the site drops one past its end.
        held = [r for r in t.get("roles", []) if today < r.get("end", "9999")]
        if len(held) > 1 or any(r.get("start", "") > today for r in held):
            raise ValueError(f"{t['person']}: expected at most one current title, got {held}")
        title = held[0] if held and t.get("start", "") <= today else None
        photo = {"url": p["photo_url"], "credit": p.get("photo_credit", "")} if p.get("photo_url") else None
        people.add(p["name"], {
            "office": OFFICES[t["office"]],
            "title": title and (title.get("title") or ROLE_TITLES[title["role"]]),
            "titleUntil": title and title.get("end"),
            "seat": t.get("seat"),
            # Districts without an outline here (Essex's, Atlantic's) map to the whole county.
            "juris": key if key in juris else home,
            "since": t.get("start"),
            "until": t.get("end"),
            "observed": t.get("observed") if not t.get("start") else None,
            "basis": "secondary" if t["basis"] == "secondary" else None,
            "note": t.get("notes"),
            "src": t.get("sources") or [home],
        }, party=t.get("party"), photo=photo, slug=t["person"])
        people.by_slug[t["person"]]["electeds"] = True


def hudson_precincts(state: str, people: People) -> None:
    """State legislators and the governor from Hudson's precinct layer (the
    most common value across each legislative district's precincts)."""
    topo = json.loads((Path(WWW_DATA) / f"districts_{state}017.json").read_text())
    rows = [g["properties"] for g in topo["objects"]["hudson-districts"]["geometries"]]
    src = ["hudson-precincts"]

    def mode(vals):
        vals = [v for v in vals if v]
        return Counter(vals).most_common(1)[0][0] if vals else None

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


def build(state: str, out_dir: Path) -> Path:
    juris = json.loads((Path(WWW_DATA) / f"juris_{state}.json").read_text())["juris"]
    people = People()
    congress(state, people)
    electeds_terms(state, juris, people)
    hudson_precincts(state, people)

    out = dict(sorted(people.by_slug.items(), key=lambda kv: kv[1]["name"]))
    for p in out.values():
        for r in p["roles"]:
            if r["juris"] not in juris:
                raise ValueError(f"{p['name']}: unknown jurisdiction {r['juris']!r}")
    path = Path(out_dir) / f"electeds_{state}.json"
    path.write_text(json.dumps({"state": state, "asOf": str(date.today()), "people": out}, ensure_ascii=False, separators=(",", ":")) + "\n")
    offices = Counter(r["office"] for p in out.values() for r in p["roles"])
    err(f"wrote {path}: {len(out)} people; {dict(offices)}; {path.stat().st_size:,} bytes")
    return path
