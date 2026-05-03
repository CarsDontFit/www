# Electeds

Cross-project shared resource: a database of elected officials (federal, state,
local) with their tenures (start/end, office, jurisdiction GEOID, party).

**Status:** scaffolded here for now; planned to be split out into its own repo
+ Cloudflare D1 + a small CFW HTTP API once the schema stabilizes. Other
projects (notably [`crashes`][crashes]) will consume the same DB.

[crashes]: https://github.com/hudcostreets/crashes

## Why

> "Stats during X's time in office" — partition each project's data by who was
> in office. Crashes-during-tenure, vehicle-ownership-during-tenure,
> auto-debt-during-tenure. Useful in many projects, deserves its own home.

## Schema sketch

```sql
CREATE TABLE officials (
  id TEXT PRIMARY KEY,         -- stable cross-source ID (bioguide / OpenStates / synthesized)
  full_name TEXT NOT NULL,
  given_name TEXT,
  family_name TEXT,
  birth_date TEXT,             -- ISO 8601, optional
  death_date TEXT,
  source TEXT NOT NULL         -- 'congress-legislators' | 'openstates' | 'ballotpedia' | …
);

CREATE TABLE terms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  official_id TEXT NOT NULL REFERENCES officials(id),
  office TEXT NOT NULL,        -- 'us_senator' | 'us_representative' | 'governor' | 'state_senator' | 'state_house' | 'mayor' | …
  jurisdiction_geoid TEXT,     -- FIPS GEOID (state, county, place, cousub) — null for federal
  district TEXT,               -- 'NJ-08' | '12' | 'At-Large' | null
  party TEXT,
  start_date TEXT NOT NULL,    -- ISO 8601
  end_date TEXT,               -- null = currently serving
  source TEXT NOT NULL
);

CREATE INDEX terms_jurisdiction ON terms(jurisdiction_geoid);
CREATE INDEX terms_official ON terms(official_id);
CREATE INDEX terms_dates ON terms(start_date, end_date);
```

## Sources (priority order)

1. **Federal**: [@unitedstates/congress-legislators][cl] — public-domain YAML,
   covers Congress + presidents + VPs back to 1789. Trivial ingest.
2. **State**: [Open States][os] (`openstates.org/data/`) — bulk CSV/JSON dumps
   per state, free, MIT-licensed.
3. **Local**: hardest. [Ballotpedia][bp] has the broadest coverage; commercial
   API/bulk dump pricing varies. Worth asking re: research/non-profit access.

[cl]: https://github.com/unitedstates/congress-legislators
[os]: https://openstates.org/data/
[bp]: https://developer.ballotpedia.org/

## Layout (provisional)

```
electeds/
  README.md          ← this file
  schema.sql         ← provisional DDL (see above)
  ingest/
    federal.py       ← @unitedstates/congress-legislators → SQLite
    openstates.py    ← Open States bulk → SQLite
    ballotpedia.py   ← (TODO) bulk import
  data/
    electeds.db      ← SQLite snapshot (gitignored when over a few MB)
```

When this is ready to spin out, the steps are:

1. `git filter-repo` (or just copy + commit) into a fresh `electeds` repo
2. Add a Cloudflare Worker that serves `/officials/:geoid?date=YYYY-MM-DD`
3. Update `crashes` and `household-vehicles` to fetch from the worker
4. Cache in `tmp/electeds-snapshot.json` per consuming project for offline/CI
