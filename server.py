#!/usr/bin/env python3
"""Healthy Schools for Every Child. One process serves the map and the bots."""
import json
import os
import sqlite3
import statistics
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DATA = ROOT / "data"
DB_PATH = DATA / "healthy.sqlite"
SCHOOLS_PATH = WEB / "schools.json"
THRESH_PATH = WEB / "thresholds.json"
JOIN_PATH = DATA / "terrabase_join.json"
LIVE_PATH = DATA / "schools_live.json"

TB = "https://bostonschoolsiaq.terrabase.com/api/v1/District/Latest/Param"
UA = "HealthySchools/1.0 (hackathon; public data)"

app = FastAPI(title="Healthy Schools for Every Child")
DATA.mkdir(exist_ok=True)


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS audit (
              id INTEGER PRIMARY KEY,
              ts TEXT, actor TEXT, action TEXT, detail TEXT
            );
            CREATE TABLE IF NOT EXISTS drafts (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_id TEXT, kind TEXT, body TEXT,
              status TEXT, email TEXT
            );
            CREATE TABLE IF NOT EXISTS feedback (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_id TEXT, target TEXT, verdict TEXT, comment TEXT
            );
            CREATE TABLE IF NOT EXISTS proposals (
              id INTEGER PRIMARY KEY,
              ts TEXT, summary TEXT, path TEXT, before TEXT, after TEXT,
              status TEXT, reason TEXT
            );
            CREATE TABLE IF NOT EXISTS subscriptions (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_id TEXT, email TEXT, asthma INTEGER
            );
            """
        )


def audit(actor, action, detail):
    with db() as conn:
        conn.execute(
            "INSERT INTO audit (ts, actor, action, detail) VALUES (?,?,?,?)",
            (now(), actor, action, detail),
        )


def load_json(path, fallback):
    if path.exists():
        return json.loads(path.read_text())
    return fallback


CATALOG = {"boston": [], "massachusetts": [], "source": "cache", "asOf": None}
THRESH = {}


def load_catalog():
    global CATALOG, THRESH
    base = load_json(SCHOOLS_PATH, {"boston": [], "massachusetts": []})
    if LIVE_PATH.exists():
        live = load_json(LIVE_PATH, {})
        if live.get("boston"):
            base["boston"] = live["boston"]
            CATALOG = {
                "boston": base["boston"],
                "massachusetts": base.get("massachusetts", []),
                "source": live.get("source", "cache"),
                "asOf": live.get("asOf"),
            }
        else:
            CATALOG = {**base, "source": "cache", "asOf": None}
    else:
        CATALOG = {**base, "source": "cache", "asOf": None}
    THRESH = load_json(THRESH_PATH, {})


def save_live():
    LIVE_PATH.write_text(json.dumps({
        "boston": CATALOG["boston"],
        "source": CATALOG.get("source"),
        "asOf": CATALOG.get("asOf"),
    }))


def school_by_id(sid):
    for s in CATALOG["boston"] + CATALOG["massachusetts"]:
        if s.get("id") == sid:
            return s
    raise HTTPException(404, "No school with that id")


def evidence(s):
    bits = []
    air = s.get("air") or {}
    heat = s.get("heat") or {}
    if air.get("co2Med") is not None:
        bits.append(
            f"Median classroom CO2 {air.get('co2Med')} ppm. Highest fresh classroom reading {air.get('co2High')} ppm in room {air.get('co2Room')}."
        )
    if air.get("fault"):
        f = air["fault"]
        bits.append(f"A CO2 sensor in room {f.get('room')} read {f.get('val')} ppm. That number is not used as the room reading.")
    rooms = heat.get("hotRooms") or []
    if rooms:
        shown = ", ".join(f"room {r[0]} at {r[1]}°F" for r in rooms[:4])
        bits.append(f"{heat.get('hot', len(rooms))} rooms were at or above 78°F: {shown}.")
    if heat.get("hvac"):
        bits.append(f"TerraBase HVAC field: {heat['hvac']}.")
    ast = s.get("asthma") or {}
    if ast.get("prev") is not None:
        bits.append(f"School-nurse asthma {ast['prev']}% ({ast.get('pctile')}th percentile). State average {THRESH.get('stateAsthmaAverage', 10.5)}%.")
    water = s.get("water") or {}
    if water.get("text"):
        bits.append(water["text"])
    if not bits:
        bits.append("Classroom sensors are not in this file for this school.")
    return " ".join(bits)


def tier_of(s):
    t = THRESH
    rooms = ((s.get("heat") or {}).get("hotRooms")) or []
    temps = [r[1] for r in rooms if isinstance(r, list) and len(r) > 1]
    hot = sum(1 for x in temps if x >= t["heat"]["watchF"])
    heat_severe = (
        sum(1 for x in temps if x >= t["heat"]["severeRoomF"]) >= t["heat"]["severeRoomCount"]
        or any(x >= t["heat"]["severeAnyF"] for x in temps)
    )
    heat_watch = (not heat_severe) and hot >= 1
    air = s.get("air") or {}
    co2 = air.get("co2High") or 0
    pm = air.get("pmHigh") or 0
    pm_fault = pm >= t["air"]["pm25Fault"]
    air_severe = (t["air"]["co2Severe"] <= co2 < t["air"]["co2Fault"]) or (
        pm >= t["air"]["pm25Severe"] and not pm_fault
    )
    air_watch = (not air_severe) and (
        t["air"]["co2Watch"] <= co2 < t["air"]["co2Severe"]
        or (t["air"]["pm25Watch"] <= pm < t["air"]["pm25Severe"])
    )
    ast = s.get("asthma") or {}
    pct = ast.get("pctile") or 0
    prev = ast.get("prev") or 0
    asthma_severe = pct >= t["asthma"]["severePercentile"] and (hot >= 1 or heat_severe or air_watch or air_severe)
    asthma_watch = (not asthma_severe) and bool(ast) and prev > t["stateAsthmaAverage"]
    water = s.get("water") or {}
    lead = water.get("leadPpb")
    water_severe = isinstance(lead, (int, float)) and lead >= t["water"]["leadActionPpb"]
    water_watch = (not water_severe) and water.get("state") in ("issue", "gap")
    if not water_severe and not water_watch and water.get("sampleDate"):
        try:
            ref = datetime.fromisoformat(t["referenceDate"])
            sampled = datetime.fromisoformat(water["sampleDate"])
            if (ref - sampled).days > t["water"]["staleDays"]:
                water_watch = True
        except ValueError:
            pass
    data = bool((s.get("dataNotes") or []) or air.get("fault") or pm_fault)
    kinds = []
    if heat_severe:
        kinds.append("heat")
    if air_severe:
        kinds.append("air")
    if asthma_severe:
        kinds.append("asthma")
    if water_severe:
        kinds.append("water")
    tier = "severe" if kinds else "yellow" if (heat_watch or air_watch or asthma_watch or water_watch or data) else "green"
    return {"tier": tier, "severe": kinds, "data": data}


def tally(rows):
    out = {"green": 0, "yellow": 0, "severe": 0}
    for s in rows:
        out[tier_of(s)["tier"]] += 1
    return out


def fetch_param(name):
    url = f"{TB}/{name}/5"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode())


def apply_live(co2_rows, temp_rows):
    join = load_json(JOIN_PATH, {})
    fault = THRESH["air"]["co2Fault"]
    watch = THRESH["heat"]["watchF"]
    by = {}
    for row in co2_rows:
        bid = join.get(str(row.get("sid")))
        if not bid:
            continue
        by.setdefault(bid, {"co2": [], "temp": []})
        by[bid]["co2"].append(row)
    for row in temp_rows:
        bid = join.get(str(row.get("sid")))
        if not bid:
            continue
        by.setdefault(bid, {"co2": [], "temp": []})
        by[bid]["temp"].append(row)
    index = {s["id"]: s for s in CATALOG["boston"]}
    updated = 0
    for bid, pack in by.items():
        school = index.get(bid)
        if not school:
            continue
        co2 = [r for r in pack["co2"] if isinstance(r.get("val"), (int, float))]
        fresh = [r for r in co2 if r["val"] < fault and "roof" not in str(r.get("rm") or "").lower()]
        faults = [r for r in co2 if r["val"] >= fault]
        temps = [r for r in pack["temp"] if isinstance(r.get("val"), (int, float))]
        air = dict(school.get("air") or {})
        if fresh:
            vals = [r["val"] for r in fresh]
            hi = max(fresh, key=lambda r: r["val"])
            air.update({
                "co2Med": round(statistics.median(vals), 1),
                "co2High": round(hi["val"], 1),
                "co2Room": hi.get("rm"),
                "co2N": len(fresh),
                "co2Stale": max(0, len(co2) - len(fresh) - len(faults)),
                "co2Over": sum(1 for v in vals if v >= THRESH["air"]["co2Watch"]),
            })
        if faults:
            worst = max(faults, key=lambda r: r["val"])
            air["fault"] = {"val": round(worst["val"], 1), "room": worst.get("rm"), "sn": worst.get("sn")}
        else:
            air["fault"] = None
        heat = dict(school.get("heat") or {})
        if temps:
            hot = [r for r in temps if r["val"] >= watch]
            hot.sort(key=lambda r: -r["val"])
            hi = max(temps, key=lambda r: r["val"])
            heat.update({
                "hasSensors": True,
                "hot": len(hot),
                "tempMed": round(statistics.median([r["val"] for r in temps]), 1),
                "tempHigh": round(hi["val"], 1),
                "tempRoom": hi.get("rm"),
                "hotRooms": [[r.get("rm"), round(r["val"], 1)] for r in hot[:6]],
            })
        notes = [n for n in (school.get("dataNotes") or []) if "ppm" not in n.lower() or "sensor" not in n.lower()]
        if air.get("fault"):
            f = air["fault"]
            notes.insert(0, f"CO2 sensor reported {f['val']} ppm in room {f.get('room')}. Held out of the family number.")
        school["air"] = air
        school["heat"] = heat
        school["dataNotes"] = notes
        updated += 1
    CATALOG["source"] = "terrabase-live"
    CATALOG["asOf"] = now()
    save_live()
    return updated


def xai(system, user):
    key = os.environ.get("XAI_API_KEY")
    if not key:
        return None
    payload = json.dumps({
        "model": os.environ.get("XAI_MODEL", "grok-4"),
        "temperature": 0.3,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    }).encode()
    req = urllib.request.Request(
        "https://api.x.ai/v1/chat/completions",
        data=payload,
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            body = json.loads(resp.read().decode())
        return body["choices"][0]["message"]["content"].strip()
    except Exception:
        return None


def draft_text(kind, school, email=None):
    name = school.get("name")
    ev = evidence(school)
    system = "You write short, plain notes for parents and school staff. No jargon. Not medical advice. Cite the evidence you are given. Do not invent numbers."
    prompts = {
        "alert": f"Write a 2-sentence alert a parent would read on their phone about {name}. Evidence: {ev}",
        "records": f"Draft a short public-records request a parent can send about air, heat, and water at {name}. Evidence: {ev}",
        "plan504": f"Draft a short 504-meeting request from a parent whose child has asthma at {name}. Evidence: {ev}",
        "escalate": f"Draft a short note asking the School Committee to look at {name}. Evidence: {ev}",
        "repair": f"Draft a facilities repair request for {name} with the room, the reading, and the source. Evidence: {ev}",
    }
    text = xai(system, prompts[kind])
    if text:
        return text, "grok"
    templates = {
        "alert": f"{name}: {ev} Give the school nurse a heads-up. This is not medical advice.",
        "records": (
            f"December 5, 2026\n\nPublic records officer\n"
            f"{'Boston Public Schools' if school.get('district')=='Boston' else school.get('district','the district')}\n\n"
            f"Re: Records for {name}\n\nI am a parent. Please send the records you already have for air, heat, and drinking water at this school.\n\n"
            f"What is already public: {ev}\n\nThis is a draft until I approve it.\n"
        ),
        "plan504": (
            f"December 5, 2026\n\nPrincipal and school nurse\n{name}\n\n"
            f"My child has asthma. I am asking for a meeting about a 504 plan.\n\n{ev}\n\n"
            f"Please consider a cooler room, a working fountain, and a call when a room is stuffy or over 78°F. The team decides. This is not medical advice.\n"
        ),
        "escalate": f"Please put {name} on the School Committee list.\n\n{ev}\n\nA family asked for this. No child name is attached.",
        "repair": f"Repair request for {name} ({school.get('id')}).\n\n{ev}\n\nPlease check this before another hot or stuffy day. A person still has to approve it.",
    }
    return templates[kind], "template"


def insert_draft(school_id, kind, body, email=None):
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO drafts (ts, school_id, kind, body, status, email) VALUES (?,?,?,?,?,?)",
            (now(), school_id, kind, body, "draft", email),
        )
        return cur.lastrowid


class DraftIn(BaseModel):
    schoolId: str
    email: str | None = None
    asthma: bool = False
    kind: str | None = None


class FeedbackIn(BaseModel):
    schoolId: str
    target: str
    verdict: str
    comment: str | None = None


@app.on_event("startup")
def startup():
    init_db()
    load_catalog()
    audit("monitor", "startup", f"Catalog loaded from {CATALOG.get('source')}.")


@app.get("/api/health")
def health():
    return {"ok": True, "source": CATALOG.get("source"), "asOf": CATALOG.get("asOf"), "llm": bool(os.environ.get("XAI_API_KEY"))}


@app.get("/api/thresholds")
def get_thresholds():
    return THRESH


@app.get("/api/schools")
def get_schools():
    return {
        "source": CATALOG.get("source"),
        "asOf": CATALOG.get("asOf"),
        "boston": CATALOG["boston"],
        "massachusetts": CATALOG["massachusetts"],
        "tiers": {"boston": tally(CATALOG["boston"]), "massachusetts": tally(CATALOG["massachusetts"])},
    }


@app.get("/api/schools/{school_id}")
def get_school(school_id: str):
    s = school_by_id(school_id)
    return {"school": s, "tier": tier_of(s), "evidence": evidence(s)}


@app.post("/api/refresh")
def refresh():
    try:
        co2 = fetch_param("co2")
        temp = fetch_param("temp")
        n = apply_live(co2, temp)
        audit("monitor", "refresh", f"TerraBase live pull updated {n} buildings.")
        return {"ok": True, "source": "terrabase-live", "asOf": CATALOG["asOf"], "buildings": n, "tiers": tally(CATALOG["boston"])}
    except Exception as exc:
        audit("monitor", "refresh-fallback", f"Live pull failed ({exc}). Kept the cached file.")
        return {"ok": False, "source": CATALOG.get("source"), "asOf": CATALOG.get("asOf"), "error": str(exc), "tiers": tally(CATALOG["boston"])}


@app.post("/api/bots/monitor")
def monitor():
    tiers = tally(CATALOG["boston"])
    audit("monitor", "score", json.dumps(tiers))
    return {"bot": "monitor", "source": CATALOG.get("source"), "asOf": CATALOG.get("asOf"), "boston": tiers}


@app.post("/api/bots/alert")
def bot_alert(body: DraftIn):
    school = school_by_id(body.schoolId)
    if body.email:
        with db() as conn:
            conn.execute(
                "INSERT INTO subscriptions (ts, school_id, email, asthma) VALUES (?,?,?,?)",
                (now(), body.schoolId, body.email, 1 if body.asthma else 0),
            )
    text, via = draft_text("alert", school, body.email)
    draft_id = insert_draft(body.schoolId, "alert", text, body.email)
    audit("parent-alert", "draft", f"#{draft_id} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "body": text, "via": via}


@app.post("/api/bots/letter")
def bot_letter(body: DraftIn):
    kind = body.kind if body.kind in ("records", "plan504") else "records"
    school = school_by_id(body.schoolId)
    text, via = draft_text(kind, school)
    draft_id = insert_draft(body.schoolId, kind, text)
    audit("letter", "draft", f"#{draft_id} {kind} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "kind": kind, "body": text, "via": via}


@app.post("/api/bots/escalate")
def bot_escalate(body: DraftIn):
    school = school_by_id(body.schoolId)
    text, via = draft_text("escalate", school)
    draft_id = insert_draft(body.schoolId, "escalate", text)
    audit("escalation", "draft", f"#{draft_id} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "body": text, "via": via}


@app.post("/api/bots/repair")
def bot_repair(body: DraftIn):
    school = school_by_id(body.schoolId)
    text, via = draft_text("repair", school)
    draft_id = insert_draft(body.schoolId, "repair", text)
    audit("facilities", "draft", f"#{draft_id} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "body": text, "via": via}


@app.post("/api/drafts/{draft_id}/approve")
def approve(draft_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM drafts WHERE id=?", (draft_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No draft")
        if row["status"] != "draft":
            return {"id": draft_id, "status": row["status"], "body": row["body"]}
        conn.execute("UPDATE drafts SET status='sent' WHERE id=?", (draft_id,))
    audit("human", "approve", f"Approved {row['kind']} #{draft_id} for {row['school_id']}. Simulated send only.")
    return {"id": draft_id, "status": "sent", "body": row["body"]}


@app.post("/api/feedback")
def add_feedback(body: FeedbackIn):
    allowed = {"Correct", "Wrong", "Needs edit", "Missing evidence"}
    if body.verdict not in allowed:
        raise HTTPException(400, "Unknown verdict")
    with db() as conn:
        conn.execute(
            "INSERT INTO feedback (ts, school_id, target, verdict, comment) VALUES (?,?,?,?,?)",
            (now(), body.schoolId, body.target, body.verdict, body.comment or ""),
        )
    audit("feedback", body.verdict, f"{body.schoolId} {body.target}")
    proposal = maybe_propose()
    return {"ok": True, "proposal": proposal}


def maybe_propose():
    with db() as conn:
        pending = conn.execute("SELECT id FROM proposals WHERE status='pending'").fetchone()
        if pending:
            return {"id": pending["id"], "status": "pending"}
        rows = conn.execute("SELECT target, verdict FROM feedback").fetchall()
    wrong = {}
    for row in rows:
        if row["verdict"] == "Wrong":
            key = (row["target"] or "").split(":")[-1]
            wrong[key] = wrong.get(key, 0) + 1
    target = None
    if wrong.get("heat", 0) >= 2:
        target = "heat"
    elif wrong.get("air", 0) >= 2:
        target = "air"
    if not target:
        return None
    before = json.loads(json.dumps(THRESH))
    after = json.loads(json.dumps(THRESH))
    if target == "heat":
        after["heat"]["watchF"] = min(84, int(before["heat"]["watchF"]) + 2)
        summary = f"Heat watch moves from {before['heat']['watchF']}°F to {after['heat']['watchF']}°F."
        reason = f"{wrong['heat']} Wrong marks on heat. The line was too quick to call a warm room."
        path = "heat.watchF"
    else:
        after["air"]["co2Watch"] = min(1500, int(before["air"]["co2Watch"]) + 100)
        summary = f"CO2 watch moves from {before['air']['co2Watch']} to {after['air']['co2Watch']} ppm."
        reason = f"{wrong['air']} Wrong marks on air. The line was too quick to call a room stuffy."
        path = "air.co2Watch"
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO proposals (ts, summary, path, before, after, status, reason) VALUES (?,?,?,?,?,?,?)",
            (now(), summary, path, json.dumps(before), json.dumps(after), "pending", reason),
        )
        pid = cur.lastrowid
    audit("learning", "propose", summary)
    return {"id": pid, "status": "pending", "summary": summary, "reason": reason}


@app.get("/api/learn")
def learn_list():
    with db() as conn:
        rows = conn.execute("SELECT * FROM proposals ORDER BY id DESC LIMIT 8").fetchall()
    return {"proposals": [dict(r) for r in rows]}


@app.post("/api/learn/{proposal_id}/approve")
def learn_approve(proposal_id: int):
    global THRESH
    with db() as conn:
        row = conn.execute("SELECT * FROM proposals WHERE id=?", (proposal_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No proposal")
        if row["status"] == "pending":
            after = json.loads(row["after"])
            THRESH_PATH.write_text(json.dumps(after, indent=2) + "\n")
            THRESH = after
            conn.execute("UPDATE proposals SET status='approved' WHERE id=?", (proposal_id,))
    audit("human", "approve-rule", row["summary"])
    return {"id": proposal_id, "status": "approved", "thresholds": THRESH, "tiers": tally(CATALOG["boston"])}


@app.get("/api/audit")
def get_audit():
    with db() as conn:
        rows = conn.execute("SELECT * FROM audit ORDER BY id DESC LIMIT 40").fetchall()
    return {"audit": [dict(r) for r in rows]}


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


app.mount("/", StaticFiles(directory=WEB, html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
