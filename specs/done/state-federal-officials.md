# State and federal officials from the `electeds` project

**Done 2026-12-20**, from `electeds@48eca4f`: 413 people (300 before). As specced, plus:

- `districts_34017.json` no longer carries officials' names at all.
- The "District 12" seat label is dropped for legislative and congressional districts, where the linked district already says it.
- No redirects for the three changed addresses: only the dev site had the old ones.
- Not done here: Atlantic's and Essex's commissioner-district outlines ("Also available", below).

From the `electeds` project, 2026-12-20. It now has everyone this site shows: the governor and lieutenant governor, all 120 legislators, and New Jersey's members of Congress, on top of the counties and Hudson's towns ([electeds.hccs.dev/nj][nj]). So all officials here can come from the one snapshot, and two other readers can go.

If the code has moved to `~/c/cdf/www` by the time this is picked up, it applies there unchanged.

## What improves

| who | now | after |
|---|---|---|
| State legislators | names only, Hudson's 4 districts (29, 31, 32, 33) | all 40 districts, with party, start dates, leadership titles and sources |
| Governor | name only | start date and sources, plus the lieutenant governor |
| Congress | current members | the same, plus the three taking office 2027-01-03 (Districts 2, 7 and 12) |

## Keep the snapshot

Keep `hhvs electeds-snapshot` reading a clone at a commit, rather than calling the API at build time. Builds stay reproducible, and the API's `/areas/34` has no portraits or per-term sources; the seeds have both.

## Work

All in `hhvs/electeds.py` unless noted. Taking a new snapshot (`electeds` at `8b7db8f` or later) fails until 1–4 are done.

1. **Files that share a jurisdiction.** `data/34/state.yml`, `legislature.yml` and `congress.yml` all belong to area `34`, and the last two give just the id (`area: '34'`), so `doc["area"]["id"]` in `snapshot` raises. `files` is also keyed by area, so the three would overwrite each other.
   - Take the jurisdiction's name from `seeds.areas[id].name`.
   - Merge the three into one `files["34"]` entry, with their sources combined: `hhvs/sources.py` makes the place's source list from it. It also links to the entry's `path`, which can be the folder, `data/34`.
   - For terms in those files, always write the term's own `sources`. Leaving them out means "the place's list", which would credit a senator to the governor's site.
2. **Area ids** (`place_key`): `34-ld-33` → `ld:34033`, and `34-cd-8` → `cd:3408`. All 52 districts are already in `juris_34.json` under those keys.
3. **Offices** (`OFFICES`), with the labels used now: `governor` "Governor", `state_senate` "State Senator", `state_assembly` "Assembly Member", `us_senate` "U.S. Senator", `us_house` "U.S. Representative". New: `lieutenant_governor` "Lieutenant Governor", which also needs a rank and short name in the site's office lists (`www/src/lib/juris.ts`, `MapInfo.tsx`).
4. **More than one title.** `electeds_terms` raises if someone has two current titles in an office. Four Assembly members do: DeAngelo, Haider, Park and Schaer. Joining them with a comma is enough.
5. **Remove** `congress()` and `hudson_precincts()`. `districts_34017.json` is still needed for which district each precinct is in, but not for its names.
6. **Sources and docs**: `data/sources.yml` (`electeds`: now state and federal too; `hudson-precincts`: no longer used for names; `congress-legislators`: now by way of `electeds`), and `data/officials/README.md`.

## What will look different

- **Three page addresses change**, because ids come from `electeds`. Add redirects if any are public by then, and use the new ones for commentary files:

  | now | after |
  |---|---|
  | `robert-menendez` | `rob-menendez` |
  | `maria-teresa-ruiz` | `m-teresa-ruiz` |
  | `ravi-bhalla` | `ravi-s-bhalla` |

- **No scheduled end dates.** `congress()` sets `until` to the end of the current term. `electeds` gives an `end` only when someone is actually leaving, so most members of Congress will show just "since".
- **Someone can hold two offices**: Brian P. Stack is Union City's mayor and District 33's senator, as one person with two roles.

## Check

- `hhvs electeds` reports 1 governor, 2 lieutenant governors (Dale Caldwell until 2026-09-25, Shirley U. Emehelu since 2026-11-09), 40 state senators, 80 Assembly members, 2 U.S. senators and 15 representatives (12 now, 3 from January 3).
- In the browser: a legislative district outside Hudson, a congressional district that's about to change hands (2, 7 or 12), and Stack's page.

## Also available

`electeds` now has commissioner-district boundaries for Atlantic and Essex, checked against 2024–2026 ballots: `www/public/geo/boundaries/34001-commissioner-district-<n>.json` and `34013-…` there. This site maps those districts to the whole county, and `data/officials/README.md` says Atlantic's current lines have no machine-readable source, which is no longer so.

[nj]: https://electeds.hccs.dev/nj
