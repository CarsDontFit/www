"""Elected officials index: ``www/public/data/electeds_<state>.json``.

Everyone in it comes from the electeds project
(https://github.com/hudcostreets/electeds, served at electeds.hccs.dev).
``snapshot`` copies its people and terms at one commit into
``data/officials/electeds_<state>.json``; ``build`` reads that file, so this
site changes only when a new snapshot is committed.

People keep their electeds id as their slug, so ``/e/<slug>`` here is
``/people/<slug>`` on electeds.hccs.dev.

Each role names its jurisdiction (``juris_<state>.json`` key) and its sources:
jurisdiction keys (that place's source list in ``sources.json``) or URLs.
``until`` is the first day out of office.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from collections import Counter
from datetime import date
from functools import partial
from os.path import commonpath
from pathlib import Path
from urllib.parse import quote

import yaml

from cdf.paths import DATA, WWW_DATA

err = partial(print, file=sys.stderr)

OFFICES = {
    "us_senate": "U.S. Senator",
    "us_house": "U.S. Representative",
    "governor": "Governor",
    "lieutenant_governor": "Lieutenant Governor",
    "state_senate": "State Senator",
    "state_assembly": "Assembly Member",
    "county_commissioner": "County Commissioner",
    "county_executive": "County Executive",
    "sheriff": "Sheriff",
    "county_clerk": "County Clerk",
    "county_surrogate": "Surrogate",
    "county_register": "Register of Deeds",
    "mayor": "Mayor",
    "municipal_commission": "Municipal Commissioner",
    "municipal_council": "Council Member",
}
# Appointed, not elected: no constituents to tally for. Any other office not in `OFFICES` is an error, so a new
# one in electeds gets a decision.
APPOINTED = {"attorney_general", "state_cabinet", "county_prosecutor", "authority_board", "authority_executive"}
# Portraits cropped to a person's face (about 320×400), served by the electeds site with CORS.
HEADSHOTS = "https://electeds.hccs.dev/photos"

ROLE_TITLES = {"director": "Director", "deputy_director": "Deputy Director", "mayor": "Mayor", "deputy_mayor": "Deputy Mayor"}


def snapshot_path(state: str) -> Path:
    return Path(DATA) / "officials" / f"electeds_{state}.json"


def pronouns_path(state: str) -> Path:
    return Path(DATA) / "officials" / f"pronouns_{state}.json"


WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"
USER_AGENT = "cars.dont.fit data build (https://cars.dont.fit)"
# Wikidata's "sex or gender" (P21) values, and the pronoun the site uses for each.
P21_PRONOUNS = {
    "Q6581097": "he",    # male
    "Q6581072": "she",   # female
    "Q15145778": "he",   # cisgender man
    "Q15145779": "she",  # cisgender woman
    "Q2449503": "he",    # trans man
    "Q1052281": "she",   # trans woman
    "Q48270": "they",    # non-binary
}


def fetch_pronouns(state: str) -> Path:
    """Look up the snapshot's people with Wikidata ids in one query, and write
    each one's pronoun (from "sex or gender", P21) to
    ``data/officials/pronouns_<state>.json``. People without a Wikidata id, or
    whose P21 isn't in ``P21_PRONOUNS``, are left out, and the site names them
    instead."""
    import httpx

    snap = json.loads(snapshot_path(state).read_text())
    ids = {p["wikidata"]: pid for pid, p in snap["people"].items() if p.get("wikidata")}
    values = " ".join(f"wd:{q}" for q in sorted(ids))
    query = f"SELECT ?item ?gender WHERE {{ VALUES ?item {{ {values} }} ?item wdt:P21 ?gender }}"
    res = httpx.post(
        WIKIDATA_SPARQL,
        data={"query": query},
        headers={"Accept": "application/sparql-results+json", "User-Agent": USER_AGENT},
        timeout=60,
    )
    res.raise_for_status()
    found: dict[str, set[str]] = {}
    for b in res.json()["results"]["bindings"]:
        q = b["item"]["value"].rsplit("/", 1)[1]
        found.setdefault(q, set()).add(b["gender"]["value"].rsplit("/", 1)[1])
    people = {}
    for q, pid in sorted(ids.items(), key=lambda kv: kv[1]):
        pronouns = {P21_PRONOUNS.get(g) for g in found.get(q, ())}
        if len(pronouns) == 1 and None not in pronouns:
            people[pid] = {"pronoun": pronouns.pop(), "wikidata": q}
        else:
            err(f"{pid} ({q}): P21 {sorted(found.get(q, ()))}; left out")
    path = pronouns_path(state)
    path.write_text(json.dumps({
        "source": "Wikidata, sex or gender (P21)",
        "queried": str(date.today()),
        "people": people,
    }, indent=1) + "\n")
    err(f"wrote {path}: {len(people)} of {len(snap['people'])} people ({len(ids)} with Wikidata ids)")
    return path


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
    from electeds.photos import LICENSES
    from electeds.seeds import PEOPLE_FILE, load_texts

    paths = [p for p in git("ls-tree", "-r", "--name-only", sha, "data").split("\n") if p.endswith(".yml")]
    texts = {p: git("show", f"{sha}:{p}") for p in paths}
    people_path = f"data/{PEOPLE_FILE}"
    seeds = load_texts(texts, people_path if people_path in texts else None)

    docs: dict[str, dict[str, dict]] = {}
    for path, text in texts.items():
        if path == people_path or not path.startswith(f"data/{state}/"):
            continue
        doc = yaml.safe_load(text)
        if not doc.get("offices"):
            continue
        # A file either defines its area or names one defined in another file.
        area = doc["area"]
        docs.setdefault(str(area["id"] if isinstance(area, dict) else area), {})[path] = doc
    files = {
        area_id: {
            "path": commonpath(by_path),
            "name": seeds.areas[area_id].name,
            # Files of past terms (`history/`) have no `as_of`.
            "as_of": min(str(doc["as_of"]) for doc in by_path.values() if "as_of" in doc),
            "sources": list(dict.fromkeys(u for doc in by_path.values() for u in doc.get("sources") or [])),
        }
        for area_id, by_path in docs.items()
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
        # A term without sources uses its place's list, which has to be its own file's.
        listed = files[office.jurisdiction_id]["sources"] if len(docs[office.jurisdiction_id]) == 1 else None
        terms.append(compact({
            "person": t.person_id,
            "office": office.type,
            "jurisdiction": office.jurisdiction_id,
            "area": seat.area_id,
            "seat": seat.label if len(labels) > 1 else None,
            "party": t.party,
            "start": t.start,
            # Start of unbroken service in the office, through earlier terms (on earlier maps, say); where it isn't `start`.
            "since": t.since if t.since != t.start else None,
            "end": t.end,
            "observed": t.observed,
            "basis": t.basis,
            "notes": t.notes,
            "sources": t.sources if t.sources != listed else None,
            "roles": [
                compact({"role": r.role, "title": r.title, "start": r.start, "end": r.end})
                for r in seeds.roles if r.person_id == t.person_id and r.office_id == office.id
            ],
        }))
    terms.sort(key=lambda t: (t["jurisdiction"], t["office"], t["area"], t["person"], t.get("start", "")))
    held = {t["person"] for t in terms}
    people = {
        p.id: compact({
            "name": p.name,
            "last_name": p.last_name,
            "wikidata": p.wikidata,
            "wikipedia": p.wikipedia,
            "ballotpedia": p.ballotpedia,
            "photo_url": p.photo_url,
            "photo_source": p.photo_source,
            "photo_credit": p.photo_credit,
            "photo_license": p.photo_license,
            "photo_license_url": LICENSES[p.photo_license] if p.photo_license else None,
        })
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


# Census GEOIDs: legislative districts are state + 3 digits, congressional + 2.
DISTRICT_DIGITS = {"ld": 3, "cd": 2}


def uri_component(s: str) -> str:
    """JavaScript's `encodeURIComponent`, so links match the electeds API's `wikipedia_url` / `ballotpedia_url`."""
    return quote(s, safe="!'()*")


def place_key(area_id: str) -> str:
    """Jurisdiction key for an electeds area id: `34017` → `county:34017`,
    `3401736000-ward-e` → `ward:3401736000-E`, `34017-commissioner-district-5` → `cocom:34017-5`,
    `34-ld-33` → `ld:34033`, `34-cd-8` → `cd:3408`."""
    if m := re.fullmatch(r"(\d{10})-ward-(\w+)", area_id):
        return f"ward:{m[1]}-{m[2].upper()}"
    if m := re.fullmatch(r"(\d{5})-commissioner-district-(\d+)", area_id):
        return f"cocom:{m[1]}-{m[2]}"
    if m := re.fullmatch(r"(\d{2})-(ld|cd)-(\d+)", area_id):
        return f"{m[2]}:{m[1]}{int(m[3]):0{DISTRICT_DIGITS[m[2]]}d}"
    kinds = {2: "state", 5: "county", 10: "muni"}
    if not area_id.isdigit() or len(area_id) not in kinds:
        raise ValueError(f"unrecognized area id {area_id!r}")
    return f"{kinds[len(area_id)]}:{area_id}"


def past_map(area_id: str) -> re.Match | None:
    """A district on an earlier map: `34-cd-4@1992` → its number and map."""
    return re.fullmatch(r"\d{2}-(?:ld|cd)-(\d+)@(\d{4})", area_id)


def districts_label(terms: list[dict]) -> str:
    """Earlier-map districts of `terms`, in order: "District 3 (1984 map), District 6 (1992, 2002 and 2012 maps)"."""
    maps: dict[str, list[str]] = {}
    for t in terms:
        m = past_map(t["area"])
        if m[2] not in maps.setdefault(m[1], []):
            maps[m[1]].append(m[2])
    def years(ys: list[str]) -> str:
        return ys[0] if len(ys) == 1 else f"{', '.join(ys[:-1])} and {ys[-1]}"
    return ", ".join(f"District {n} ({years(ys)} map{'s' if len(ys) > 1 else ''})" for n, ys in maps.items())


def runs(terms: list[dict]) -> list[tuple[dict, list[dict]]]:
    """`terms` as roles: each term on a current area, with the earlier-map terms in unbroken service just before it
    (`since` chains them), and each run of earlier-map terms that no current one continues, as (its last, the run)."""
    chains: dict[tuple, list[dict]] = {}
    for i, t in enumerate(terms):
        since = t.get("since", t.get("start"))
        chains.setdefault((t["person"], t["office"], t["jurisdiction"], since or i), []).append(t)
    out = []
    for chain in chains.values():
        run: list[dict] = []
        for t in sorted(chain, key=lambda t: t.get("start") or t.get("end") or ""):
            if past_map(t["area"]):
                run.append(t)
            else:
                out.append((t, run))
                run = []
        if run:
            out.append((run[-1], run))
    return out


def people_index(snap: dict, juris: dict) -> dict[str, dict]:
    """The snapshot's people, current, upcoming and former, by id, each with a role per term. Earlier-map terms
    join the role they continue into, or are one role per unbroken run."""
    today = str(date.today())
    # Each person's party in their latest term with one (Van Drew's switch, say).
    party = {t["person"]: t["party"] for t in sorted(snap["terms"], key=lambda t: t.get("start") or "") if t.get("party")}
    people: dict[str, dict] = {}
    for t, run in runs([t for t in snap["terms"] if t["office"] not in APPOINTED]):
        home = place_key(t["jurisdiction"])
        # Earlier maps' districts have no outline here: their roles map to the whole state.
        key = home if past_map(t["area"]) else place_key(t["area"])
        # Titles turn over at each reorganization; the site drops one past its end.
        held = [r for r in t.get("roles", []) if today < r.get("end", "9999")]
        ends = {r.get("end") for r in held}
        if len(ends) > 1 or any(r.get("start", "") > today for r in held):
            raise ValueError(f"{t['person']}: expected current titles with one end date, got {held}")
        if t.get("start", "") > today:
            held = []
        role = {
            "office": OFFICES[t["office"]],
            "title": ", ".join(r.get("title") or ROLE_TITLES[r["role"]] for r in held) or None,
            "titleUntil": held[0].get("end") if held else None,
            # "District 12" says nothing the congressional or legislative district doesn't.
            "seat": t.get("seat") if key.split(":")[0] not in DISTRICT_DIGITS and not run else None,
            # Districts without an outline here (Essex's, Atlantic's) map to the whole county.
            "juris": key if key in juris else home,
            "area": districts_label(run) if run and run[-1] is t else None,
            "earlier": districts_label(run) if run and run[-1] is not t else None,
            "since": run[0].get("start") if run else t.get("start"),
            "until": t.get("end"),
            "observed": t.get("observed") if not t.get("start") else None,
            "basis": "secondary" if t["basis"] == "secondary" else None,
            "note": t.get("notes"),
            "src": list(dict.fromkeys(u for x in [*run, t] for u in x.get("sources") or [home])),
        }
        src = snap["people"][t["person"]]
        p = people.setdefault(t["person"], {"name": src["name"], "roles": []})
        if t["person"] in party:
            p["party"] = party[t["person"]]
        if src.get("last_name"):
            p["lastName"] = src["last_name"]
        if src.get("wikipedia"):
            p["wikipedia"] = f"https://en.wikipedia.org/wiki/{uri_component(src['wikipedia'].replace(' ', '_'))}"
        if src.get("ballotpedia"):
            p["ballotpedia"] = f"https://ballotpedia.org/{uri_component(src['ballotpedia'])}"
        if src.get("photo_url"):
            # The electeds site's cropped copy, which it serves for this; `source` has the original.
            p["photo"] = {
                "url": f"{HEADSHOTS}/{t['person']}.jpg",
                "credit": src["photo_credit"],
                "license": src["photo_license"],
                "source": src["photo_source"],
            }
            if src.get("photo_license_url"):
                p["photo"]["licenseUrl"] = src["photo_license_url"]
        p["roles"].append({k: v for k, v in role.items() if v is not None})
    return people


def build(state: str, out_dir: Path) -> Path:
    juris = json.loads((Path(WWW_DATA) / f"juris_{state}.json").read_text())["juris"]
    snap = json.loads(snapshot_path(state).read_text())
    people = people_index(snap, juris)
    pronouns = pronouns_path(state)
    if pronouns.exists():
        for pid, p in json.loads(pronouns.read_text())["people"].items():
            if pid in people:
                people[pid]["pronoun"] = p["pronoun"]
    # Official portraits (fair use), where electeds has no openly licensed photo.
    from cdf import portraits
    for pid, e in portraits.load(state).items():
        if pid not in people:
            err(f"{portraits.path(state).name}: {pid} isn't in the snapshot; skipped")
            continue
        if "photo" in people[pid]:
            err(f"{portraits.path(state).name}: {pid} has an openly licensed photo in electeds now; drop their portrait")
            continue
        if not (portraits.PHOTOS / f"{pid}.jpg").exists():
            raise FileNotFoundError(f"{pid}: no crop; run `cdf portraits` (or `dvx pull`)")
        people[pid]["photo"] = {"url": portraits.url(pid), "credit": e["photo_credit"], "source": e["photo_source"], "basis": "fair use"}

    out = dict(sorted(people.items(), key=lambda kv: kv[1]["name"]))
    for p in out.values():
        for r in p["roles"]:
            if r["juris"] not in juris:
                raise ValueError(f"{p['name']}: unknown jurisdiction {r['juris']!r}")
    path = Path(out_dir) / f"electeds_{state}.json"
    path.write_text(json.dumps({"state": state, "asOf": str(date.today()), "people": out}, ensure_ascii=False, separators=(",", ":")) + "\n")
    offices = Counter(r["office"] for p in out.values() for r in p["roles"])
    err(f"wrote {path}: {len(out)} people; {dict(offices)}; {path.stat().st_size:,} bytes")
    return path
