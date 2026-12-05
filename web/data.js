/* Numbers below were read from public files for this UI draft.
   TerraBase latest pull: 2026-12-05 about 10:09 AM ET.
   https://bostonschoolsiaq.terrabase.com/
   Pediatric asthma: MassDEP Cumulative Impact Analysis workbook, updated 2025-12-05.
   https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting
   Drinking water: BPS SY2025-26 fixture PDFs.
   https://www.bostonpublicschools.org/students-families/bps-water/boston-school-water-quality
   BuildBPS ratings: public 2015-16 assessment. City Council cooling list: 2025 docket 0149.
   Work orders and system labels marked as sample files are not real conditions. */
window.HS = {
  maAverage: 10.5,
  councilList: [
    "Bates", "Otis", "Mather", "Kenny", "Lee Academy", "Charles H. Taylor",
    "Melvin H. King Middle", "Melvin H. King High", "Community Academy", "Mozart"
  ],
  boston: [
    {
      id: "BPS-107",
      name: "Rafael Hernandez K-8",
      fileName: "Hernandez, Rafael K-8",
      neighborhood: "Jamaica Plain",
      address: "61 School Street, Roxbury",
      yearBuilt: 1923,
      grades: "K-8",
      enrollment: 332,
      lowIncome: 0.605,
      condition: "Fair",
      deseBuilding: "00350691",
      deseNote: null,
      asthma: { prev: 17.3, pctile: 92, cases: 63, enr: 363.7, code: "00350691" },
      adult: { prev: 13.5, ci: "12.1–15.1", tract: "Census Tract 813.01" },
      air: {
        co2Med: 520, co2High: 1047, co2Room: "Room 201", co2Band: "Moderate",
        co2N: 24, co2Stale: 1, co2Over: 1,
        pmMed: 2.5, pmHigh: 6.2, pmRoom: "Room 214",
        tempMed: 73.2, tempHigh: 96.1, tempRoom: "Nurse's office", hot: 7,
        hotRooms: [
          ["Nurse's office", 96.1, "Ask the school to confirm this sensor"],
          ["Room 103", 89.8],
          ["Room 102", 89.0],
          ["Room 209", 85.2],
          ["Room 201", 83.7],
          ["Room 205", 79.5],
          ["Room 10", 78.4]
        ],
        fault: null
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: false,
        plain: "TerraBase lists HVAC as Not Applicable: windows are the primary ventilation. Hernandez is not one of the 10 schools named in City Council 2025 docket 0149."
      },
      buildbps: { vent: "Replace", ventEd: "Poor", aq: "Poor" },
      water: {
        found: true,
        date: "January 29, 2026",
        leadHigh: "1.2 µg/L at fountain WF-6F",
        copperHigh: "546 µg/L at fountain WF-8F",
        dns: false,
        plain: "Every listed fixture was sampled. The highest lead result is 1.2 µg/L, under the 15 µg/L action level. The highest copper result is 546 µg/L, under 1,300."
      },
      building_systems: "The sample heating-distribution note says radiator valves are seized and some rooms overheat. That agrees with this morning’s real temperature readings. The sample file also rates the boiler Poor.",
      why: "Seven rooms were at or above 78°F by 10 AM, including classrooms at 90°F and 89°F. The 2015 air-quality rating is Poor and ventilation is Replace. In the school-nurse file, 17.3% of students have asthma, the 92nd percentile in Massachusetts. Windows are the main ventilation.",
      flags: ["Rooms hot today", "Asthma 92nd percentile"]
    },
    {
      id: "BPS-124",
      name: "TechBoston Academy",
      fileName: "TechBoston Academy",
      neighborhood: "Dorchester",
      address: "9 Peacevale Road, Dorchester",
      yearBuilt: 1925,
      grades: "6-12",
      enrollment: 869,
      lowIncome: 0.849,
      condition: "Fair",
      deseBuilding: "00350657",
      asthma: { prev: 12.5, pctile: 71, cases: 36, enr: 287, code: "00350657" },
      asthmaNote: "The school-nurse file’s average enrollment for this code is 287. The building file lists 869 students in SY2026. TechBoston serves grades 6–12; the prevalence file is the K–8 surveillance table, so the percent may cover only part of the school.",
      adult: { prev: 12.7, ci: "11.4–14.1", tract: "Census Tract 1005" },
      air: {
        co2Med: 446, co2High: 1319, co2Room: "Room 319", co2Band: "Moderate",
        co2N: 73, co2Stale: 4, co2Over: 1,
        pmMed: 2.1, pmHigh: 7.2, pmRoom: "Room 207A",
        tempMed: 70.4, tempHigh: 81.8, tempRoom: "Room 107", hot: 5,
        hotRooms: [
          ["Room 107", 81.8],
          ["Room B6", 79.9],
          ["Room 111", 79.1],
          ["Room 106", 79.1],
          ["Room 201", 78.6]
        ],
        fault: "Sensor DHS-3-312ACR in Room 312A reported 98,090 ppm CO2 at 10:08 AM, with TerraBase status High. A classroom reading that high is not usable. The next fresh reading in the building is 1,319 ppm in Room 319. The family number uses 1,319."
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: false,
        plain: "TerraBase lists HVAC as Not Applicable: windows are the primary ventilation. TechBoston is not named on the 2025 City Council list of 10 schools."
      },
      buildbps: { vent: "Moderate", ventEd: "Poor", aq: "Poor" },
      water: {
        found: true,
        date: "August 12, 2025",
        leadHigh: "0.7 µg/L",
        copperHigh: "725 µg/L at fountain WF-7B",
        dns: false,
        plain: "Highest lead result is 0.7 µg/L, under the 15 µg/L action level. Highest copper is 725 µg/L, under 1,300. A few kitchen fixtures were not sampled because there was no ice, or the water was hot."
      },
      building_systems: "Sample systems rate the boiler Good and the heating pipes Good. Sample work orders from 2024 through 2026 include 98 Emergency HVAC tickets, with repeated lines “No heat building-wide” and boiler lockouts. Both sides are sample. They conflict, so a person should review them before anyone treats the boiler rating as current.",
      why: "Five rooms were at or above 78°F, and one classroom reached moderate CO2. A live sensor also reported 98,090 ppm; that reading is held out of the family number as a sensor fault. Air quality was rated Poor in 2015, and windows are the main ventilation. Sample boiler ratings conflict with sample no-heat work orders.",
      flags: ["Sensor fault", "Rooms hot today", "Sample conflict"]
    },
    {
      id: "BPS-055",
      name: "Mather Elementary",
      fileName: "Mather Elementary",
      neighborhood: "Dorchester",
      address: "24 Parish Street, Dorchester",
      yearBuilt: 1905,
      grades: "K-5",
      enrollment: 479,
      lowIncome: 0.683,
      condition: "Fair",
      deseBuilding: "00350227",
      asthma: { prev: 14.7, pctile: 83, cases: 68, enr: 462.3, code: "00350227" },
      adult: { prev: null },
      air: {
        co2Med: 416, co2High: 630, co2Room: "Room 120", co2Band: "Typical",
        co2N: 38, co2Stale: 1, co2Over: 0,
        pmMed: 1.6, pmHigh: 3.0, pmRoom: "Room 104",
        tempMed: 68.5, tempHigh: 72.8, tempRoom: "Main office", hot: 0,
        hotRooms: [],
        fault: null
      },
      cooling: {
        hvac: "Supplementary / Limited",
        windowsPrimary: true,
        council: true,
        plain: "On the City Council 2025 docket 0149 list of schools without adequate cooling. TerraBase HVAC field: Supplementary / Limited. Operable windows are also marked as a ventilation source."
      },
      buildbps: { vent: "Replace", ventEd: "Deficient", aq: "Deficient" },
      water: {
        found: true,
        date: "January 13, 2026",
        leadHigh: "below 0.5 µg/L at every sampled fountain",
        copperHigh: "229 µg/L",
        dns: true,
        plain: "Sampled fountains are under the lead action level. Three fixtures were not sampled: WF-1B no flow, WF-6B no flow, and WF-8B no power and no flow."
      },
      building_systems: null,
      why: "Mather is on the City Council list for inadequate cooling. The 2015 air-quality and educational ventilation ratings are Deficient, and ventilation distribution is Replace. Three drinking-water fixtures had no flow. Student asthma is 14.7%, the 83rd percentile. Classrooms were not hot at 10 AM today.",
      flags: ["Cooling list", "Fountain out", "Air rated Deficient"]
    },
    {
      id: "BPS-123",
      name: "Josiah Quincy Elementary",
      fileName: "Quincy, Josiah Elementary",
      neighborhood: "Chinatown",
      address: "885 Washington Street, Boston",
      yearBuilt: 1976,
      grades: "K-5",
      enrollment: 719,
      lowIncome: 0.526,
      condition: "Fair",
      deseBuilding: "00350286",
      asthma: { prev: 18.2, pctile: 93, cases: 125.3, enr: 687, code: "00350286" },
      asthmaNote: "The building file uses DESE code 00350286, which matches Quincy Elementary in the nurse file. Quincy Upper is a different code, 00350565, at 27.3%.",
      adult: { prev: 11.9, ci: "10.4–13.5", tract: "Census Tract 702.01" },
      air: {
        co2Med: 403, co2High: 547, co2Room: "Room 210", co2Band: "Typical",
        co2N: 49, co2Stale: 2, co2Over: 0,
        pmMed: 0.3, pmHigh: 0.6, pmRoom: "Room 313",
        tempMed: 74.9, tempHigh: 82.1, tempRoom: "Room 218", hot: 5,
        hotRooms: [
          ["Room 218", 82.1],
          ["Room 318", 79.0],
          ["Room 301", 78.8],
          ["Room 303", 78.5],
          ["Room 300", 78.4]
        ],
        fault: null
      },
      cooling: {
        hvac: "Central",
        windowsPrimary: false,
        council: false,
        plain: "TerraBase lists central HVAC, and Quincy Elementary is not on the 2025 City Council list of 10 schools. Five rooms were still at or above 78°F this morning."
      },
      buildbps: { vent: "Moderate", ventEd: "Fair", aq: "Fair" },
      water: {
        found: false,
        dns: false,
        plain: "No Josiah Quincy drinking-water PDF is in the public SY2025–26 folder of 110 school tables. That is a gap in this folder, not a test result."
      },
      building_systems: "Sample systems rate the boiler Good and the heating pipes Poor, with a note that steam traps are failing and heat is uneven. Sample records are not a real work-order history. The uneven-heat note points the same direction as this morning’s real room temperatures.",
      why: "Five rooms were at or above 78°F this morning even though the building has central HVAC and carbon dioxide looked typical. Student asthma is 18.2%, the 93rd percentile. The public SY2025–26 water folder has no table for this school.",
      flags: ["Rooms hot today", "Asthma 93rd percentile", "Water file missing"]
    },
    {
      id: "BPS-037",
      name: "Thomas J. Kenny Elementary",
      fileName: "Kenny, Thomas J. Elementary",
      neighborhood: "Dorchester",
      address: "19 Oakton Avenue, Dorchester",
      yearBuilt: 1926,
      grades: "K-5",
      enrollment: 628,
      lowIncome: 0.874,
      condition: "Fair",
      deseBuilding: "00350167",
      deseNote: "The building file lists DESE code 00350167. In the school-nurse file, 00350167 is UP Academy Holland, and Kenny Elementary is 00350328. The asthma figure on this card is joined by school name, not by the building-file code.",
      asthma: { prev: 10.8, pctile: 58, cases: 32.3, enr: 298.3, code: "00350328" },
      adult: { prev: 11.3, ci: "10.1–12.6", tract: "Census Tract 1007" },
      air: {
        co2Med: 402, co2High: 1101, co2Room: "Room 207", co2Band: "Moderate",
        co2N: 25, co2Stale: 3, co2Over: 1,
        pmMed: 1.4, pmHigh: 4.5, pmRoom: "Room 205",
        tempMed: 68.7, tempHigh: 75.8, tempRoom: "Nurse's office", hot: 0,
        hotRooms: [],
        fault: null
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: true,
        plain: "On the City Council 2025 docket 0149 list. TerraBase HVAC field: Not Applicable, so windows are the primary ventilation."
      },
      buildbps: { vent: "Moderate", ventEd: "Poor", aq: "Poor" },
      water: {
        found: true,
        date: "November 13, 2025",
        leadHigh: "1.4 µg/L at the food-prep sink",
        copperHigh: "48 µg/L",
        dns: true,
        plain: "The highest lead result is 1.4 µg/L, under the 15 µg/L action level. Four bubblers were not sampled because they did not work: WF-1B, WF-2B, WF-5B, and WF-7B."
      },
      building_systems: null,
      why: "Kenny is on the City Council cooling list, windows are the main ventilation, and the 2015 air-quality rating is Poor. One classroom was at 1,101 ppm CO2 this morning. Four fountains did not work on the last water test. Student asthma, 10.8%, is near the state average. The building file’s DESE code does not match the nurse file.",
      flags: ["Cooling list", "Fountain out", "DESE code check"]
    },
    {
      id: "BPS-087",
      name: "Phineas Bates Elementary",
      fileName: "Bates, Phineas Elementary",
      neighborhood: "Roslindale",
      address: "426 Beech Street, Roslindale",
      yearBuilt: 1929,
      grades: "K-5",
      enrollment: 292,
      lowIncome: 0.411,
      condition: "Fair",
      deseBuilding: "00350278",
      asthma: { prev: 15.8, pctile: 87, cases: 39.7, enr: 251.7, code: "00350278" },
      adult: { prev: 11.1, ci: "9.9–12.3", tract: "Census Tract 1105.02" },
      air: {
        co2Med: 407, co2High: 587, co2Room: "Room 102", co2Band: "Typical",
        co2N: 21, co2Stale: 3, co2Over: 0,
        pmMed: 2.3, pmHigh: 5.2, pmRoom: "Room 206",
        tempMed: 65.5, tempHigh: 69.4, tempRoom: "Room 103", hot: 0,
        hotRooms: [],
        fault: null
      },
      cooling: {
        hvac: "Supplementary / Limited",
        windowsPrimary: true,
        council: true,
        plain: "On the City Council 2025 docket 0149 list. TerraBase HVAC field: Supplementary / Limited."
      },
      buildbps: { vent: "Moderate", ventEd: "Poor", aq: "Poor" },
      water: {
        found: true,
        date: "February 12, 2026",
        leadHigh: "2.1 µg/L at the food-prep sink",
        copperHigh: "127 µg/L",
        dns: true,
        plain: "Highest lead result is 2.1 µg/L, under the 15 µg/L action level. Fountains WF-5F and WF-5B were not sampled: “Didn’t work.”"
      },
      building_systems: null,
      why: "Bates is on the City Council cooling list, with a Poor 2015 air-quality rating. Student asthma is 15.8%, the 87th percentile. Two fountains did not work on the February 2026 test. Classrooms were cool at 10 AM today, which does not answer summer cooling.",
      flags: ["Cooling list", "Fountain out", "Asthma 87th percentile"]
    },
    {
      id: "BPS-031",
      name: "Samuel Adams Elementary",
      fileName: "Adams, Samuel Elementary",
      neighborhood: "East Boston",
      address: "165 Webster Street, East Boston",
      yearBuilt: 1910,
      grades: "K-5",
      enrollment: 222,
      lowIncome: 0.685,
      condition: "Poor",
      deseBuilding: "00350302",
      asthma: { prev: 11.5, pctile: 63, cases: 26.7, enr: 231, code: "00350302" },
      adult: { prev: 10.5, ci: "9.4–11.7", tract: "Census Tract 512" },
      air: {
        co2Med: 433, co2High: 524, co2Room: "Room 4", co2Band: "Typical",
        co2N: 24, co2Stale: 1, co2Over: 0,
        pmMed: 1.2, pmHigh: 2.4, pmRoom: "Room 16",
        tempMed: 67.0, tempHigh: 75.2, tempRoom: "Room 5", hot: 0,
        hotRooms: [],
        fault: "The single highest CO2 sensor this morning was the roof unit at 554 ppm, not a classroom. The family number uses Room 4 at 524 ppm."
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: false,
        plain: "TerraBase HVAC field: Not Applicable. Windows are the primary ventilation. Adams is not on the 2025 City Council list of 10 schools."
      },
      buildbps: { vent: "Replace", ventEd: "Deficient", aq: "Deficient" },
      water: {
        found: false,
        dns: false,
        plain: "No Samuel Adams drinking-water PDF is in the public SY2025–26 folder of 110 school tables."
      },
      building_systems: null,
      why: "The 2015 overall condition is Poor, air quality and educational ventilation are Deficient, and ventilation distribution is Replace. Windows are the main ventilation. This morning’s classrooms were in the typical CO2 and temperature bands. Student asthma is 11.5%, near the state average. The public water folder has no table for this school.",
      flags: ["2015 condition Poor", "Air rated Deficient", "Water file missing"]
    },
    {
      id: "BPS-052",
      name: "James Otis Elementary",
      fileName: "Otis, James Elementary",
      neighborhood: "East Boston",
      address: "218 Marion Street, East Boston",
      yearBuilt: 1905,
      grades: "K-5",
      enrollment: 414,
      lowIncome: 0.611,
      condition: "Fair",
      deseBuilding: "00350156",
      asthma: { prev: 12.5, pctile: 71, cases: 45.3, enr: 363.7, code: "00350156" },
      adult: { prev: 10.8, ci: "9.6–12.1", tract: "Census Tract 507" },
      air: {
        co2Med: 521, co2High: 799, co2Room: "Room 99", co2Band: "Typical",
        co2N: 22, co2Stale: 5, co2Over: 0,
        pmMed: 0.0, pmHigh: 0.5, pmRoom: "Room 201",
        tempMed: 67.4, tempHigh: 74.0, tempRoom: "Room 207", hot: 0,
        hotRooms: [],
        fault: "A roof PM2.5 sensor read 4.5 µg/m³. The highest classroom PM2.5 reading is 0.5. The family number uses the classroom reading. Five of 27 CO2 sensors were offline or in maintenance and are left out of the median."
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: true,
        plain: "On the City Council 2025 docket 0149 list. TerraBase HVAC field: Not Applicable. Windows are the primary ventilation. The building opened in 1905."
      },
      buildbps: { vent: "Replace", ventEd: "Poor", aq: "Poor" },
      water: {
        found: true,
        date: "December 18, 2025",
        leadHigh: "under 1.0 µg/L at every listed fixture",
        copperHigh: "63 µg/L",
        dns: false,
        plain: "Every listed fixture was sampled. Lead results are under the lab’s 1.0 µg/L detection limit and under the 15 µg/L action level."
      },
      building_systems: null,
      why: "Otis is on the City Council cooling list. Ventilation was rated Replace in 2015 and air quality Poor, in a 1905 building where windows are the main ventilation. This morning’s fresh classroom readings were in the typical band. Five CO2 sensors were offline. Student asthma is 12.5%.",
      flags: ["Cooling list", "Sensors offline", "Ventilation Replace"]
    },
    {
      id: "BPS-058",
      name: "Community Academy",
      fileName: "Community Academy",
      neighborhood: "Jamaica Plain",
      address: "25 Glen Road, Jamaica Plain",
      yearBuilt: 1892,
      grades: "9–12",
      enrollment: 39,
      lowIncome: 0.897,
      condition: "Poor",
      deseBuilding: "00350518",
      asthma: null,
      asthmaNote: "No row titled Community Academy appears in the K–8 school-nurse file (121 Boston schools). This card does not invent a student asthma rate.",
      adult: { prev: 10.9, ci: "9.7–12.1", tract: "Census Tract 1202.01" },
      air: {
        co2Med: 444, co2High: 598, co2Room: "Room 210", co2Band: "Typical",
        co2N: 8, co2Stale: 3, co2Over: 0,
        pmMed: 2.4, pmHigh: 2.9, pmRoom: "Nurse's office",
        tempMed: 69.2, tempHigh: 72.9, tempRoom: "Nurse's office", hot: 0,
        hotRooms: [],
        fault: null
      },
      cooling: {
        hvac: "Not Applicable",
        windowsPrimary: true,
        council: true,
        plain: "On the City Council 2025 docket 0149 list. TerraBase HVAC field: Not Applicable. Windows are the primary ventilation."
      },
      buildbps: { vent: "Replace", ventEd: "Deficient", aq: "Deficient" },
      water: {
        found: true,
        date: "January 29, 2026",
        leadHigh: "1.5 µg/L at the food-prep sink",
        copperHigh: "261 µg/L",
        dns: true,
        plain: "Highest lead result is 1.5 µg/L, under the 15 µg/L action level. Fountain WF-1B was not sampled: “No flow, covered in paint.”"
      },
      building_systems: null,
      why: "An 1892 building rated Poor overall, with Deficient 2015 air quality and ventilation rated Replace. It is on the City Council cooling list. One fountain was covered in paint and had no flow. The K–8 asthma file has no row for this school. Only eight CO2 sensors were fresh this morning, all in the typical band.",
      flags: ["Cooling list", "Fountain out", "2015 condition Poor", "Asthma file gap"]
    },
    {
      id: "BPS-079",
      name: "William Blackstone Elementary",
      fileName: "Blackstone, William Elementary",
      neighborhood: "South End",
      address: "380 Shawmut Avenue, Boston",
      yearBuilt: 1975,
      grades: "K-5",
      enrollment: 572,
      lowIncome: 0.881,
      condition: "Good",
      deseBuilding: "00350390",
      asthma: { prev: 17.1, pctile: 91, cases: 84.3, enr: 492.3, code: "00350390" },
      adult: { prev: 11.7, ci: "10.5–12.9", tract: "Census Tract 712.01" },
      air: {
        co2Med: 399, co2High: 518, co2Room: "Room A46", co2Band: "Typical",
        co2N: 47, co2Stale: 8, co2Over: 0,
        pmMed: 1.6, pmHigh: 4.6, pmRoom: "Room A43",
        tempMed: 66.8, tempHigh: 76.2, tempRoom: "Room A23", hot: 0,
        hotRooms: [],
        fault: null
      },
      cooling: {
        hvac: "Central",
        windowsPrimary: false,
        council: false,
        plain: "TerraBase lists central HVAC. Blackstone is not on the 2025 City Council list of 10 schools."
      },
      buildbps: { vent: "Adequate", ventEd: "Good", aq: "Good" },
      water: {
        found: true,
        date: "July 30, 2025",
        leadHigh: "2.9 µg/L at fountain WF-13F",
        copperHigh: "391 µg/L",
        dns: true,
        plain: "Highest lead result is 2.9 µg/L, under the 15 µg/L action level. The sheet’s detection limit is 1.0 µg/L. Fountains WF-12F and WF-12B were not sampled: “Didn’t work.”"
      },
      building_systems: null,
      why: "Today’s classroom air and temperature are in the typical band, and the 2015 air-quality rating is Good. Student asthma is still 17.1%, the 91st percentile, with a low-income share of 88%. A calm sensor morning is not a low asthma burden. Two fountains did not work on the last water test, and eight sensors were offline.",
      flags: ["Asthma 91st percentile", "Fountain out"]
    }
  ],
  massachusetts: [
    { id: "irving", name: "Washington Irving Middle", district: "Boston", code: "00350445", prev: 54.4, pctile: 100, enr: 321, bps: true, card: false },
    { id: "impact", name: "Impact Prep at Chestnut", district: "Springfield", code: "02810366", prev: 43.6, pctile: 100, enr: 212.3, bps: false },
    { id: "holyoke", name: "Holyoke STEM Academy", district: "Holyoke", code: "01370320", prev: 28.7, pctile: 99, enr: 297, bps: false },
    { id: "eagle", name: "Eagle Education Academy", district: "Pittsfield", code: "02360525", prev: 28.0, pctile: 99, enr: 12, bps: false, small: true },
    { id: "quincy-upper", name: "Quincy Upper School", district: "Boston", code: "00350565", prev: 27.3, pctile: 99, enr: 283.7, bps: true, card: false },
    { id: "keith", name: "Keith Middle School", district: "New Bedford", code: "02010405", prev: 24.8, pctile: 99, enr: 878, bps: false },
    { id: "doran", name: "John J Doran", district: "Fall River", code: "00950045", prev: 22.4, pctile: 97, enr: 484.7, bps: false },
    { id: "lincoln", name: "Lincoln Street School", district: "Worcester", code: "03480160", prev: 18.6, pctile: 93, enr: 242.3, bps: false },
    { id: "hernandez-ma", name: "Hernandez K-8", district: "Boston", code: "00350691", prev: 17.3, pctile: 92, enr: 363.7, bps: true, card: "BPS-107" },
    { id: "bigelow", name: "Bigelow Middle", district: "Newton", code: "02070305", prev: 11.7, pctile: 65, enr: 456.7, bps: false },
    { id: "sprague", name: "Sprague Elementary", district: "Wellesley", code: "03170048", prev: 9.9, pctile: 49, enr: 321, bps: false },
    { id: "barnstable", name: "Barnstable High", district: "Barnstable", code: "00200505", prev: 9.6, pctile: 46, enr: 372, bps: false }
  ],
  /* Counts under 5 are stored only as "hidden", never as the true number. */
  reports: [
    { id: "BPS-107", hot: 8, stuffy: 0, fountain: 0 },
    { id: "BPS-124", hot: 0, stuffy: 7, fountain: 0 },
    { id: "BPS-055", hot: 0, stuffy: 0, fountain: 6 },
    { id: "BPS-123", hot: 6, stuffy: 0, fountain: 0 },
    { id: "BPS-037", hot: 0, stuffy: 0, fountain: 5 },
    { id: "BPS-087", hot: 0, stuffy: "hidden", fountain: 0 },
    { id: "BPS-052", hot: "hidden", stuffy: 0, fountain: 0 },
    { id: "BPS-031", hot: 0, stuffy: "hidden", fountain: 0 },
    { id: "BPS-058", hot: 0, stuffy: 0, fountain: "hidden" },
    { id: "BPS-079", hot: 0, stuffy: 0, fountain: 0 }
  ],
  layers: [
    ["Classroom CO2, PM2.5, temperature", "Real. TerraBase, 121 sites, latest readings Dec 5, 2026.", "District data needed.", "Coming later"],
    ["Cooling", "Real. TerraBase HVAC field, plus City Council 2025 docket 0149 (10 named schools).", "District data needed.", "Coming later"],
    ["Ventilation and air ratings", "Real. BuildBPS 2015–16. Ten years old.", "No statewide file of this kind.", "Coming later"],
    ["Pediatric asthma", "Real. MA DPH school-nurse file, 121 Boston rows.", "Real. Same file, about 1,565 Massachusetts schools.", "Coming later"],
    ["Drinking-water lead by fixture", "Real. BPS SY2025–26 PDFs, 110 schools. Eight are read on these cards.", "District fixture results needed. MassDEP’s sampling program is statewide and mostly outside BPS.", "Coming later"],
    ["Neighborhood adult asthma", "Real context. CDC PLACES 2025 by census tract. Not the student rate.", "Same national file. Not drawn on the state screen in this draft.", "Coming later"],
    ["Work orders and current system ratings", "Sample stand-in, labeled on every use.", "District data needed.", "Coming later"],
    ["Outdoor heat forecast", "Not drawn in this draft. NWS can supply it.", "Not drawn. NWS api.weather.gov needs no key.", "Coming later"]
  ]
};
