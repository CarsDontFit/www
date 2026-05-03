# TCO (Total Cost of Ownership)

Annual cost of owning a car (depreciation + finance + insurance + fuel +
maintenance + registration). National baseline + per-state variance, joinable
back to ACS regions for per-capita / per-household total-spend estimates.

**Status:** scaffolding only — sources identified, ingest scripts TBD.

## Sources

### National baseline

- **AAA "Your Driving Costs"** (annual) —
  <https://newsroom.aaa.com/auto/your-driving-costs/>
  The de facto primary source. Broken out by vehicle class (small / medium /
  SUV / pickup / EV / hybrid) and by component (depreciation / fuel /
  finance / insurance / maintenance / license & registration). Released
  August/September each year; we'd ingest the PDF or the spreadsheet
  AAA publishes alongside.
- **MoneyGeek / Bankrate / NerdWallet** — re-publish AAA + add commentary.
  Useful for cross-checks but secondary.
- **BEA Personal Consumption Expenditures (PCE)** — vehicle-related
  categories (purchase, leases, fuel, insurance, repair). Time series
  going back decades. Doesn't break out per-vehicle, but useful for
  national totals + trends.

### Per-state variance

- **Insurance**: NAIC Auto Insurance Database Report (annual) — average
  premium per state. <https://content.naic.org/cipr-topics/auto-insurance>
- **Fuel taxes + prices**: EIA weekly retail gasoline prices (per state /
  PADD region). <https://www.eia.gov/dnav/pet/>
- **Registration fees**: per-state, scraped from DMV pages or aggregator
  like the *Federal Highway Admin Highway Statistics* report.
- **Sales tax on vehicles**: per-state from the state revenue dept or
  Tax Foundation aggregations.

## What we want

For each (year, state):
- Estimated annual TCO for a "median" vehicle (use AAA medium-SUV as the
  baseline; adjust components by per-state variance).
- Multiply by total vehicles (from B08201 + sum-of-N×households-with-N) to
  get total per-state vehicle spend.
- Per-capita / per-HH = divide by ACS B01003 / total-HHs.

## Layout (provisional)

```
tco/
  README.md
  fetch.py    ← (TODO) AAA + NAIC + EIA scrapers
  build.py    ← (TODO) compose annual TCO per (year, state)
```
