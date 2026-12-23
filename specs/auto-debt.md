# Auto debt

State-level auto-debt statistics, integrated into the per-region story alongside
B08201 vehicle ownership.

**Status:** scaffolding only — sources identified, ingest scripts TBD.

## Sources (priority order)

1. **NY Fed Quarterly Report on Household Debt and Credit** —
   <https://www.newyorkfed.org/microeconomics/hhdc>
   Auth/free. State-level auto-loan balances + delinquency rates, quarterly,
   from the Federal Reserve Bank of New York's Consumer Credit Panel
   (Equifax). Excel/CSV downloads. **Primary source for our purposes.**
2. **Experian "State of the Automotive Finance Market"** — quarterly state
   averages of auto-loan balances + new/used loan amounts. Less granular,
   but cleanly published.
3. **LendingTree Auto Debt Statistics** —
   <https://www.lendingtree.com/auto/debt-statistics/>. Re-publishes
   NY Fed/Equifax data with state breakdowns + per-capita ranking. OK as
   a sanity check.
4. **Visual Capitalist** — what got us started (Dec 2024 map). Aggregator;
   not a primary source. Their underlying data: Lemon Law Experts crunching
   NY Fed + BEA cost-of-living adjustments.

## What we want

- Per-state, per-quarter (or annual): outstanding auto-loan balance, new-loan
  origination, delinquency rate (30+, 60+, 90+).
- Per-capita normalization (ACS B01003, already in this repo).
- Time series back to ~2003 (NY Fed CCP starts then).

## Layout (provisional)

```
auto_debt/
  README.md
  fetch.py    ← (TODO) NY Fed CCP scraper → data/auto_debt/raw/
  build.py    ← (TODO) normalize → data/auto_debt/processed/auto_debt.parquet
              ←        write to www/public/data/auto_debt.parquet
```

## UX

- Add a parallel "Debt" view in the Explorer once the data lands.
- Time-series toggle: "vehicles per HH" vs "auto-loan $ per capita" side by
  side per-state.
