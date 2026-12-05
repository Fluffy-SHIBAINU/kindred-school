#!/usr/bin/env python3
"""Build schools.json for the map draft from the public files already on disk."""
import csv, json, re, statistics, zipfile
from collections import defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent
GROK = Path("/tmp/grokathon-src/data/schools")
REAL = Path("/tmp/hs-data/real_data")
ASTHMA_XLSX = Path("/agent/uploads/ma_cia_indicators_dec2025_51d6.xlsx")
WATER_ZIP = Path("/agent/uploads/bps_water_sy25-26_fdc8.zip")
OUT = ROOT / "schools.json"

# Hand-read from the SY2025-26 PDFs for this draft. Lead is µg/L.
PARSED_WATER = {
    "BPS-107": {"state": "ok", "date": "January 29, 2026", "sampleDate": "2026-01-29", "leadPpb": 1.2, "text": "Highest lead 1.2 µg/L at fountain WF-6F. Highest copper 546 µg/L. Every listed fixture was sampled. Both are under the action levels (15 and 1,300)."},
    "BPS-037": {"state": "issue", "date": "November 13, 2025", "sampleDate": "2025-11-13", "leadPpb": 1.4, "text": "Highest lead 1.4 µg/L, under 15. Four bubblers were not sampled because they did not work: WF-1B, WF-2B, WF-5B, WF-7B."},
    "BPS-052": {"state": "ok", "date": "December 18, 2025", "sampleDate": "2025-12-18", "leadPpb": 1.0, "text": "Every listed fixture was sampled. Lead results are under the lab’s 1.0 µg/L detection limit."},
    "BPS-087": {"state": "issue", "date": "February 12, 2026", "sampleDate": "2026-02-12", "leadPpb": 2.1, "text": "Highest lead 2.1 µg/L at the food-prep sink, under 15. Fountains WF-5F and WF-5B were not sampled: they did not work."},
    "BPS-124": {"state": "ok", "date": "August 12, 2025", "sampleDate": "2025-08-12", "leadPpb": 0.7, "text": "Highest lead 0.7 µg/L. Highest copper 725 µg/L, under 1,300. A few kitchen fixtures were not sampled (no ice, or the water was hot)."},
    "BPS-079": {"state": "issue", "date": "July 30, 2025", "sampleDate": "2025-07-30", "leadPpb": 2.9, "text": "Highest lead 2.9 µg/L at WF-13F, under 15. Fountains WF-12F and WF-12B were not sampled: they did not work."},
    "BPS-055": {"state": "issue", "date": "January 13, 2026", "sampleDate": "2026-01-13", "leadPpb": 0.5, "text": "Sampled fountains are under 0.5 µg/L lead. Three fixtures were not sampled: WF-1B no flow, WF-6B no flow, WF-8B no power and no flow."},
    "BPS-058": {"state": "issue", "date": "January 29, 2026", "sampleDate": "2026-01-29", "leadPpb": 1.5, "text": "Highest lead 1.5 µg/L, under 15. Fountain WF-1B was not sampled: no flow, covered in paint."},
}


def norm(s):
    s = (s or "").lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    for w in ["elementary", "school", "academy", "the", "k 8", "k8", "pilot"]:
        s = re.sub(rf"\b{w}\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def on_council(name, bid):
    n = (name or "").lower()
    if bid == "BPS-058":
        return True
    if "science" in n and "community" in n:
        return False
    if "lee academy" in n or "lee, " not in n and "lee academy" in n:
        return True
    if any(k in n for k in ("bates", "otis", "mather", "kenny", "mozart")):
        return True
    if "taylor, charles" in n or "charles h" in n and "taylor" in n:
        return True
    if "melvin" in n or "mel king" in n:
        return True
    return False


def load_asthma():
    wb = openpyxl.load_workbook(ASTHMA_XLSX, read_only=True, data_only=True)
    ws = wb["Pediatric Asthma by School"]
    rows = ws.iter_rows(values_only=True)
    next(rows)
    next(rows)
    out = []
    for row in rows:
        if not row or row[0] is None:
            continue
        try:
            code = str(int(row[0])).zfill(8)
        except (TypeError, ValueError):
            code = str(row[0]).zfill(8)
        try:
            prev = float(row[9]) if row[9] not in (None, "") else None
        except (TypeError, ValueError):
            prev = None
        try:
            pctile = float(row[11]) if row[11] not in (None, "") else None
        except (TypeError, ValueError):
            pctile = None
        out.append({
            "code": code,
            "name": row[1],
            "district": row[5],
            "prev": prev,
            "pctile": int(pctile) if pctile is not None else None,
            "cases": row[7],
            "enr": row[8],
        })
    return out


def load_directory():
    path = GROK / "statewide" / "PUBLIC_schools_directory_statewide.csv"
    out = {}
    with path.open(encoding="latin-1") as f:
        for r in csv.DictReader(f):
            out[r["SCHID"].zfill(8)] = r
    return out


def load_buildbps():
    out = {}
    with (GROK / "PUBLIC_schools_buildbps_2015-16.csv").open(encoding="latin-1") as f:
        for r in csv.DictReader(f):
            out[r["SMMA_Identifier"].strip()] = {
                "vent": (r.get("SMMA_FA_Ventilation_Distribution_Systems") or "").strip(),
                "aq": (r.get("SMMA_EA_Building_Air_Quality") or "").strip(),
            }
    return out


def load_sensors():
    detail = json.loads((REAL / "terrabase_district_detail_latest.json").read_text())
    joins = list(csv.DictReader((REAL / "join_terrabase_sites_to_buildings.csv").open()))
    by_sid = {}
    for j in joins:
        by_sid[str(j["sid"])] = j
    # site name -> join
    by_name = {j["iaq_name"]: j for j in joins}
    grouped = defaultdict(lambda: defaultdict(list))
    meta = {}
    for d in detail:
        j = by_sid.get(str(d.get("sid"))) or by_name.get(d.get("site"))
        if not j or not j.get("BUILDING_ID"):
            continue
        bid = j["BUILDING_ID"]
        meta[bid] = j
        st = d.get("status") or ""
        ts = d.get("ts") or ""
        stale = st in ("Connection Lost", "Maintenance Mode") or ts < "2026-12-04"
        room = str(d.get("rm") or "")
        low = room.lower()
        roof = any(word in low for word in ("roof", "bus", "outdoor", "outside", "exterior", "parking", "playground", "sidewalk"))
        grouped[bid][d["param"]].append({
            "val": d.get("val"), "room": room, "stale": stale, "roof": roof, "ts": ts, "sn": d.get("sn"),
        })
    return grouped, meta


def fresh_stats(rows, indoor=True):
    use = [r for r in rows if not r["stale"] and isinstance(r["val"], (int, float))]
    stale_n = sum(1 for r in rows if r["stale"])
    pool = [r for r in use if not r["roof"]] if indoor else use
    if not pool:
        return {"n": 0, "stale": stale_n, "all": len(rows)}
    vals = [r["val"] for r in pool]
    hi = max(pool, key=lambda r: r["val"])
    return {
        "n": len(pool), "stale": stale_n, "all": len(rows),
        "med": round(statistics.median(vals), 1),
        "high": round(hi["val"], 1),
        "room": hi["room"],
        "sn": hi["sn"],
    }


def pdf_tokens():
    z = zipfile.ZipFile(WATER_ZIP)
    tokens = []
    for name in z.namelist():
        base = name.split("/")[-1]
        # text before the year
        head = re.split(r"20\d\d", base)[0]
        head = re.sub(r"[_\-]+", " ", head)
        head = norm(head)
        if head:
            tokens.append(head)
    return tokens


def pdf_blob():
    z = zipfile.ZipFile(WATER_ZIP)
    return "\n".join(n.lower() for n in z.namelist())


SKIP_WORDS = {
    "school", "elementary", "academy", "boston", "public", "upper", "lower",
    "high", "middle", "street", "community", "early", "education", "center",
    "pilot", "zone", "learning", "greater", "international", "technical",
}


def has_pdf(name, blob):
    n = (name or "").lower()
    aliases = (
        ("east boston early", ("eb eec", "east boston eec")),
        ("east boston high", ("east boston high",)),
        ("science & health", ("cash",)),
        ("science and health", ("cash",)),
        ("boston arts academy", ("baa ", "baa-")),
        ("green academy", ("bga",)),
        ("teachers union", ("btu",)),
        ("newcomers", ("binca",)),
        ("ellison", ("epeec",)),
        ("parks early", ("epeec",)),
        ("another course", ("acc",)),
        ("day & evening", ("bdea",)),
        ("day and evening", ("bdea",)),
        ("adult tech", ("bata",)),
        ("latin school", ("boston latin school",)),
        ("latin academy", ("boston latin academy", " bla")),
    )
    for needle, keys in aliases:
        if needle in n and any(k in blob for k in keys):
            return True
    if "martin luther" in n and "king" in n:
        return "martin luther" in blob or "mlk" in blob
    surname = re.sub(r"[^a-z]", "", n.split(",")[0]) if "," in n else ""
    if len(surname) >= 4 and re.search(rf"\b{surname}\b", blob):
        return True
    for word in re.findall(r"[a-z]{5,}", n):
        if word in SKIP_WORDS:
            continue
        if re.search(rf"\b{word}\b", blob):
            return True
    return False


def emergency_hvac():
    counts = defaultdict(int)
    with (GROK / "SIMULATED_work_orders.csv").open() as f:
        for r in csv.DictReader(f):
            if r["DATE_OPENED"] >= "2024-01-01" and r["TRADE"] == "HVAC" and r["PRIORITY"] == "Emergency":
                counts[r["BUILDING_ID"]] += 1
    systems = defaultdict(dict)
    with (GROK / "SIMULATED_building_systems.csv").open() as f:
        for r in csv.DictReader(f):
            if r["SYSTEM"] in ("Boiler / heating plant", "Heating distribution (piping, radiators)", "Cooling", "Ventilation / air handling"):
                systems[r["BUILDING_ID"]][r["SYSTEM"]] = r["CONDITION_LABEL"]
    return counts, systems


def score_of(rec):
    pts = []
    a = rec.get("asthma")
    if a and a.get("pctile") is not None:
        pts.append(round(a["pctile"] * 0.35))
    air = rec.get("air") or {}
    heat = rec.get("heat") or {}
    pts.append(min(heat.get("hot") or 0, 8) * 4)
    pts.append(min(air.get("co2Over") or 0, 2) * 6)
    aq = (rec.get("buildbps") or {}).get("aq")
    pts.append({"Deficient": 12, "Poor": 8, "Fair": 3}.get(aq, 0))
    vent = (rec.get("buildbps") or {}).get("vent")
    pts.append({"Replace": 8, "Not Present": 8, "Deficient": 8, "Moderate": 3}.get(vent, 0))
    if heat.get("council"):
        pts.append(10)
    elif heat.get("limited"):
        pts.append(6)
    if (rec.get("water") or {}).get("state") == "issue":
        pts.append(6)
    li = rec.get("lowIncome")
    if isinstance(li, float):
        if li >= 0.8:
            pts.append(6)
        elif li >= 0.6:
            pts.append(3)
    if rec.get("condition") == "Poor":
        pts.append(6)
    return int(sum(pts))


def main():
    asthma = load_asthma()
    by_code = {a["code"]: a for a in asthma if a["code"]}
    directory = load_directory()
    buildbps = load_buildbps()
    grouped, join_meta = load_sensors()
    blob = pdf_blob()
    wo, systems = emergency_hvac()

    # name index for asthma when the building-file code is wrong
    by_norm = {}
    for a in asthma:
        by_norm.setdefault(norm(a["name"]), a)

    boston = []
    for b in csv.DictReader((GROK / "DERIVED_school_buildings.csv").open()):
        bid = b["BUILDING_ID"]
        name = b["SCHOOL_NAME_BUILDBPS"]
        try:
            lat = float(b["LAT"]); lon = float(b["LON"])
        except (TypeError, ValueError):
            continue
        dese = (b.get("DESE_SCHOOL_CODE") or "").strip()
        if dese.endswith(".0"):
            dese = dese[:-2]
        dese = dese.zfill(8) if dese else ""
        a = by_code.get(dese)
        dese_note = None

        def fit(row):
            if not row or not row.get("name"):
                return 0
            stop = {"school", "elementary", "academy", "the", "high", "middle", "public", "boston", "of", "and", "for", "at", "jr"}
            def toks(s):
                return {w for w in re.findall(r"[a-z0-9]+", s.lower()) if w not in stop and len(w) > 2}
            bt, at = toks(name), toks(row["name"])
            if not bt or not at:
                return 0
            return len(bt & at) / len(bt)

        def surname_hits():
            if "," not in name:
                return []
            sur = re.sub(r"[^a-z]", "", name.split(",")[0].lower())
            if len(sur) < 4:
                return []
            return [row for row in asthma if row.get("district") == "Boston" and re.search(rf"\b{sur}\b", (row.get("name") or "").lower())]

        # Keep the code join when the names still agree. Otherwise use one clear surname match.
        if a is None or fit(a) < 0.34:
            hits = surname_hits()
            hits.sort(key=fit, reverse=True)
            pick = None
            if len(hits) == 1 and fit(hits[0]) >= 0.34:
                pick = hits[0]
            elif len(hits) >= 2 and fit(hits[0]) >= 0.5 and fit(hits[0]) - fit(hits[1]) >= 0.2:
                pick = hits[0]
            if pick and (a is None or pick["code"] != a["code"]):
                dese_note = f"Building file code {dese or 'blank'} points at a different school. Used the nurse-file row {pick['name']} ({pick['code']})."
                a = pick

        smma = bid.replace("BPS-", "")
        bb = buildbps.get(smma) or None
        j = join_meta.get(bid)
        air = None
        heat = {"hot": 0, "hasSensors": False, "hvac": None, "windows": None, "council": on_council(name, bid), "limited": False}
        data_notes = []
        if j:
            heat["hvac"] = j.get("hvac") or None
            heat["windows"] = j.get("windows_primary_vent") or None
            heat["limited"] = heat["hvac"] in ("Not Applicable", "Supplementary / Limited")
            params = grouped.get(bid, {})
            co2 = fresh_stats([r for r in params.get("co2", []) if not (isinstance(r.get("val"), (int, float)) and r["val"] >= 5000)])
            pm = fresh_stats(params.get("pm_2_5", []))
            temp = fresh_stats(params.get("temp", []), indoor=True)
            # faults: any fresh co2 above 5000, including roof
            raw = [r for r in params.get("co2", []) if not r["stale"] and isinstance(r["val"], (int, float)) and r["val"] >= 5000]
            fault = None
            if raw:
                worst = max(raw, key=lambda r: r["val"])
                fault = {"val": round(worst["val"], 1), "room": worst["room"], "sn": worst["sn"]}
                data_notes.append(f"CO2 sensor reported {fault['val']} ppm in {fault['room'] or 'a room'}. That reading is held out of the family number.")
            over = 0
            if co2.get("n"):
                over = sum(1 for r in params.get("co2", []) if not r["stale"] and not r["roof"] and isinstance(r["val"], (int, float)) and 1000 <= r["val"] < 5000)
            hot_rows = [r for r in params.get("temp", []) if not r["stale"] and not r["roof"] and isinstance(r["val"], (int, float)) and r["val"] >= 78]
            hot_rows.sort(key=lambda r: -r["val"])
            heat["hasSensors"] = True
            heat["hot"] = len(hot_rows)
            heat["tempMed"] = temp.get("med")
            heat["tempHigh"] = temp.get("high")
            heat["tempRoom"] = temp.get("room")
            heat["hotRooms"] = [[r["room"], round(r["val"], 1)] for r in hot_rows[:6]]
            if co2.get("n") == 0 and co2.get("all"):
                data_notes.append("No fresh CO2 reading. Sensors are offline or in maintenance.")
            air = {
                "co2Med": co2.get("med"), "co2High": co2.get("high"), "co2Room": co2.get("room"),
                "co2N": co2.get("n"), "co2Stale": co2.get("stale"), "co2Over": over,
                "pmMed": pm.get("med"), "pmHigh": pm.get("high"), "pmRoom": pm.get("room"),
                "fault": fault,
            }
        else:
            heat["limited"] = False
        if wo[bid] >= 40 and systems.get(bid, {}).get("Boiler / heating plant") == "Good":
            data_notes.append(f"Sample boiler file is rated Good, and the sample file has {wo[bid]} Emergency HVAC tickets since 2024. Both sides are sample files. They conflict.")
        if dese_note:
            data_notes.append(dese_note)

        pdf = has_pdf(name, blob)
        if bid in PARSED_WATER:
            water = dict(PARSED_WATER[bid])
        elif pdf:
            water = {"state": "unopened", "date": None, "text": "A SY2025–26 drinking-water table is in the public BPS folder. It is not transcribed on this draft, so it is not treated as a missing test."}
        else:
            water = {"state": "gap", "date": None, "text": "No SY2025–26 drinking-water table for this building is in the public folder of 110 school PDFs."}

        issues = []
        if air:
            if (air.get("co2Over") or 0) > 0 or (isinstance(air.get("pmHigh"), (int, float)) and air["pmHigh"] >= 17.5):
                issues.append("air")
        if heat["hot"] or heat["council"] or heat["limited"]:
            issues.append("heat")
        asthma_obj = None
        if a and a.get("prev") is not None:
            asthma_obj = {"prev": a["prev"], "pctile": a["pctile"], "cases": a["cases"], "enr": a["enr"], "code": a["code"]}
            if a.get("pctile") is not None and a["pctile"] >= 75:
                issues.append("asthma")
        if water["state"] in ("issue", "gap"):
            issues.append("water")
        if data_notes:
            issues.append("data")

        try:
            li = float(b["LOW_INCOME_PCT_SY2026"]) if b.get("LOW_INCOME_PCT_SY2026") else None
        except ValueError:
            li = None
        try:
            year = int(float(b["YEAR_BUILT"])) if b.get("YEAR_BUILT") else None
        except ValueError:
            year = None
        try:
            enr = int(float(b["ENROLLMENT_SY2026"])) if b.get("ENROLLMENT_SY2026") else None
        except ValueError:
            enr = None
        rec = {
            "id": bid,
            "name": name,
            "lat": lat, "lon": lon,
            "region": "boston",
            "district": "Boston",
            "address": b.get("ADDRESS"),
            "neighborhood": b.get("NEIGHBORHOOD"),
            "yearBuilt": year,
            "grades": b.get("GRADES_2015"),
            "enrollment": enr,
            "lowIncome": li,
            "condition": b.get("OVERALL_BUILDING_CONDITION_2015"),
            "air": air,
            "heat": heat,
            "asthma": asthma_obj,
            "water": water,
            "buildbps": bb,
            "dataNotes": data_notes,
            "issues": issues,
            "building_systems": {k: systems.get(bid, {}).get(k) for k in ("Boiler / heating plant", "Cooling", "Ventilation / air handling") if systems.get(bid, {}).get(k)},
        }
        rec["score"] = score_of(rec)
        boston.append(rec)

    linked_codes = set()
    for rec in boston:
        if rec.get("asthma"):
            linked_codes.add(rec["asthma"]["code"])

    ma = []
    missed = 0
    for a in asthma:
        if a["code"] in linked_codes:
            # represented by the Boston building marker on the state map too
            continue
        d = directory.get(a["code"])
        if not d:
            missed += 1
            continue
        try:
            lat = float(d["LAT"]); lon = float(d["LON"])
        except (TypeError, ValueError):
            missed += 1
            continue
        issues = ["asthma"] if a.get("pctile") is not None and a["pctile"] >= 75 else []
        ma.append({
            "id": "MA-" + a["code"],
            "name": a["name"],
            "lat": lat, "lon": lon,
            "region": "ma",
            "district": a["district"],
            "code": a["code"],
            "grades": d.get("GRADES"),
            "asthma": {"prev": a["prev"], "pctile": a["pctile"], "cases": a["cases"], "enr": a["enr"], "code": a["code"]},
            "issues": issues,
            "score": a["pctile"] or 0,
        })

    # Boston buildings also appear on the Massachusetts map
    payload = {
        "generated": "2026-12-05",
        "maAverage": 10.5,
        "thresholds": {
            "air": "Classroom CO2 at or above 1,000 ppm, or PM2.5 at or above 17.5 µg/m³. A reading above 5,000 ppm is a sensor fault, not this icon.",
            "heat": "Any room at or above 78°F this morning, or cooling is missing: TerraBase HVAC is Not Applicable or Supplementary / Limited, or the school is on City Council 2025 docket 0149.",
            "asthma": "School-nurse prevalence at or above the 75th percentile in Massachusetts. The state average in the file is 10.5%.",
            "water": "A fixture could not be sampled, lead is at or above 15 µg/L, or the public SY2025–26 folder has no table for the building.",
            "data": "A CO2 reading above 5,000 ppm, no fresh sensor, a school-code disagreement, or a sample boiler file rated Good beside 40 or more sample Emergency HVAC tickets since 2024.",
        },
        "boston": boston,
        "massachusetts": ma,
    }
    OUT.write_text(json.dumps(payload, separators=(",", ":")))
    from collections import Counter
    c = Counter()
    for s in boston:
        if not s["issues"]:
            c["green"] += 1
        for i in s["issues"]:
            c[i] += 1
    print("boston", len(boston), "green", c["green"], dict(c))
    print("ma extra", len(ma), "missed geocode", missed, "asthma rows", len(asthma))
    print("json MB", round(OUT.stat().st_size / 1e6, 2))
    # council hits
    print("council", [s["name"] for s in boston if s["heat"]["council"]])


if __name__ == "__main__":
    main()
