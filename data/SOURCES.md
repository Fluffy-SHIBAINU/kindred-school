# Where the numbers come from

The map combines a cached school file (`web/schools.json`) with campus merges in `server.py`. After those merges the map shows **132 Boston schools** and **1,347 Massachusetts schools**. The raw file has 141 Boston rows and 1,348 Massachusetts rows; leased and duplicate campuses are one marker each.

The footer still says the demo uses sample files. This note says which fields are public, which are derived, and which the card states are missing.

## Public sources

| What the card shows | Source |
|---|---|
| Classroom CO2, temperature, HVAC, windows | TerraBase public API, cached in `web/schools.json`. A school with no fresh reading says so. It is not given a made-up ppm or °F. |
| Student asthma percent, percentile, nurse-file enrollment | MA DPH school-nurse file in the MassDEP Cumulative Impact Analysis workbook, updated Dec 5, 2025. State average 10.5%. |
| Drinking water | BPS SY2025–26 fixture tables. A building with no transcribed table keeps that sentence. No sample date is invented. `water.date` is empty for 133 Boston rows because the table was not transcribed or does not exist. |
| 2015 ventilation and air quality | BuildBPS public assessment. An empty rating is shown as “not rated,” not as a blank. |
| Address, neighborhood, year built, grades, SY2026 enrollment, low-income share, building condition | DESE enrollment and the hackathon building file (BPS profiles and the 2015 facilities file). |
| Builder names, trades, phones, and emails | MA DCAMM certified-contractor lists for P.J. Kennedy & Sons, Commercial Air Control, and Renaud HVAC. Water and asthma firms with no published contact say “No phone or email is published for this firm.” |
| Massachusetts school name, district, grades, coordinates, asthma | The same nurse file and directory extract. Street address is not in that extract, so the card says “Street address isn't in this directory” and names the district. |

## Fields that were empty, and what we did

| Field | How many were empty | What we did |
|---|---|---|
| Boston `grades` | 7 | Filled 4 from the school name, and only when the name is unambiguous. “Middle” becomes 6–8, because every other BPS middle in this file is 6–8. “K-8” in the name becomes K-8. “Elementary” becomes the word Elementary, not a guessed K0–5 span. Endicott, Greenwood Leadership Academy, and Hamilton stay empty in the file. The card says “Grades aren't in the 2015 building file.” |
| Boston `enrollment` | 30 | Filled 12 from the nurse-file enrollment (`asthma.enr`, rounded). Those rows set `enrollmentSource` to `nurse-file`, and the card says “in the nurse file.” The other 18 have no SY2026 count and no nurse-file count. Closed programs (a `*` in the name) say “No current enrollment. This program is closed.” The rest say “Enrollment isn't in the SY2026 file.” |
| Boston `lowIncome` | the same 30 rows | Not derived. A percent would be a guess. The card says “The low-income share isn't in the SY2026 file.” |
| Boston `yearBuilt` | 5 (Hamilton, Kennedy 11–12, both Snowden leased sites, Warren/Prescott Upper) | Not copied from a nearby building. Those addresses are different. The card says “Year built isn't in the 2015 building file.” |
| Boston `air` | 31 schools, plus Trotter (BPS-017) whose sensors are all stale | No number is invented. The card lists “classroom air” under checks that aren't public yet. |
| Boston `heat.hvac` or `heat.windows` | 35 | Left blank in the data when TerraBase has no HVAC field. The heat sentence omits it instead of printing an empty label. |
| Boston `asthma` | 31 | Mostly high schools and programs outside the K–8 nurse file. The card lists asthma as not public yet. |
| Boston `water.date` | 133 | No date is invented. The water sentence already says whether a table is missing. |
| Boston `buildbps.vent` or `buildbps.aq` | a handful of empty strings | Shown as “not rated.” |
| Massachusetts address, enrollment, year built, condition | the whole state list | Not in the extract we have. The card states that, and still shows district, grades, and asthma. |
| `air.fault` null | 108 | Null means no sensor fault. Nothing is shown. |
| `dataNotes` empty | 133 | No note is shown. |
| `heat.hotRooms` empty | 72 | The heat card says no room was over the line. |

## Sample files

Boiler, cooling, and ventilation labels in `building_systems` are sample facilities notes, not a live inspection. The admin card shows them. They are not treated as a missing public check on the parent card. The footer says the demo uses sample files.
