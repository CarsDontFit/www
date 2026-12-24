"""Official portraits, for officials the electeds project has no openly licensed photo of.

Each comes from the official's own government's site (the Legislature, the county, the town), and
is used here under fair use: cropped to a 320×400 thumbnail, credited, linked to the page it comes
from, and removed on request (see the site's /sources page). They are listed in
`data/officials/portraits_<state>.yml`, keyed by electeds person id, with the keys electeds' own
`people.yml` uses for photos (`photo_url`, `photo_source`, `photo_credit`, `photo_crop`), so the
list can move there as it is. The crops are DVX-tracked (`www/public/data/photos.dvc`), not
committed, so taking one down doesn't need a history rewrite.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import sys
import time
import unicodedata
from functools import partial
from pathlib import Path
from urllib.parse import urlparse

import httpx
import yaml
from PIL import Image, ImageDraw, ImageFont, ImageOps

from cdf.electeds import USER_AGENT, snapshot_path
from cdf.paths import DATA, RAW, WWW_DATA

err = partial(print, file=sys.stderr)

PHOTOS = Path(WWW_DATA) / "photos"
CACHE = Path(RAW) / "portraits"
SIZE = (320, 400)
KEYS = ("photo_url", "photo_source", "photo_credit", "photo_crop")
HEADER = """\
# Official portraits from officials' own government sites, for people electeds has no openly
# licensed photo of; used on cars.dont.fit under fair use (see `cdf/portraits.py`).
# `photo_crop`: [left, top, width, height] in pixels of `photo_url`, 4 wide to 5 high; without it,
# the widest 4:5 box, centered, from the top. `cdf portraits` writes the crops.
"""

NJLEG = "https://www.njleg.state.nj.us"
NJLEG_PUB = "https://pub.njleg.gov"
NJLEG_ROSTER = re.compile(r"njleg\.state\.nj\.us/legislative-roster/(\d+)/")

# Towns whose sites run AlphaDog's CMS: officials are listed at `/api/data/GetElectedOfficialsData`,
# and each one's portrait is on their `/Officials/Bio/<Link>` page.
ALPHADOG = {
    "3401703580": ("www.bayonnenj.org", "City of Bayonne"),
    "3401719360": ("www.boroughofeastnewark.com", "Borough of East Newark"),
    "3401728650": ("www.guttenbergnj.org", "Town of Guttenberg"),
    "3401752470": ("www.northbergen.org", "Township of North Bergen"),
    "3401774630": ("www.ucnj.com", "City of Union City"),
}
ALPHADOG_IMG = re.compile(r'<img src="(/_Content/img/officials/[^"]+)"')


def path(state: str) -> Path:
    return Path(DATA) / "officials" / f"portraits_{state}.yml"


def url(person: str) -> str:
    """Where the site serves a person's crop."""
    return f"/data/photos/{person}.jpg"


def load(state: str) -> dict[str, dict]:
    p = path(state)
    if not p.exists():
        return {}
    entries = yaml.safe_load(p.read_text()) or {}
    for pid, e in entries.items():
        extra = set(e) - set(KEYS)
        missing = {"photo_url", "photo_source", "photo_credit"} - set(e)
        if extra or missing:
            raise ValueError(f"{p.name}: {pid}: unknown keys {sorted(extra)}, missing {sorted(missing)}")
    return entries


def save(state: str, entries: dict[str, dict]) -> None:
    lines = [HEADER]
    for pid in sorted(entries):
        e = entries[pid]
        lines.append(f"{pid}:")
        for k in KEYS:
            if k in e:
                v = e[k]
                lines.append(f"  {k}: {json.dumps(v) if k == 'photo_crop' else v}")
    path(state).write_text("\n".join(lines) + "\n")


def _get(client: httpx.Client, u: str, dest: Path, gap: float = 1.0) -> Path:
    """`u`, fetched once into `dest` (later calls read the copy)."""
    if dest.exists():
        return dest
    time.sleep(gap)
    r = client.get(u)
    r.raise_for_status()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(r.content)
    return dest


def _client() -> httpx.Client:
    return httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=60, follow_redirects=True)


def njleg(state: str) -> None:
    """Fill in the Legislature's roster portrait for each legislator in the snapshot without a photo.

    The roster id is the one in the term's source link (`/legislative-roster/<id>/…`); the
    portrait's path comes from the bio record the roster page itself loads."""
    if state != "34":
        raise ValueError("only New Jersey's Legislature is known")
    snap = json.loads(snapshot_path(state).read_text())
    entries = load(state)
    added = kept = 0
    with _client() as client:
        for t in snap["terms"]:
            pid = t["person"]
            if t["office"] not in ("state_senate", "state_assembly") or snap["people"][pid].get("photo_url"):
                continue
            ids = {m[1] for u in t.get("sources") or [] if (m := NJLEG_ROSTER.search(u))}
            if len(ids) != 1:
                err(f"{pid}: expected one roster link in the term's sources, found {sorted(ids)}; skipped")
                continue
            rid = ids.pop()
            bio = json.loads(_get(client, f"{NJLEG}/api/legislatorData/legislatorBio/{rid}", CACHE / "njleg" / f"{rid}.json").read_text())
            rec = bio[0][0] if isinstance(bio[0], list) else bio[0]
            last = snap["people"][pid].get("last_name") or snap["people"][pid]["name"].split()[-1]
            if rec["Last_Name"].strip().lower() not in snap["people"][pid]["name"].lower():
                raise ValueError(f"{pid}: roster {rid} is {rec['Full_Name']!r}, not {last}")
            pic = rec.get("Picture")
            if not pic or pic == "None" or "placeholder" in pic:
                err(f"{pid}: the roster has no portrait")
                continue
            new = {
                "photo_url": f"{NJLEG_PUB}{pic}",
                "photo_source": f"{NJLEG}{rec['BioLink']}",
                "photo_credit": "New Jersey Legislature",
            }
            changed = _put(entries, pid, new)
            added += changed
            kept += not changed
    save(state, entries)
    err(f"wrote {path(state)}: {len(entries)} portraits ({added} new or changed, {kept} unchanged)")


def _put(entries: dict[str, dict], pid: str, new: dict) -> bool:
    """Set `pid`'s entry, keeping its crop if the photo is the same one; whether it changed."""
    old = entries.get(pid, {})
    if old.get("photo_url") == new["photo_url"] and "photo_crop" in old:
        new["photo_crop"] = old["photo_crop"]
    entries[pid] = new
    return old != new


def _words(name: str) -> list[str]:
    """A name's words, lowercase ASCII, without periods or a Jr/Sr suffix."""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\b[js]r\b", "", s.replace(".", "").replace(",", "")).split()


def _match(name: str, officials: list[dict]) -> dict | None:
    """The one official named `name`: by full name, else by first and last name, else by last name
    alone (for nicknames). None if a step finds several (e.g. two Grahams) or none does."""
    w = _words(name)
    for same in (
        lambda o: o == w,
        lambda o: (o[0], o[-1]) == (w[0], w[-1]),
        lambda o: o[-1] == w[-1],
    ):
        found = [o for o in officials if same(_words(o["Name"]))]
        if found:
            return found[0] if len(found) == 1 else None
    return None


def alphadog(state: str) -> None:
    """Fill in the town's portrait for each official of an `ALPHADOG` town without a photo in the
    snapshot: their entry in the town's officials list (by name), then the image on their bio page.
    The CMS's "no photo" placeholder is skipped."""
    snap = json.loads(snapshot_path(state).read_text())
    want = {t["person"]: t["jurisdiction"] for t in snap["terms"] if t["jurisdiction"] in ALPHADOG}
    entries = load(state)
    added = kept = 0
    with _client() as client:
        for juris, (host, credit) in ALPHADOG.items():
            tag = host.split(".")[1]
            listing = _get(client, f"https://{host}/api/data/GetElectedOfficialsData", CACHE / "pages" / f"{tag}-officials.json")
            officials = json.loads(listing.read_text())
            for pid in sorted(p for p, j in want.items() if j == juris):
                if snap["people"][pid].get("photo_url"):
                    continue
                name = snap["people"][pid]["name"]
                o = _match(name, officials)
                if not o:
                    err(f"{pid}: no single match for {name!r} among {host}'s officials; skipped")
                    continue
                page = f"https://{host}/Officials/Bio/{o['Link']}"
                bio = _get(client, page, CACHE / "pages" / f"{tag}-bio-{o['Link'][:60]}.html")
                imgs = ALPHADOG_IMG.findall(html.unescape(bio.read_text(errors="ignore")))
                if len(imgs) != 1:
                    err(f"{pid}: {len(imgs)} portraits on {page}; skipped")
                    continue
                if "no-photo" in imgs[0].lower():
                    err(f"{pid}: {host} has no portrait (placeholder)")
                    continue
                new = {"photo_url": f"https://{host}{imgs[0].replace(' ', '%20')}", "photo_source": page, "photo_credit": credit}
                changed = _put(entries, pid, new)
                added += changed
                kept += not changed
    save(state, entries)
    err(f"wrote {path(state)}: {len(entries)} portraits ({added} new or changed, {kept} unchanged)")


def _original(client: httpx.Client, pid: str, u: str) -> Path:
    ext = Path(urlparse(u).path).suffix.lower() or ".jpg"
    h = hashlib.sha1(u.encode()).hexdigest()[:8]
    return _get(client, u, CACHE / "orig" / f"{pid}-{h}{ext}")


def _box(im: Image.Image, crop: list[int] | None) -> tuple[int, int, int, int]:
    W, H = im.size
    if crop:
        l, t, w, h = crop
        if l < 0 or t < 0 or l + w > W or t + h > H:
            raise ValueError(f"crop {crop} is outside the {W}×{H} image")
        if abs(w * 5 - h * 4) > 5:
            raise ValueError(f"crop {crop} isn't 4:5")
        return l, t, l + w, t + h
    w = min(W, H * 4 // 5)
    h = w * 5 // 4
    l = (W - w) // 2
    return l, 0, l + w, h


def crop(state: str) -> list[str]:
    """Write each portrait's crop to `www/public/data/photos/<person>.jpg`, removing crops no longer
    listed. Returns the person ids."""
    entries = load(state)
    snap = json.loads(snapshot_path(state).read_text())
    unknown = sorted(set(entries) - set(snap["people"]))
    if unknown:
        raise ValueError(f"{path(state).name}: not in the electeds snapshot: {unknown}")
    licensed = sorted(p for p in entries if snap["people"][p].get("photo_url"))
    for p in licensed:
        err(f"{p}: electeds has a photo now; drop the portrait")
    PHOTOS.mkdir(parents=True, exist_ok=True)
    with _client() as client:
        for pid, e in sorted(entries.items()):
            src = _original(client, pid, e["photo_url"])
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im).convert("RGB")
                out = im.crop(_box(im, e.get("photo_crop")))
                if out.width > SIZE[0]:
                    out = out.resize(SIZE, Image.LANCZOS)
                out.save(PHOTOS / f"{pid}.jpg", "JPEG", quality=85, optimize=True)
    stale = [f for f in PHOTOS.glob("*.jpg") if f.stem not in entries]
    for f in stale:
        f.unlink()
    err(f"wrote {len(entries)} crops to {PHOTOS}" + (f", removed {len(stale)}" if stale else ""))
    return sorted(entries)


def sheet(state: str, out: Path, only: list[str] | None = None, cols: int = 8) -> Path:
    """A contact sheet of the crops, labeled with each person's name, for checking them by eye."""
    snap = json.loads(snapshot_path(state).read_text())
    pids = [p for p in sorted(load(state)) if not only or any(o in p for o in only)]
    w, h, label = 160, 200, 34
    rows = (len(pids) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * w, rows * (h + label)), "white")
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default(size=12)
    for i, pid in enumerate(pids):
        x, y = (i % cols) * w, (i // cols) * (h + label)
        with Image.open(PHOTOS / f"{pid}.jpg") as im:
            canvas.paste(im.resize((w, h)), (x, y))
        name = snap["people"][pid]["name"]
        draw.text((x + 3, y + h + 2), name[:24], fill="black", font=font)
        draw.text((x + 3, y + h + 17), pid[:26], fill="gray", font=font)
    out.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out, "JPEG", quality=85)
    err(f"wrote {out}: {len(pids)} portraits")
    return out
