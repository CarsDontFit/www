-- Provisional schema for the cross-project electeds database.
-- See electeds/README.md for context. SQLite-flavored; targets Cloudflare D1
-- once we move it into its own repo.

CREATE TABLE IF NOT EXISTS officials (
  id           TEXT PRIMARY KEY,
  full_name    TEXT NOT NULL,
  given_name   TEXT,
  family_name  TEXT,
  birth_date   TEXT,
  death_date   TEXT,
  source       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS terms (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  official_id         TEXT NOT NULL REFERENCES officials(id),
  office              TEXT NOT NULL,
  jurisdiction_geoid  TEXT,
  district            TEXT,
  party               TEXT,
  start_date          TEXT NOT NULL,
  end_date            TEXT,
  source              TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS terms_jurisdiction ON terms(jurisdiction_geoid);
CREATE INDEX IF NOT EXISTS terms_official     ON terms(official_id);
CREATE INDEX IF NOT EXISTS terms_dates        ON terms(start_date, end_date);
