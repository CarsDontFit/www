# Cars Don’t Fit (cars.dont.fit)

What cars cost the places people live, and who represents them: household car ownership (US Census ACS) for every state, county and town, plus, for New Jersey, transit near homes, crashes, and each district's and town's elected officials.

> ## TL;DR
> - Live at [cars.dont.fit]; staging is [dev.cars.dont.fit].
> - Plans: [`specs/`](specs/).
> - Every source, and how it's fetched: [`data/sources.yml`] (shown on the site's sources page).

[cars.dont.fit]: https://cars.dont.fit
[dev.cars.dont.fit]: https://dev.cars.dont.fit
[`data/sources.yml`]: data/sources.yml

## Pipeline

`cdf` (a Python CLI, in [`cdf/`](cdf/)) builds everything under `www/public/data/`. Each command caches what it downloads under `data/raw/`, so reruns are cheap. `cdf --help` lists them all; `cdf <command> --help` explains each.

```bash
# One-time setup (creates .venv, installs cdf, installs www deps)
spd
cd www && pnpm install && cd ..
```

### Car ownership, every state (ACS B08201 and B01003)

```bash
cdf fetch                      # Census Data API responses: 1Y + 5Y, all geo levels, all years
cdf fetch -r 5Y -l cousub      # subsets are cheap to re-target
cdf build                      # long-format parquet under data/processed/
cdf export                     # per-state-split parquet in www/public/data/ (hyparquet loads it column by column)
cdf places-by-county           # place → county index per state
cdf counties-json              # omnibar indexes
cdf munis-json                 #   (needs places-by-county)
cdf polygons -l state; cdf polygons -l county
cdf polygons -l cousub         # and place, tract: per state, all states by default
```

The Census Data API needs a key: keyless requests get redirected, not answered. Get one free at [api.census.gov/data/key_signup.html] and set `CENSUS_API_KEY` in `.envrc` (mode 600).

[api.census.gov/data/key_signup.html]: https://api.census.gov/data/key_signup.html

### New Jersey's layers

In dependency order (each takes the state, `34`, which is also the default where there is one):

```bash
cdf polygons -l tract -s 34; cdf polygons -l bg -s 34   # tracts, block groups
cdf polygons -l cd -s 34; cdf polygons -l sldu -s 34    # congressional and legislative districts
cdf block-groups 34       # B25044 by block group, from the Census summary files
cdf wards 34              # ward polygons and tract → ward weights (needs munis-json)
cdf juris 34              # every jurisdiction, its ACS totals and page path (needs wards, cd, sldu)
cdf tract-shares 34       # car-free share by tract, for the sketch map atop each page
cdf transit 34            # homes near rail and buses, plus the map's rail and buses, from njt.hccs.dev
cdf crash-stats 34        # crashes a year per jurisdiction, from the crashes project (needs juris)

# Officials, from a pinned snapshot of hudcostreets/electeds
cdf electeds-snapshot <clone>      # copy a clone's officials at a commit to data/officials/
cdf pronouns 34                     # from Wikidata
cdf electeds 34                     # the officials index (needs juris)

cdf sources               # data/sources.yml + each place's officials' sources → sources.json
```

`cdf transit` reads one pinned build of njt.hccs.dev's schedule files (`transit.NJT_BUILD`); `cdf transit -b latest` uses and prints the newest, to pin.

Two commands help inspect outputs: `cdf pq <file>` (schema, rows, value counts, filters) and `cdf places -s <state>`.

### Dev server

```bash
cd www && pnpm dev              # http://localhost:5592
```

## Repos and deploys

- [`CarsDontFit/www`] (public) holds what's live. It only gets `main`, as the same commits, once they're ready.
- `CarsDontFit/www-dev` (private) is where work in progress happens.

Publishing to the public `main` (`git mirror publish`) deploys cars.dont.fit, from GitHub Actions ([`deploy.yml`]).

The parquet files in `www/public/data/` aren't in Git: DVC tracks them, and they're stored in the `cdf-www` R2 bucket (remote `r2` in `.dvc/config`). After regenerating them, run `dvx push` before publishing, so CI can fetch them ([`www/scripts/fetch-data`]). `dvx pull` gets them for a new checkout.

By hand, from a checkout that has the data:

```bash
cd www
pnpm deploy:dev     # dev.cars.dont.fit (not indexed by search engines)
pnpm run deploy     # cars.dont.fit
pnpm deploy:apex    # dont.fit and www.dont.fit, which redirect to cars.dont.fit
```

[`deploy.yml`]: .github/workflows/deploy.yml
[`www/scripts/fetch-data`]: www/scripts/fetch-data

[`CarsDontFit/www`]: https://github.com/CarsDontFit/www

## Data

| Table  | Description                                | Source       | Coverage                                    |
|--------|--------------------------------------------|--------------|---------------------------------------------|
| B08201 | Household Size × Vehicles Available (30 cells) | ACS 1Y + 5Y | 2009-2024 (1Y skips 2020); state / county / place / cousub / tract |
| B01003 | Total Population                           | ACS 1Y + 5Y  | Same as B08201; used for per-capita views   |
| B25044 | Tenure × Vehicles Available                | ACS 5Y summary files | Latest release; NJ block groups      |

Long-format schema (post-`cdf build`):

```
release    1Y | 5Y          (constant per file post-export)
year       2009..2024
geo_level  state|county|place|cousub|tract  (constant per file post-export)
geoid      hierarchical FIPS (e.g. "34017" = NJ Hudson County)
name       human label from Census API
hh_size    -1=any, 1, 2, 3, 4(+)      (B08201 only)
n_vehicles -1=any, 0, 1, 2, 3, 4(+)   (B08201 only)
estimate   Int32 nullable             (B08201)
population Int32 nullable             (B01003)
moe        Int32 nullable             margin of error
```

## Web app (`www/`)

Vite + React 19 + TypeScript + SASS, served by a Cloudflare Worker (which also draws each page's OpenGraph image). Plotly via the [runsascoded fork] + [`pltly`] wrapper; maps via deck.gl. URL-synced state via [`use-prms`]; keyboard navigation + SpeedDial + ShortcutsModal via [`use-kbd`]; tooltips via [`@floating-ui/react`]; fetching via TanStack Query. Parquet is loaded in-browser via [`hyparquet`] (per-state split for `place` and `cousub` so first paint stays fast).

[runsascoded fork]: https://github.com/runsascoded/plotly.js
[`pltly`]: https://gitlab.com/runsascoded/js/pltly
[`use-prms`]: https://github.com/runsascoded/use-prms
[`use-kbd`]: https://github.com/runsascoded/use-kbd
[`@floating-ui/react`]: https://floating-ui.com/docs/react
[`hyparquet`]: https://github.com/hyparam/hyparquet

### URL params
- `r` — release: `5y` (default) | `1y`
- `l` — geo level: `cs` (cousub, default) | `s` | `c` | `p`
- `y` — year (default 2023)
- `s` — state FIPS filter (default `34` = NJ; `--` for all)
- `c` — county FIPS sub-filter (cousub only)
- `v` — view: `p` (stacked %, default) | `n` (counts)
- `T` — theme: omitted=dark, `l`=light, `s`=system

Hotkeys: `r` toggle 1Y/5Y, `l` cycle level, `v` toggle %/#, `Shift+T` cycle theme, `?` open ShortcutsModal.

## Elsewhere

- Elected officials: [hudcostreets/electeds] ([electeds.hccs.dev]), read here through `cdf electeds-snapshot`.
- NJ Transit schedules: [njt.hccs.dev]. Crashes: [crashes.hccs.dev].
- Planned: auto debt ([`specs/auto-debt.md`]) and total cost of ownership ([`specs/tco.md`]).
- The original exploratory notebooks (Hudson County, NJ counties), superseded by the pipeline and site, are in Git history: [`nbs/done/` as of 9fa91d4][nbs].

[hudcostreets/electeds]: https://github.com/hudcostreets/electeds
[electeds.hccs.dev]: https://electeds.hccs.dev
[njt.hccs.dev]: https://njt.hccs.dev
[crashes.hccs.dev]: https://crashes.hccs.dev
[`specs/auto-debt.md`]: specs/auto-debt.md
[`specs/tco.md`]: specs/tco.md
[nbs]: https://github.com/CarsDontFit/www/tree/9fa91d4/nbs/done
