# NJ county and municipal officials

[`electeds_34.json`] is a copy, at one commit, of the people and terms in the [electeds] project ([electeds.hccs.dev]): commissioners, executives and sheriffs in all 21 counties, and mayors and councils in Hudson County's 12 towns. Corrections go there, not here; each place's file there has its sources and notes on gaps and conflicts. This file records that commit (`sha`) and each place's `as_of` date and sources.

To pick up changes:

```bash
hhvs electeds-snapshot ../electeds  # a clone of hudcostreets/electeds; `-r` picks a commit
hhvs electeds                       # → www/public/data/electeds_34.json
hhvs sources                        # → www/public/data/sources.json
```

Members of Congress come from [@unitedstates/congress-legislators][congress-legislators]; state legislators and the governor still come from Hudson's precinct layer, so only Hudson's legislative districts (29, 31, 32, 33) have names.

## Districted counties

Only three counties elect commissioners by district; the other 18 are entirely at-large. Confirmed three ways: Wikipedia's [Board of County Commissioners (New Jersey)][wiki-bocc] table, the 2025/2026 ballots (Clarity ENR), and NJOGIS's statewide election-district layer, whose `COCOM_DIST` field is non-zero only for these three counties.

| FIPS | County | Districts | At-large | Boundary source | Status |
|---|---|---|---|---|---|
| 001 | Atlantic | 5 | 4 | [NJOGIS election districts][njogis-ed] (`COUNTY='Atlantic'`, 151 EDs, dissolve on `COCOM_DIST`) | Stale: pre-2022 lines, do not use |
| 013 | Essex | 5 | 4 | [NJOGIS election districts][njogis-ed] (`COUNTY='Essex'`, 550 EDs, dissolve on `COCOM_DIST`) | Probably current (matches the Clerk's district listing), but ED lines date from 2021 |
| 017 | Hudson | 9 | 0 | [Hudson County `Hudson_County_Commissioner_Districts/FeatureServer/4`][hudson-cd] (9 polygons; `NAME` = district, `Commissioner` = 2026 member) | Current (2022 lines; data edited 2026-02-06) |

Notes:
- **Hudson**: the same geometry is also in [`Commissioner_Districts/FeatureServer/14`][hudson-cd14] (no names, 2022-09-14) and at precinct level in [`HC_Wards_and_Committee_Person_Districts/FeatureServer/17`][hudson-precincts] (476 precincts, `HCCD` field). In that precinct layer, `FH_Dist` is the old freeholder district and disagrees with `HCCD` for some precincts; use `HCCD`.
- **Essex**: no county GIS service with commissioner districts was found. Districts 4 and 5 are whole municipalities and 2 and 3 are whole municipalities plus parts of Newark, so the outer lines are solid. The 2026 ballot had 575 precincts against the layer's 550 EDs, so the Newark D1/D2/D3 splits should be checked before relying on them.
- **Atlantic**: no machine-readable source for the current (2022-03-07) lines was found. Atlantic's ArcGIS Online org has no district layer, and `atlanticcountynj.gov` (which hosts the PDF district map) returns 403 to automated fetches. NJOGIS's `COCOM_DIST` reflects the pre-2022 map (e.g. Pleasantville in D1; the 2022 map puts Longport, Margate and Ventnor in D1 instead). A rebuild is possible from Clarity's per-contest precinct lists (2025 D1/D4, 2026 D3, 2024 D2/D5) joined to ED polygons, or from the county PDF.

NJOGIS layer fields: `OBJECTID, CONGR_DIST, LEGIS_DIST, COCOM_DIST, ELECD_KEY, COUNTY, MUN_NAME, MCODE_SVRS, MCODE_1040, WARD_CODE, ELECD_CODE` (6,348 EDs statewide; data last edited 2021-11-24; flagged "MATURE SUPPORT" by NJOGIS).

[`electeds_34.json`]: electeds_34.json
[electeds]: https://github.com/hudcostreets/electeds
[electeds.hccs.dev]: https://electeds.hccs.dev
[congress-legislators]: https://github.com/unitedstates/congress-legislators
[wiki-bocc]: https://en.wikipedia.org/wiki/Board_of_County_Commissioners_(New_Jersey)
[njogis-ed]: https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Election_Districts_for_New_Jersey/FeatureServer/0
[hudson-cd]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Hudson_County_Commissioner_Districts/FeatureServer/4
[hudson-cd14]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Commissioner_Districts/FeatureServer/14
[hudson-precincts]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/HC_Wards_and_Committee_Person_Districts/FeatureServer/17
