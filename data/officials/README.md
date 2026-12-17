# NJ county officials (as of 2026-12-16)

[`nj_county_officials.json`] lists, for all 21 NJ counties (keyed by 3-digit county FIPS, `001` Atlantic … `041` Warren): the seated Board of County Commissioners, County Executive (where one exists), Sheriff, people elected on 2026-11-03 who take office 2027-01-01 (`incoming`), known vacancies / pending departures, and commissioner-district boundary sources for the districted counties. Each county has its own `sources` and `notes` (vote totals, conflicts, stale sources).

Conventions:
- `role` is normalized to `Director` / `Deputy Director`; where a board uses other titles (Chair / Vice Chair in Atlantic, Bergen, Hudson, Mercer, Union; President / Vice President in Essex; Vice-Director in Cape May), the local title is in `title`. Bergen's and Hudson's "Chair Pro Tempore" have a `title` but no `role`.
- For multi-seat at-large races, `incoming[].replaces` lists the pool of outgoing members rather than inventing a 1:1 pairing.
- `party` is `D` / `R`.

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

## County executives

Five counties: Atlantic (Dennis Levinson, R, term to 2027), Bergen (Jim Tedesco, D, re-elected Nov 2026), Essex (Joseph DiVincenzo Jr., D, re-elected Nov 2026 to a 7th term), Hudson (Craig Guy, D, term to 2027), and Mercer (Dan Benson, D, term to 2027). Union, Monmouth and others have appointed managers/administrators, not elected executives.

## Changes taking effect 2027-01-01 (Nov 3, 2026 election)

- **Atlantic**: Democrats Jonathan Marcellus and Kyle Gornick (at-large) beat incumbents Risley and Byrnes; Richard Healey (D) beat Parker in District 3; Sean Riggin (D) unseated Sheriff O'Donoghue. Board goes 8R-1D to 5R-4D.
- **Cumberland**: Democrats Pepitone, Franceschini and Smith swept three seats (board 4R-3D to 6D-1R); Robert Austino (D) unseated Sheriff Donato. Austino resigned his commission seat on 2026-12-04; Albert Jones (D) was appointed to it 2026-12-14.
- **Monmouth**: Democrats Chelsey Tanner and Sofia Ugarte won both seats (Licitra retired, Anderson lost); board goes 5-0 R to 3R-2D. Results were unofficial (485/488 precincts) when last checked.
- **Salem**: Democrats Charles Hassler (beat Ramsay) and John Ayars (beat Collier for a 1-year unexpired term) won; board goes 5-0 R to 3R-2D. Ayars may already be seated (unexpired terms start on certification); unconfirmed.
- **Morris**: Chris Russo (D) beat Tayfun Selen, the first Democratic countywide win since 1973.
- **Essex**: all 9 seats were up; new members Wilson Pichardo (D1), Medinah Muhammad (D3), and at-large Christine McGrath, Deborah Engel and Abdur Yasin (replacing retiring Mercado, Cooper, Gill, Graham and Sebold).
- **Hudson**: all 9 seats were up; new members Pam Johnson (D3), Ron Bautista (D5, Romano did not run) and Alex Valdez (D9, replacing Cifelli).
- **Passaic**: Nick Veliky (full term, Bruce James's seat, vacant since James died 2026-08-27) and Aleksandra Tasić (rest of John Bartlett's term; Veliky has been the interim appointee there).
- **Mercer**: Nakia White Barr replaces John Cimino (who lost the June primary).
- **Burlington**: Jonathan Chebra replaces retiring Tom Pullion.
- **Cape May**: Curtis Bashaw replaces Will Morey (did not run).
- **Pending**: Sussex's Chris Carney becomes County Clerk in January, so the GOP committee will fill his seat (no name yet). Gloucester's Director Frank DiMarco has been nominated County Clerk (Senate confirmation pending as of 2026-12-04); if confirmed, his seat opens.
- Re-elected with no change: Bergen, Union (and Sheriff Corvelli), Middlesex, Ocean, Camden, Gloucester, Hunterdon, Somerset, Sussex, Warren, Mercer's Sheriff Kemler, Cape May's Sheriff Nolan.

## Gaps and conflicts

- **Not checked against the county's own roster page** because the site returns 403 to automated fetches: Atlantic, Middlesex, Mercer, Passaic, Somerset, Warren. Rosters there come from election results, NJ Globe and other secondary sources.
- **Officer roles not directly confirmed** from a Jan 2026 reorganization record: Atlantic Vice Chair (unknown; Risley is Chairman), Essex President (Pomares, from June 2026 press references), Somerset Director/Deputy (org chart), Sussex Deputy Director (search snippets), Camden Director/Deputy (county site only), Mercer Chair/Vice Chair (June 2026 article).
- **Vote totals**: mostly official or near-final (Clarity ENR, clerk PDFs); some are unofficial news counts (Morris, Hunterdon, Passaic, Somerset, Warren). Winners agree across sources everywhere.
- **Name spellings**: Hudson's sheriff is James M. Davis per the Sheriff's Office and Ballotpedia, but Hudson's precinct layer says "James A. Davis". Hudson's layers give Fanny Cedeño's middle initial as both E. and J.
- **Stale sources**: Wikipedia county articles mostly show "as of 2025" rosters and are wrong for several counties (Atlantic, Camden, Cumberland, Gloucester, Passaic, Sussex, Warren, Hunterdon). The Essex Clerk's district page lists outdated members.

[`nj_county_officials.json`]: nj_county_officials.json
[wiki-bocc]: https://en.wikipedia.org/wiki/Board_of_County_Commissioners_(New_Jersey)
[njogis-ed]: https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/Election_Districts_for_New_Jersey/FeatureServer/0
[hudson-cd]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Hudson_County_Commissioner_Districts/FeatureServer/4
[hudson-cd14]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/Commissioner_Districts/FeatureServer/14
[hudson-precincts]: https://services3.arcgis.com/Stu7jwuXrnM0myT0/arcgis/rest/services/HC_Wards_and_Committee_Person_Districts/FeatureServer/17
