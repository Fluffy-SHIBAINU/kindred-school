# Healthy Schools

A family view and a School Committee packet for school building health: classroom air, heat, drinking water, and student asthma. This repository is the **UI draft**. Boston is filled in from public data. Massachusetts is the next geography. National coverage comes later.

Hackathon exercise using public and simulated data. Not Boston Public Schools policy, not an official condition assessment, and not medical advice.

## Open the draft

From this folder:

```bash
python3 -m http.server 4173 -d web
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173).

Three screens, from the left:

1. **Families.** Pick a Boston school. The card shows this morning’s TerraBase CO2, PM2.5, and temperature, cooling, the 2015 BuildBPS air rating, the MA DPH student asthma rate, and the SY2025–26 drinking-water result when a PDF is in the public folder. “My child has asthma” is stored only in `localStorage`. The two buttons draft a records request and a 504-plan letter.
2. **School Committee.** Ten Boston buildings ranked with the points shown on the row. Data-check conflicts sit under the table. Parent-report counts under 5 are hidden. A staff member can sign a version (kept in the browser in this draft). **Massachusetts** switches the packet to 12 real schools from the statewide nurse file.
3. **Bots and feedback.** Ingest, data-check, parent-report, and committee-report, plus a worked example: a TechBoston CO2 reading of 98,090 ppm, feedback, and rule TB-CO2-001 waiting for approval. Approving it updates the rule panel in the browser. A server run is not wired yet.

The geography switch is in the header: **Boston Public Schools** or **Massachusetts**. The chip **National: coming later** is not a third dataset.

## What is real on the cards

| Number | Badge | Source | As of |
|---|---|---|---|
| Classroom CO2, PM2.5, temperature, HVAC field | REAL | [TerraBase](https://bostonschoolsiaq.terrabase.com/), latest district reading | Dec 5, 2026, about 10:09 AM ET |
| Cooling list of 10 named schools | REAL | Boston City Council 2025 docket 0149 | 2025 |
| Ventilation and air ratings | REAL | BuildBPS facilities assessment | 2015–16 |
| Pediatric asthma % and percentile | REAL | MA DPH school-nurse surveillance, in the [MassDEP Cumulative Impact Analysis](https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting) workbook | File updated Dec 5, 2025. MA average 10.5% |
| Lead and copper by fixture | REAL | [BPS annual water tests](https://www.bostonpublicschools.org/students-families/bps-water/boston-school-water-quality), SY2025–26 PDFs | Sample dates on each card |
| Enrollment and low-income share | DERIVED | Hackathon building file, from DESE | SY2026 |
| Neighborhood adult asthma | REAL | CDC PLACES 2025, census tract. Not the student rate | 2025 |
| Boiler ratings and work orders | SIMULATED | Hackathon stand-in. Not a real work-order system | Labeled on the card |
| Sensor fault (CO2 above 5,000 ppm) | INFERRED | Rule applied by hand in this draft | Dec 5, 2026 |

The draft shows **10 Boston buildings**, not all 141, and **12 Massachusetts schools** from a file of about 1,565. Eight water PDFs are transcribed on the cards. Quincy Elementary and Samuel Adams have no PDF in the 110-file SY2025–26 folder, and the card says so.

Readings above 5,000 ppm CO2 are not shown as the family number. TechBoston Room 312A reported 98,090 ppm; the card uses the next fresh reading, 1,319 ppm in Room 319, and keeps 98,090 in the evidence log.

## Geography

```text
Boston (this draft, deep)
  classroom sensors, cooling, BuildBPS, BPS water PDFs, student asthma
        |
Massachusetts (this draft, asthma file + a records-request gap)
  student asthma for any MA school
  sensors, cooling, fixture tests: "district data needed"
        |
National: coming later
  NCES locations, NWS forecast, EPA AirNow
```

Outdoor heat can later use the National Weather Service at `api.weather.gov` (no key) for any school with coordinates. It is named in the layer table and not drawn yet.

## Feedback loop, as drawn

The third screen is the layout the bots will use. It is not a running service yet.

```text
finding -> Correct / Wrong / Needs edit / Missing evidence
        -> proposed rule (versioned, shows before and after)
        -> a person approves
        -> the next bot run would apply it
```

Rule TB-CO2-001 is the worked example. Approving it in the draft changes the panel only. It does not re-query TerraBase.

## 3-minute walkthrough of this draft

1. **Families, Boston, Hernandez.** Seven rooms were at or above 78°F at 10 AM, including classrooms near 90°F. Student asthma is 17.3%, 92nd percentile. Water lead is under the action level. Turn on “My child has asthma” and open the records-request draft.
2. **School Committee.** Hernandez ranks first on the published points. Open the TechBoston row: the 98,090 ppm reading is a sensor fault, and the simulated boiler rating conflicts with simulated no-heat work orders. Parent counts under 5 are hidden. Sign the packet.
3. **Massachusetts.** Switch region. Keith Middle in New Bedford is 24.8% asthma, 99th percentile, surveillance enrollment 878. Sensors and cooling say “district data needed.” Draft the request to the district.
4. **Bots.** Show the four bots, the TechBoston finding, the before/after of rule TB-CO2-001, and approve it.

## Still a draft

- Bots do not run on a server. There is no database, audit log, or saved rule beyond the browser.
- The rank is 10 buildings, hand-joined for the draft, not all 141.
- The state screen is 12 schools, not every district rollup.
- 102 of 110 water PDFs are not transcribed on cards. MassDEP’s statewide lead-and-copper sample file is not joined.
- NWS outdoor heat is not called.
- National sources are a note only.

Those pieces are the next build, after this layout is agreed.
