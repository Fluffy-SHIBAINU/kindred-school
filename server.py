#!/usr/bin/env python3
"""Healthy Schools for Every Child. One process serves the map and the bots."""
import hashlib
import hmac
import json
import logging
import mailer
import math
import os
import re
import store
import statistics
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel as PydanticModel
from pydantic import model_validator


class BaseModel(PydanticModel):
    @model_validator(mode="before")
    @classmethod
    def scrub_strings(cls, data):
        if isinstance(data, dict):
            return {key: scrub_tree(item) for key, item in data.items()}
        return data

log = logging.getLogger("healthy-schools")
if not log.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(levelname)s %(name)s %(message)s"))
    log.addHandler(_handler)
    log.setLevel(logging.WARNING)
    log.propagate = False

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DATA = ROOT / "data"
DB_PATH = store.sqlite_path()
SCHOOLS_PATH = WEB / "schools.json"
THRESH_PATH = WEB / "thresholds.json"
JOIN_PATH = DATA / "terrabase_join.json"
LIVE_PATH = DATA / "schools_live.json"

TB = "https://bostonschoolsiaq.terrabase.com/api/v1/District/Latest/Param"
UA = "HealthySchools/1.0 (hackathon; public data)"

app = FastAPI(title="Healthy Schools for Every Child")
DATA.mkdir(exist_ok=True)


@app.middleware("http")
async def scrub_request_body(request: Request, call_next):
    if request.method in {"POST", "PUT", "PATCH"}:
        body = await request.body()
        if body:
            cleaned = scrub_bytes(body)

            async def receive():
                return {"type": "http.request", "body": cleaned, "more_body": False}

            request = Request(request.scope, receive)
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def friendly_validation(_request: Request, _exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": "Check the form and try again. A field is missing or not valid."},
    )


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def iso_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def db():
    return store.connect()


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
              ts TEXT, school_id TEXT, target TEXT, verdict TEXT, comment TEXT,
              rule TEXT, payload TEXT
            );
            CREATE TABLE IF NOT EXISTS proposals (
              id INTEGER PRIMARY KEY,
              ts TEXT, summary TEXT, path TEXT, before TEXT, after TEXT,
              status TEXT, reason TEXT,
              source TEXT, bot_name TEXT, rule TEXT, change TEXT, evidence TEXT
            );
            CREATE TABLE IF NOT EXISTS subscriptions (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_id TEXT, email TEXT, asthma INTEGER
            );
            CREATE TABLE IF NOT EXISTS issues (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_id TEXT, title TEXT, detail TEXT,
              status TEXT, builder TEXT, photo TEXT,
              draft_action TEXT, draft_body TEXT, urgency INTEGER
            );
            CREATE TABLE IF NOT EXISTS repair_requests (
              id INTEGER PRIMARY KEY,
              ts TEXT, school_code TEXT, issue TEXT, evidence TEXT,
              status TEXT, builders TEXT, researched_by TEXT,
              request_type TEXT, trade TEXT
            );
            CREATE TABLE IF NOT EXISTS care_requests (
              id INTEGER PRIMARY KEY,
              ts TEXT, role TEXT, school_code TEXT, action TEXT,
              title TEXT, recipient TEXT, draft TEXT, status TEXT,
              step_times TEXT, urgency INTEGER, approved INTEGER,
              builder TEXT, quote TEXT, note TEXT
            );
            CREATE TABLE IF NOT EXISTS notices (
              id INTEGER PRIMARY KEY,
              ts TEXT, audience TEXT, text TEXT, request_id INTEGER, seen INTEGER
            );
            CREATE TABLE IF NOT EXISTS messages (
              id INTEGER PRIMARY KEY,
              request_id TEXT,
              from_role TEXT,
              to_role TEXT,
              to_school_id TEXT,
              subject TEXT,
              body TEXT,
              status TEXT,
              simulated INTEGER,
              version INTEGER,
              created_at TEXT,
              updated_at TEXT
            );
            CREATE TABLE IF NOT EXISTS notifications (
              id INTEGER PRIMARY KEY,
              role TEXT,
              scope_id TEXT,
              message_id INTEGER,
              title TEXT,
              preview TEXT,
              read INTEGER,
              created_at TEXT
            );
            CREATE TABLE IF NOT EXISTS webhook_deliveries (
              id INTEGER PRIMARY KEY,
              ts TEXT,
              event TEXT,
              payload TEXT,
              status TEXT,
              attempts INTEGER,
              last_error TEXT
            );
            CREATE TABLE IF NOT EXISTS scheduled_jobs (
              id INTEGER PRIMARY KEY,
              kind TEXT,
              ref_id TEXT,
              due_at TEXT,
              done INTEGER
            );
            """
        )
        ensure_column(conn, "feedback", "rule", "TEXT")
        ensure_column(conn, "feedback", "payload", "TEXT")
        ensure_column(conn, "proposals", "source", "TEXT")
        ensure_column(conn, "proposals", "bot_name", "TEXT")
        ensure_column(conn, "proposals", "rule", "TEXT")
        ensure_column(conn, "proposals", "change", "TEXT")
        ensure_column(conn, "proposals", "evidence", "TEXT")
        ensure_column(conn, "repair_requests", "request_type", "TEXT")
        ensure_column(conn, "repair_requests", "trade", "TEXT")
        ensure_column(conn, "care_requests", "thread", "TEXT")
        ensure_column(conn, "care_requests", "delivery", "TEXT")
        ensure_column(conn, "care_requests", "intended", "TEXT")
        ensure_column(conn, "care_requests", "quote_amount", "TEXT")
        ensure_column(conn, "care_requests", "quote_date", "TEXT")
        ensure_column(conn, "care_requests", "quote_note", "TEXT")
        ensure_column(conn, "care_requests", "quote_status", "TEXT")
        ensure_column(conn, "repair_requests", "builder_source", "TEXT")


def ensure_column(conn, table, name, typedef):
    if name not in store.column_names(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {typedef}")


def audit(actor, action, detail, conn=None):
    statement = "INSERT INTO audit (ts, actor, action, detail) VALUES (?,?,?,?)"
    params = (now(), actor, action, detail)
    if conn is not None:
        conn.execute(statement, params)
        return
    with db() as own:
        own.execute(statement, params)


def load_json(path, fallback):
    if path.exists():
        return json.loads(path.read_text())
    return fallback


CATALOG = {"boston": [], "massachusetts": [], "source": "cache", "asOf": None}
THRESH = {}
RAW_BOSTON = []
RAW_MA = []
ALIASES = {}

MERGE_GROUPS = [
    (["BPS-022A", "BPS-022B", "BPS-022C"], "Snowden International School at Copley"),
    (["BPS-083", "BPS-090"], "Curley K-8"),
    (["BPS-028", "BPS-103", "BPS-024"], "Eliot, John K-8"),
    (["BPS-032", "BPS-035"], "Henderson, Dr. William W. Inclusion"),
    (["BPS-072", "BPS-018"], "Kilmer, Joyce K-8"),
    (["BPS-065", "BPS-130"], "Roosevelt, Franklin D. K-8"),
    (["BPS-002", "BPS-010"], "Kennedy, Edward M. Academy for Health Careers"),
    (["MA-01250505", "MA-01250305"], "Bromfield"),
]
STAR_IDS = {
    "BPS-045A", "BPS-045B", "BPS-110A", "BPS-110B", "BPS-008A", "BPS-008B",
    "BPS-047A", "BPS-047B", "BPS-081A", "BPS-081B", "BPS-040A", "BPS-040B",
    "BPS-011A", "BPS-011B",
}


def load_catalog():
    global RAW_BOSTON, RAW_MA, THRESH
    base = load_json(SCHOOLS_PATH, {"boston": [], "massachusetts": []})
    RAW_BOSTON = base.get("boston") or []
    RAW_MA = base.get("massachusetts") or []
    THRESH = load_json(THRESH_PATH, {})
    publish_catalog("cache", None)


def save_live():
    LIVE_PATH.write_text(json.dumps({
        "boston": CATALOG["boston"],
        "source": CATALOG.get("source"),
        "asOf": CATALOG.get("asOf"),
    }))


def resolve_school_id(sid):
    return ALIASES.get(sid, sid)


def school_by_id(sid):
    sid = resolve_school_id(sid)
    for s in CATALOG["boston"] + CATALOG["massachusetts"]:
        if s.get("id") == sid:
            return s
    raise HTTPException(404, "No school with that id")


def is_classroom(room):
    text = str(room or "").lower()
    return not any(word in text for word in ("roof", "bus", "outdoor", "outside", "exterior", "parking", "playground", "sidewalk"))


def evidence(s):
    bits = []
    air = s.get("air") or {}
    heat = s.get("heat") or {}
    if air.get("co2Med") is not None:
        room = air.get("co2Room")
        where = room if is_classroom(room) else f"{room} (outdoor, not a classroom)"
        bits.append(
            f"Median classroom CO2 {air.get('co2Med')} ppm. Highest fresh reading {air.get('co2High')} ppm in {where}."
        )
    if air.get("fault"):
        f = air["fault"]
        bits.append(f"A CO2 sensor in room {f.get('room')} read {f.get('val')} ppm. That number is not used as the room reading.")
    rooms = [r for r in (heat.get("hotRooms") or []) if isinstance(r, list) and is_classroom(r[0])]
    outdoor = [r for r in (heat.get("hotRooms") or []) if isinstance(r, list) and not is_classroom(r[0])]
    if rooms:
        shown = ", ".join(f"room {r[0]} at {r[1]}°F" for r in rooms[:4])
        bits.append(f"{len(rooms)} classrooms were at or above 78°F: {shown}.")
    if outdoor:
        shown = ", ".join(f"{r[0]} at {r[1]}°F" for r in outdoor[:3])
        bits.append(f"Outdoor sensors, not counted as classrooms: {shown}.")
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
    index = {s["id"]: s for s in RAW_BOSTON}
    updated = 0
    for bid, pack in by.items():
        school = index.get(bid)
        if not school:
            continue
        def indoor(row):
            return is_classroom(row.get("rm"))
        co2 = [r for r in pack["co2"] if isinstance(r.get("val"), (int, float)) and indoor(r)]
        fresh = [r for r in co2 if r["val"] < fault]
        faults = [r for r in co2 if r["val"] >= fault]
        temps = [r for r in pack["temp"] if isinstance(r.get("val"), (int, float)) and indoor(r) and r["val"] < 110]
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
    publish_catalog("terrabase-live", now())
    save_live()
    return updated


def xai(system, user, timeout=25):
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
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode())
        return body["choices"][0]["message"]["content"].strip()
    except Exception:
        return None


def draft_text(kind, school, email=None, topic=None):
    name = school.get("name")
    ev = evidence(school)
    focus = ""
    if topic and str(topic).strip():
        focus = " Focus on this request: " + " ".join(str(topic).split())[:400]
    system = "You write short, plain notes for parents and school staff. No jargon. Not medical advice. Cite the evidence you are given. Do not invent numbers."
    prompts = {
        "alert": f"Write a 2-sentence alert a parent would read on their phone about {name}. Evidence: {ev}{focus}",
        "records": f"Draft a short public-records request a parent can send about {name}. Evidence: {ev}{focus}",
        "plan504": f"Draft a short 504-meeting request from a parent whose child has asthma at {name}. Evidence: {ev}{focus}",
        "escalate": f"Draft a short note asking the School Committee to look at {name}. A public comment, about two minutes. Evidence: {ev}{focus}",
        "repair": f"Draft a facilities repair request for {name} with the room, the reading, and the source. Evidence: {ev}{focus}",
    }
    text = xai(system, prompts[kind])
    if text:
        return text, "kindred-bot"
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
    body = templates[kind]
    if focus:
        body = focus.replace(" Focus on this request: ", "").strip() + "\n\n" + body
    return body, "kindred-bot"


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
    topic: str | None = None


class FeedbackIn(BaseModel):
    schoolId: str
    target: str
    verdict: str
    comment: str | None = None


class BotProposalIn(BaseModel):
    rule: str
    change: dict
    reason: str
    evidence_feedback_ids: list[int] = []
    bot_name: str


VERDICTS = ("Correct", "Wrong", "Needs edit", "Missing evidence")

LINE_WORDS = {
    "heat.watchF": ("Heat watch", "°F"),
    "heat.severeRoomF": ("Severe room heat", "°F"),
    "heat.severeRoomCount": ("Severe room count", ""),
    "heat.severeAnyF": ("Severe heat", "°F"),
    "air.co2Watch": ("CO2 watch", " ppm"),
    "air.co2Severe": ("Severe CO2", " ppm"),
    "air.co2Fault": ("CO2 fault", " ppm"),
    "air.pm25Watch": ("PM2.5 watch", " µg/m³"),
    "air.pm25Severe": ("Severe PM2.5", " µg/m³"),
    "air.pm25Fault": ("PM2.5 fault", " µg/m³"),
    "asthma.severePercentile": ("Severe asthma percentile", ""),
    "water.leadActionPpb": ("Lead action level", " µg/L"),
    "water.staleDays": ("Stale water test", " days"),
    "stateAsthmaAverage": ("State asthma average", "%"),
    "referenceDate": ("Reference date", ""),
}


def bot_configured():
    return bool((os.environ.get("BOT_TOKEN") or "").strip())


def find_school(sid):
    sid = resolve_school_id(sid)
    for s in CATALOG["boston"] + CATALOG["massachusetts"]:
        if s.get("id") == sid:
            return s
    return None


RTL_CHARS = re.compile(r"[\u202a-\u202e\u2066-\u2069\u200e\u200f]")
SURROGATE_CHARS = re.compile(r"[\ud800-\udfff]")


def escape_html(value):
    text = "" if value is None else str(value)
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#39;")
    )


def scrub_chars(value):
    text = "" if value is None else str(value)
    text = text.replace("\x00", "")
    text = SURROGATE_CHARS.sub("", text)
    return RTL_CHARS.sub("", text)


def scrub_tree(value):
    if isinstance(value, str):
        return scrub_chars(value)
    if isinstance(value, list):
        return [scrub_tree(item) for item in value]
    if isinstance(value, dict):
        return {key: scrub_tree(item) for key, item in value.items()}
    return value


def clean_text(value, limit, label="This note"):
    text = scrub_chars(value).strip()
    if len(text) > limit:
        raise HTTPException(400, f"{label} is too long. Keep it under {limit:,} characters.")
    return text


def scrub_bytes(body):
    text = body.decode("utf-8", errors="replace")
    text = text.replace("\x00", "")
    text = re.sub(r"\\u0000", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\\u[dD][89abAB][0-9a-fA-F]{2}", "", text)
    return text.encode("utf-8")


def parse_amount(value):
    text = clean_text(value, 20, "The amount").replace(",", "").replace("$", "").strip()
    if not text:
        return ""
    try:
        number = float(text)
    except ValueError:
        raise HTTPException(400, "Enter the quote as a number, like 1200.")
    if not math.isfinite(number) or number <= 0 or number > 5000000:
        raise HTTPException(400, "Enter a quote between 1 and 5,000,000.")
    if number.is_integer():
        return str(int(number))
    return f"{number:.2f}"


def parse_quote_date(value):
    text = clean_text(value, 20, "The date")
    if not text:
        return ""
    try:
        day = datetime.strptime(text[:10], "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(400, "Use a date like 2026-12-20.")
    today = datetime.now(timezone.utc).date()
    if day < today - timedelta(days=1) or day > today + timedelta(days=730):
        raise HTTPException(400, "Choose a date from today through the next two years.")
    return day.isoformat()


def lock_row(conn, table, row_id):
    if conn.postgres:
        conn.execute(f"SELECT id FROM {table} WHERE id=? FOR UPDATE", (row_id,))


def require_school(code):
    if not CATALOG.get("boston") and not CATALOG.get("massachusetts"):
        load_catalog()
    cleaned = clean_text(code, 40, "The school code")
    if not cleaned:
        raise HTTPException(400, "Choose a school.")
    school = find_school(cleaned)
    if not school:
        raise HTTPException(400, "That school isn't on the map.")
    return school["id"]


def starts_qa(value):
    return (value or "").lstrip().startswith("QA")


def building_label(school, canonical):
    name = school.get("name") or school.get("id") or ""
    for piece in ("Leased 1", "Leased 2", "Lower School", "Upper School", "In Construction", "9-10", "11-12"):
        if piece in name:
            return piece
    if name == canonical:
        return "Main building"
    return name


def worse_water(current, incoming):
    rank = {"issue": 3, "gap": 2, "unopened": 1}
    if not current:
        return incoming
    if not incoming:
        return current
    out = dict(current)
    lead_a = current.get("leadPpb")
    lead_b = incoming.get("leadPpb")
    if isinstance(lead_b, (int, float)) and (not isinstance(lead_a, (int, float)) or lead_b > lead_a):
        out["leadPpb"] = lead_b
        if incoming.get("text"):
            out["text"] = incoming.get("text")
    if rank.get(incoming.get("state"), 0) > rank.get(out.get("state"), 0):
        out["state"] = incoming.get("state")
    return out


def merge_group(schools, canonical):
    import copy
    primary = schools[0]
    merged = copy.deepcopy(primary)
    merged["name"] = canonical
    merged["id"] = primary["id"]
    enroll = [s.get("enrollment") for s in schools if isinstance(s.get("enrollment"), (int, float))]
    if enroll:
        merged["enrollment"] = sum(enroll)
    scores = [s.get("score") for s in schools if isinstance(s.get("score"), (int, float))]
    if scores:
        merged["score"] = max(scores)
    issues = []
    notes = []
    rooms = []
    highs = []
    meds = []
    co2_high = []
    co2_med = []
    asthma = []
    water = None
    buildings = []
    for school in schools:
        label = building_label(school, canonical)
        buildings.append({"id": school.get("id"), "label": label, "address": school.get("address") or ""})
        for issue in school.get("issues") or []:
            if issue not in issues:
                issues.append(issue)
        for note in school.get("dataNotes") or []:
            if note not in notes:
                notes.append(f"{label}: {note}")
        heat = school.get("heat") or {}
        for room in heat.get("hotRooms") or []:
            if isinstance(room, list) and room:
                rooms.append([f"{label}: {room[0]}"] + list(room[1:]))
        if isinstance(heat.get("tempHigh"), (int, float)):
            highs.append(heat["tempHigh"])
        if isinstance(heat.get("tempMed"), (int, float)):
            meds.append(heat["tempMed"])
        air = school.get("air") or {}
        if isinstance(air.get("co2High"), (int, float)):
            co2_high.append(air["co2High"])
        if isinstance(air.get("co2Med"), (int, float)):
            co2_med.append(air["co2Med"])
        if air.get("fault") and not (merged.get("air") or {}).get("fault"):
            merged.setdefault("air", {})["fault"] = air["fault"]
        ast = school.get("asthma") or {}
        if isinstance(ast.get("prev"), (int, float)):
            asthma.append(ast["prev"])
        water = worse_water(water, school.get("water"))
    merged["issues"] = issues
    merged["dataNotes"] = notes
    merged["buildings"] = buildings
    heat = dict(merged.get("heat") or {})
    if rooms:
        heat["hotRooms"] = rooms
    if highs:
        heat["tempHigh"] = max(highs)
    if meds:
        heat["tempMed"] = max(meds)
    if heat:
        merged["heat"] = heat
    air = dict(merged.get("air") or {})
    if co2_high:
        air["co2High"] = max(co2_high)
    if co2_med:
        air["co2Med"] = max(co2_med)
    if air:
        merged["air"] = air
    if asthma:
        ast = dict(merged.get("asthma") or {})
        ast["prev"] = max(asthma)
        merged["asthma"] = ast
    if water:
        merged["water"] = water
    return merged


def nudge_shared_buildings(rows):
    buckets = {}
    for school in rows:
        if school.get("id") not in STAR_IDS or not isinstance(school.get("lat"), (int, float)):
            continue
        key = (round(school["lat"], 4), round(school.get("lon") or 0, 4))
        buckets.setdefault(key, []).append(school)
    for group in buckets.values():
        if len(group) < 2:
            continue
        for index, school in enumerate(group):
            school["lon"] = (school.get("lon") or 0) + (index - (len(group) - 1) / 2) * 0.00015
            school["lat"] = school["lat"] + (index % 2) * 0.00008


def merge_places(boston, massachusetts):
    import copy
    groups = {ids[0]: (ids, name) for ids, name in MERGE_GROUPS}
    member = {}
    for ids, name in MERGE_GROUPS:
        for sid in ids:
            member[sid] = ids[0]
    aliases = {}
    def fold(rows):
        by_id = {s.get("id"): s for s in rows}
        used = set()
        out = []
        for school in rows:
            sid = school.get("id")
            primary = member.get(sid)
            if not primary:
                out.append(copy.deepcopy(school))
                continue
            if primary in used:
                aliases[sid] = primary
                continue
            ids, name = groups[primary]
            parts = [by_id[i] for i in ids if i in by_id]
            if not parts:
                continue
            merged = merge_group(parts, name)
            out.append(merged)
            used.add(primary)
            for part in parts:
                if part.get("id") != merged["id"]:
                    aliases[part["id"]] = merged["id"]
        return out
    boston_out = fold(boston)
    ma_out = fold(massachusetts)
    nudge_shared_buildings(boston_out)
    return boston_out, ma_out, aliases


def publish_catalog(source, as_of):
    global CATALOG, ALIASES
    boston, ma, aliases = merge_places(RAW_BOSTON, RAW_MA)
    ALIASES = aliases
    CATALOG = {"boston": boston, "massachusetts": ma, "source": source, "asOf": as_of}


def num_token(value):
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def rule_label(school, target):
    key = (target or "").split(":")[-1]
    tone = None
    if school is not None:
        try:
            tone = tier_of(school)
        except (KeyError, TypeError):
            tone = None
    severe = set((tone or {}).get("severe") or [])
    if key == "heat":
        heat = THRESH.get("heat") or {}
        if "heat" in severe:
            return f"heat_severe {num_token(heat.get('severeRoomF'))}F"
        return f"heat_watch {num_token(heat.get('watchF'))}F"
    if key == "air":
        air = THRESH.get("air") or {}
        if "air" in severe:
            return f"air_severe {num_token(air.get('co2Severe'))}ppm"
        return f"air_watch {num_token(air.get('co2Watch'))}ppm"
    if key == "asthma":
        if "asthma" in severe:
            return f"asthma_severe {num_token((THRESH.get('asthma') or {}).get('severePercentile'))}pctile"
        return f"asthma_watch {num_token(THRESH.get('stateAsthmaAverage'))}pct"
    if key == "water":
        water = THRESH.get("water") or {}
        if "water" in severe:
            return f"water_severe {num_token(water.get('leadActionPpb'))}ppb"
        return f"water_watch {num_token(water.get('staleDays'))}d"
    if key == "data":
        return "data_check"
    kind = (target or "").split(":")[0]
    if kind and kind != key:
        return "draft_" + kind
    return key or "note"


def recent_counts(limit=100):
    with db() as conn:
        rows = conn.execute(
            "SELECT rule, verdict FROM feedback ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    counts = {}
    for row in rows:
        rule = row["rule"] or "unspecified"
        bucket = counts.setdefault(rule, {verdict: 0 for verdict in VERDICTS})
        if row["verdict"] in bucket:
            bucket[row["verdict"]] += 1
    return counts


def feedback_event(fid, ts, school_id, school, rule, verdict, note, counts):
    if school:
        code = school.get("id") or school_id
        name = school.get("name") or ""
        summary = evidence(school)
    else:
        code = school_id or ""
        name = ""
        summary = "This school is not in the catalog."
    return {
        "event": "feedback",
        "id": fid,
        "ts": ts,
        "school": {"code": code, "name": name},
        "rule": rule,
        "verdict": verdict,
        "note": note,
        "evidence": summary,
        "thresholds": json.loads(json.dumps(THRESH)),
        "counts": counts,
    }


def sign_webhook(secret, raw, stamp):
    signed = stamp.encode("utf-8") + b"." + raw
    return hmac.new((secret or "").encode("utf-8"), signed, hashlib.sha256).hexdigest()


def job_for_rule(rule):
    text = (rule or "").lower()
    if any(word in text for word in ("heat", "air", "water", "asthma", "co2")):
        return "KS Data Monitor"
    if "letter" in text or "wording" in text:
        return "KS Letter Drafter"
    if "repair" in text or "builder" in text:
        return "KS Escalation Repair"
    return "KS Learning Feedback"


def recent_lessons(hint=""):
    try:
        with db() as conn:
            rows = conn.execute(
                "SELECT rule, verdict, COUNT(*) AS n FROM feedback GROUP BY rule, verdict ORDER BY n DESC"
            ).fetchall()
    except Exception:
        return []
    lessons = []
    for row in rows:
        lessons.append({
            "job": job_for_rule(row["rule"] or hint),
            "rule": human_rule(row["rule"] or ""),
            "verdict": row["verdict"] or "",
            "count": row["n"],
        })
    return lessons[:12]


def post_bot_webhook(payload):
    body = dict(payload)
    body["lessons"] = recent_lessons(body.get("request_type") or body.get("event") or "")
    url = (os.environ.get("BOT_WEBHOOK_URL") or "").strip()
    secret = os.environ.get("BOT_WEBHOOK_SECRET") or ""
    raw = json.dumps(body).encode("utf-8")
    stamp = str(int(time.time()))
    digest = sign_webhook(secret, raw, stamp)
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO webhook_deliveries (ts, event, payload, status, attempts, last_error)
               VALUES (?,?,?,?,?,?)""",
            (iso_now(), body.get("event") or "", raw.decode("utf-8"), "pending", 0, ""),
        )
        delivery_id = cur.lastrowid

    def send():
        status = "skipped"
        error = ""
        attempts = 0
        if url:
            delay = float(os.environ.get("WEBHOOK_RETRY_DELAY") or "0.4")
            for attempt in range(3):
                attempts = attempt + 1
                try:
                    req = urllib.request.Request(
                        url,
                        data=raw,
                        headers={
                            "Content-Type": "application/json",
                            "X-Kindred-Signature": f"t={stamp},v1={digest}",
                        },
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        resp.read()
                    status = "delivered"
                    error = ""
                    log.warning("Kindred webhook status %s", resp.status)
                    break
                except Exception as exc:
                    error = str(exc)
                    status = "failed"
                    log.warning("Kindred webhook failed: %s", exc)
                    if attempt < 2:
                        time.sleep(delay)
        with db() as conn:
            conn.execute(
                "UPDATE webhook_deliveries SET status=?, attempts=?, last_error=? WHERE id=?",
                (status, attempts, error[:400], delivery_id),
            )

    threading.Thread(target=send, daemon=True).start()


def secret_match(given, expected):
    given_b = (given or "").encode()
    expected_b = (expected or "").encode()
    if not expected_b or len(given_b) != len(expected_b):
        return False
    return hmac.compare_digest(given_b, expected_b)


def require_bot(authorization):
    expected = (os.environ.get("BOT_TOKEN") or "").strip()
    scheme, _, rest = (authorization or "").partition(" ")
    given = rest.strip() if scheme.lower() == "bearer" else ""
    if not secret_match(given, expected):
        raise HTTPException(401, "Unauthorized")


def parse_since(value):
    text = (value or "").strip()
    if text.endswith(" UTC"):
        try:
            return datetime.strptime(text, "%Y-%m-%d %H:%M UTC").replace(tzinfo=timezone.utc)
        except ValueError:
            raise HTTPException(400, "since must be an ISO time")
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        stamp = datetime.fromisoformat(text)
    except ValueError:
        raise HTTPException(400, "since must be an ISO time")
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone(timezone.utc)


def locate(doc, path):
    if not isinstance(path, str) or not path:
        raise HTTPException(400, "Unknown path")
    parts = path.split(".")
    if any(not part.isidentifier() for part in parts):
        raise HTTPException(400, "Unknown path")
    cur = doc
    for part in parts[:-1]:
        nxt = cur.get(part) if isinstance(cur, dict) else None
        if not isinstance(nxt, dict):
            raise HTTPException(400, "Unknown path")
        cur = nxt
    leaf = parts[-1]
    if not isinstance(cur, dict) or leaf not in cur:
        raise HTTPException(400, "Unknown path")
    return cur, leaf


def same_value(current, incoming):
    if isinstance(current, bool) or isinstance(incoming, bool):
        return isinstance(current, bool) and isinstance(incoming, bool) and current is incoming
    if isinstance(current, (int, float)) and isinstance(incoming, (int, float)):
        return float(current) == float(incoming)
    return current == incoming


def coerce_like(current, incoming):
    if isinstance(current, bool):
        if not isinstance(incoming, bool):
            raise HTTPException(400, "New value does not match this line")
        return incoming
    if isinstance(current, int) and not isinstance(current, bool):
        if isinstance(incoming, bool) or not isinstance(incoming, (int, float)):
            raise HTTPException(400, "New value must be a number")
        if isinstance(incoming, float) and not incoming.is_integer():
            raise HTTPException(400, "New value must be a whole number")
        return int(incoming)
    if isinstance(current, float):
        if isinstance(incoming, bool) or not isinstance(incoming, (int, float)):
            raise HTTPException(400, "New value must be a number")
        return float(incoming)
    if isinstance(current, str):
        if not isinstance(incoming, str) or not incoming.strip():
            raise HTTPException(400, "New value must be text")
        return incoming
    raise HTTPException(400, "This line cannot be changed")


def normalize_change(change):
    if not isinstance(change, dict):
        raise HTTPException(400, "Change needs a path or wording")
    if "wording" in change:
        if set(change) - {"wording"}:
            raise HTTPException(400, "Wording change stands alone")
        text = change["wording"]
        if not isinstance(text, str) or not text.strip():
            raise HTTPException(400, "Wording is empty")
        return {"wording": " ".join(text.split())}
    if set(change) != {"path", "from", "to"}:
        raise HTTPException(400, "Change needs path, from, and to")
    parent, leaf = locate(THRESH, change["path"])
    current = parent[leaf]
    if not same_value(current, change["from"]):
        raise HTTPException(409, f"{change['path']} is {current}, not {change['from']}")
    return {"path": change["path"], "from": current, "to": coerce_like(current, change["to"])}


def apply_change(doc, change):
    if "wording" in change:
        wording = doc.get("wording")
        if not isinstance(wording, dict):
            wording = {}
            doc["wording"] = wording
        wording["headsUp"] = change["wording"]
        return doc
    parent, leaf = locate(doc, change["path"])
    parent[leaf] = change["to"]
    return doc


def describe_change(change):
    if not change:
        return ""
    if "wording" in change:
        return "Closing line becomes: " + change["wording"]
    path = change.get("path") or ""
    name, unit = LINE_WORDS.get(path, (path, ""))
    return f"{name} moves from {change.get('from')}{unit} to {change.get('to')}{unit}."


def human_rule(rule):
    text = (rule or "").strip()
    if not text:
        return ""
    text = text.replace("_", " ")
    text = re.sub(r"(\d+(?:\.\d+)?)\s*F\b", r"\1°F", text, flags=re.IGNORECASE)
    words = {
        "heat severe": "Severe heat",
        "heat watch": "Heat watch",
        "air severe": "Severe air",
        "air watch": "Air watch",
    }
    lower = text.lower()
    for key, label in words.items():
        if lower.startswith(key):
            rest = text[len(key):].strip()
            if rest:
                return label + " at " + rest
            return label
    return text[:1].upper() + text[1:]


def present_proposal(row):
    source = row["source"] or "rule"
    change = None
    if row["change"]:
        try:
            change = json.loads(row["change"])
        except json.JSONDecodeError:
            change = None
    evidence_ids = []
    if row["evidence"]:
        try:
            evidence_ids = json.loads(row["evidence"])
        except json.JSONDecodeError:
            evidence_ids = []
    raw_name = row["bot_name"] or ""
    bot_name = "Kindred AI Bot" if raw_name and ("grok" in raw_name.lower() or "spacexai" in raw_name.lower()) else raw_name
    summary = human_rule(row["summary"] or "")
    detail = ""
    if source == "bot":
        summary = "Proposed by Kindred AI Bot" if not bot_name or bot_name == "Kindred AI Bot" else f"Proposed by Kindred AI Bot ({bot_name})"
        detail = describe_change(change or {})
    status = (row["status"] or "").replace("_", " ")
    status_label = status[:1].upper() + status[1:] if status else ""
    return {
        "id": row["id"],
        "ts": row["ts"],
        "summary": summary,
        "path": row["path"],
        "before": row["before"],
        "after": row["after"],
        "status": row["status"],
        "status_label": status_label,
        "reason": human_rule(row["reason"]) if row["reason"] and ("_" in row["reason"] or re.search(r"\d+\s*F\b", row["reason"], re.I)) else (row["reason"] or ""),
        "source": source,
        "bot_name": bot_name,
        "rule": human_rule(row["rule"] or ""),
        "change": change,
        "detail": detail,
        "evidence_feedback_ids": evidence_ids,
    }


def proposal_sort_key(item):
    pending = 0 if item["status"] == "pending" else 1
    if bot_configured():
        return (0 if item["source"] == "bot" else 1, pending, -item["id"])
    return (pending, -item["id"])


def enqueue_job(kind, ref_id, delay, conn=None):
    due = (datetime.now(timezone.utc) + timedelta(seconds=max(0, float(delay)))).strftime("%Y-%m-%dT%H:%M:%SZ")

    def write(target):
        existing = target.execute(
            "SELECT id FROM scheduled_jobs WHERE kind=? AND ref_id=? AND done=0",
            (kind, str(ref_id)),
        ).fetchone()
        if existing:
            return
        target.execute(
            "INSERT INTO scheduled_jobs (kind, ref_id, due_at, done) VALUES (?,?,?,0)",
            (kind, str(ref_id), due),
        )

    if conn is not None:
        write(conn)
        return
    with db() as own:
        write(own)


def claim_scheduled(job_id):
    with db() as conn:
        cur = conn.execute("UPDATE scheduled_jobs SET done=1 WHERE id=? AND done=0", (job_id,))
        return cur.rowcount == 1


def run_scheduled(kind, ref_id):
    if kind == "care_reply":
        reply_care(int(ref_id))
    elif kind == "builder_fallback":
        attach_seed_builders(int(ref_id))
    elif kind == "message_reply":
        simulate_message_reply(int(ref_id))


_ZONE_RE = re.compile(r"(?:Z|[+-]\d{2}:?\d{2})$", re.I)
_CLOCK_RE = re.compile(r"^(\d{1,2}):(\d{2})\s*([AP]M)$", re.I)
_NAIVE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$")


def stamp_day(ts):
    text = str(ts or "")
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    return datetime.now(timezone.utc).date().isoformat()


def aware_stamp(value, day=None):
    """Turn a naive UTC stamp into an ISO string that ends in Z."""
    text = str(value or "").strip()
    if not text or _ZONE_RE.search(text):
        return text
    clock = _CLOCK_RE.match(text)
    if clock:
        hour = int(clock.group(1)) % 12
        if clock.group(3).upper() == "PM":
            hour += 12
        base = day or datetime.now(timezone.utc).date().isoformat()
        return f"{base}T{hour:02d}:{int(clock.group(2)):02d}:00Z"
    naive = _NAIVE_RE.match(text)
    if naive:
        hm = naive.group(2)
        if len(hm) == 5:
            hm += ":00"
        return f"{naive.group(1)}T{hm}Z"
    return text


def migrate_timestamps():
    """One pass: old step_times and thread times were naive UTC."""
    with db() as conn:
        rows = conn.execute("SELECT id, ts, step_times, thread FROM care_requests").fetchall()
        for row in rows:
            day = stamp_day(row["ts"])
            changed = False
            try:
                times = json.loads(row["step_times"] or "{}")
            except json.JSONDecodeError:
                times = {}
            if isinstance(times, dict):
                for key, value in list(times.items()):
                    updated = aware_stamp(value, day)
                    if updated != value:
                        times[key] = updated
                        changed = True
            try:
                thread = json.loads(row["thread"] or "[]")
            except json.JSONDecodeError:
                thread = []
            if isinstance(thread, list):
                for item in thread:
                    if not isinstance(item, dict) or "at" not in item:
                        continue
                    updated = aware_stamp(item.get("at"), day)
                    if updated != item.get("at"):
                        item["at"] = updated
                        changed = True
            if changed:
                conn.execute(
                    "UPDATE care_requests SET step_times=?, thread=? WHERE id=?",
                    (json.dumps(times), json.dumps(thread), row["id"]),
                )


def heal_stuck():
    """Finish researching repairs and sent requests left behind by a failed send."""
    migrate_timestamps()
    with db() as conn:
        repairs = conn.execute("SELECT id FROM repair_requests WHERE status='researching'").fetchall()
        sent = conn.execute(
            "SELECT id, delivery FROM care_requests WHERE status='sent' AND delivery IS NOT NULL AND delivery!=''"
        ).fetchall()
        queued = {
            str(row["ref_id"])
            for row in conn.execute(
                "SELECT ref_id FROM scheduled_jobs WHERE kind='care_reply' AND done=0"
            ).fetchall()
        }
    for row in repairs:
        try:
            attach_seed_builders(row["id"])
        except Exception as exc:
            log.warning("heal repair %s: %s", row["id"], exc)
    for row in sent:
        if str(row["id"]) not in queued:
            enqueue_job("care_reply", row["id"], 0)
    try:
        sweep_scheduled()
    except Exception as exc:
        log.warning("heal sweep: %s", exc)
    with db() as conn:
        rows = conn.execute("SELECT id, bot_name FROM proposals").fetchall()
        for row in rows:
            raw = row["bot_name"] or ""
            if raw and ("grok" in raw.lower() or "spacexai" in raw.lower()):
                conn.execute("UPDATE proposals SET bot_name=? WHERE id=?", ("Kindred AI Bot", row["id"]))


def sweep_scheduled():
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM scheduled_jobs WHERE done=0 AND due_at<=? ORDER BY due_at, id",
            (now,),
        ).fetchall()
    for row in rows:
        if not claim_scheduled(row["id"]):
            continue
        try:
            run_scheduled(row["kind"], row["ref_id"])
        except Exception as exc:
            log.warning("scheduled %s %s failed: %s", row["kind"], row["ref_id"], exc)


_scheduler_started = False


def start_scheduler():
    global _scheduler_started
    if _scheduler_started:
        return
    _scheduler_started = True

    def loop():
        while True:
            try:
                sweep_scheduled()
            except Exception as exc:
                log.warning("scheduler failed: %s", exc)
            time.sleep(float(os.environ.get("SCHEDULER_INTERVAL") or "2"))

    threading.Thread(target=loop, daemon=True).start()


def event_from_row(row):
    if row["payload"]:
        try:
            return json.loads(row["payload"])
        except json.JSONDecodeError:
            pass
    school = find_school(row["school_id"])
    note = (row["comment"] or "").strip() or None
    rule = row["rule"] or rule_label(school, row["target"])
    return feedback_event(row["id"], row["ts"], row["school_id"], school, rule, row["verdict"], note, recent_counts())


@app.on_event("startup")
def startup():
    init_db()
    load_catalog()
    seed_issue()
    seed_builder_jobs()
    seed_repair_request()
    seed_care()
    seed_notices()
    seed_inbox()
    heal_stuck()
    start_scheduler()
    audit("monitor", "startup", f"Catalog loaded from {CATALOG.get('source')}.")


@app.get("/api/health")
def health():
    queue = {"pending": 0, "delivered": 0, "failed": 0, "skipped": 0}
    try:
        with db() as conn:
            rows = conn.execute(
                "SELECT status, COUNT(*) AS n FROM webhook_deliveries GROUP BY status"
            ).fetchall()
        for row in rows:
            if row["status"] in queue:
                queue[row["status"]] = row["n"]
    except Exception:
        pass
    return {
        "ok": True,
        "source": CATALOG.get("source"),
        "asOf": CATALOG.get("asOf"),
        "llm": bool(os.environ.get("XAI_API_KEY")),
        "database": "postgres" if store.using_postgres() else "sqlite",
        "webhook": queue,
    }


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
    text, via = draft_text("alert", school, body.email, body.topic)
    draft_id = insert_draft(body.schoolId, "alert", text, body.email)
    audit("parent-alert", "draft", f"#{draft_id} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "body": text, "via": via}


@app.post("/api/bots/letter")
def bot_letter(body: DraftIn):
    kind = body.kind if body.kind in ("records", "plan504") else "records"
    school = school_by_id(body.schoolId)
    text, via = draft_text(kind, school, topic=body.topic)
    draft_id = insert_draft(body.schoolId, kind, text)
    audit("letter", "draft", f"#{draft_id} {kind} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "kind": kind, "body": text, "via": via}


@app.post("/api/bots/escalate")
def bot_escalate(body: DraftIn):
    school = school_by_id(body.schoolId)
    text, via = draft_text("escalate", school, topic=body.topic)
    draft_id = insert_draft(body.schoolId, "escalate", text)
    audit("escalation", "draft", f"#{draft_id} {school['name']} via {via}")
    return {"id": draft_id, "status": "draft", "body": text, "via": via}


@app.post("/api/bots/repair")
def bot_repair(body: DraftIn):
    school = school_by_id(body.schoolId)
    text, via = draft_text("repair", school, topic=body.topic)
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
    audit("human", "approve", f"Approved {row['kind']} #{draft_id} for {row['school_id']}. Nothing was emailed.")
    return {"id": draft_id, "status": "sent", "body": row["body"]}


@app.post("/api/feedback")
def add_feedback(body: FeedbackIn):
    if body.verdict not in VERDICTS:
        raise HTTPException(400, "Unknown verdict")
    school_id = require_school(body.schoolId)
    school = find_school(school_id)
    target = clean_text(body.target, 80, "The check")
    if not target:
        raise HTTPException(400, "Choose which check this is about.")
    rule = rule_label(school, target)
    note = clean_text(body.comment or "", 2000, "The comment") or None
    ts = iso_now()
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO feedback (ts, school_id, target, verdict, comment, rule) VALUES (?,?,?,?,?,?)",
            (ts, school_id, target, body.verdict, note or "", rule),
        )
        fid = cur.lastrowid
    payload = feedback_event(fid, ts, school_id, school, rule, body.verdict, note, recent_counts())
    with db() as conn:
        conn.execute("UPDATE feedback SET payload=? WHERE id=?", (json.dumps(payload), fid))
    audit("feedback", body.verdict, f"{school_id} {target}")
    post_bot_webhook(payload)
    proposal = maybe_propose()
    return {"ok": True, "id": fid, "proposal": proposal}


def maybe_propose():
    if bot_configured():
        return None
    with db() as conn:
        pending = conn.execute("SELECT id FROM proposals WHERE status='pending'").fetchone()
        if pending:
            return {"id": pending["id"], "status": "pending"}
        rows = conn.execute("SELECT id, target, verdict, comment FROM feedback").fetchall()
    wrong = {}
    edits = 0
    used_ids = []
    for row in rows:
        key = (row["target"] or "").split(":")[-1]
        if row["verdict"] == "Wrong":
            wrong[key] = wrong.get(key, 0) + 1
            used_ids.append(row["id"])
        elif row["verdict"] == "Needs edit":
            edits += 1
            used_ids.append(row["id"])
    before = json.loads(json.dumps(THRESH))
    after = json.loads(json.dumps(THRESH))
    if wrong.get("heat", 0) >= 2:
        after["heat"]["watchF"] = min(84, int(before["heat"]["watchF"]) + 2)
        summary = f"Heat watch moves from {before['heat']['watchF']}°F to {after['heat']['watchF']}°F."
        reason = f"{wrong['heat']} Wrong marks on heat. The line was too quick to call a warm room."
        path = "heat.watchF"
        change = {"path": path, "from": before["heat"]["watchF"], "to": after["heat"]["watchF"]}
    elif wrong.get("air", 0) >= 2:
        after["air"]["co2Watch"] = min(1500, int(before["air"]["co2Watch"]) + 100)
        summary = f"CO2 watch moves from {before['air']['co2Watch']} to {after['air']['co2Watch']} ppm."
        reason = f"{wrong['air']} Wrong marks on air. The line was too quick to call a room stuffy."
        path = "air.co2Watch"
        change = {"path": path, "from": before["air"]["co2Watch"], "to": after["air"]["co2Watch"]}
    elif edits >= 2:
        after.setdefault("wording", {})
        after["wording"]["headsUp"] = "Tell the school nurse before the day gets hotter."
        summary = "The parent note now says: Tell the school nurse before the day gets hotter."
        reason = f"{edits} Needs edit marks. The closing line was rewritten."
        path = "wording.headsUp"
        change = {"wording": after["wording"]["headsUp"]}
    else:
        return None
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO proposals
               (ts, summary, path, before, after, status, reason, source, bot_name, rule, change, evidence)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (now(), summary, path, json.dumps(before), json.dumps(after), "pending", reason, "rule", "", path, json.dumps(change), json.dumps(used_ids)),
        )
        pid = cur.lastrowid
    audit("learning", "propose", summary)
    return {"id": pid, "status": "pending", "summary": summary, "reason": reason}


@app.get("/api/learn")
def learn_list():
    with db() as conn:
        pending = conn.execute("SELECT * FROM proposals WHERE status='pending'").fetchall()
        recent = conn.execute("SELECT * FROM proposals ORDER BY id DESC LIMIT 8").fetchall()
    by_id = {}
    for row in list(pending) + list(recent):
        by_id[row["id"]] = row
    items = [present_proposal(row) for row in by_id.values()]
    items.sort(key=proposal_sort_key)
    return {"bot": bot_configured(), "proposals": items[:8]}


def write_thresholds(doc):
    global THRESH
    THRESH_PATH.write_text(json.dumps(doc, indent=2) + "\n")
    THRESH = doc


@app.post("/api/learn/{proposal_id}/approve")
def learn_approve(proposal_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM proposals WHERE id=?", (proposal_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No proposal")
        summary = row["summary"]
        status = row["status"]
        applied = False
        if status == "pending":
            if (row["source"] or "") == "bot" and row["change"]:
                after = apply_change(json.loads(json.dumps(THRESH)), json.loads(row["change"]))
            else:
                after = json.loads(row["after"])
            write_thresholds(after)
            conn.execute(
                "UPDATE proposals SET status='approved', after=? WHERE id=?",
                (json.dumps(after), proposal_id),
            )
            status = "approved"
            applied = True
    if applied:
        audit("human", "approve-rule", summary)
    return {"id": proposal_id, "status": status, "thresholds": THRESH, "tiers": tally(CATALOG["boston"])}


@app.post("/api/learn/{proposal_id}/reject")
def learn_reject(proposal_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM proposals WHERE id=?", (proposal_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No proposal")
        summary = row["summary"]
        status = row["status"]
        rejected = False
        if status == "pending":
            conn.execute("UPDATE proposals SET status='rejected' WHERE id=?", (proposal_id,))
            status = "rejected"
            rejected = True
    if rejected:
        audit("human", "reject-rule", summary)
    return {"id": proposal_id, "status": status}


@app.post("/api/bot/proposals")
def bot_propose(body: BotProposalIn, authorization: str | None = Header(default=None)):
    require_bot(authorization)
    name = kindred_credit(" ".join(scrub_chars(body.bot_name).split()))
    reason = " ".join(body.reason.split())
    rule = " ".join(body.rule.split())
    if not name:
        raise HTTPException(400, "bot_name is required")
    if len(name) > 40:
        raise HTTPException(400, "bot_name is too long")
    if not reason:
        raise HTTPException(400, "Reason is required")
    if len(reason) > 400:
        raise HTTPException(400, "Reason is too long")
    if not rule:
        raise HTTPException(400, "Rule is required")
    if len(rule) > 80:
        raise HTTPException(400, "Rule is too long")
    change = normalize_change(body.change)
    before = json.loads(json.dumps(THRESH))
    after = apply_change(json.loads(json.dumps(before)), change)
    summary = f"Proposed by Kindred AI Bot {name}"
    path = "wording.headsUp" if "wording" in change else change["path"]
    detail = describe_change(change)
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO proposals
               (ts, summary, path, before, after, status, reason, source, bot_name, rule, change, evidence)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                now(), summary, path, json.dumps(before), json.dumps(after), "pending", reason,
                "bot", name, rule, json.dumps(change), json.dumps(body.evidence_feedback_ids),
            ),
        )
        pid = cur.lastrowid
    audit("kindred-ai-bot", "propose", f"{summary}. {detail}")
    return {
        "id": pid,
        "status": "pending",
        "summary": summary,
        "detail": detail,
        "reason": reason,
        "rule": rule,
        "change": change,
        "bot_name": name,
        "evidence_feedback_ids": body.evidence_feedback_ids,
    }


@app.get("/api/bot/feedback")
def bot_feedback(since: str | None = None, authorization: str | None = Header(default=None)):
    require_bot(authorization)
    cutoff = parse_since(since) if since and since.strip() else None
    with db() as conn:
        rows = conn.execute("SELECT * FROM feedback ORDER BY id ASC").fetchall()
    events = []
    for row in rows:
        payload = event_from_row(row)
        if cutoff is not None:
            try:
                stamp = parse_since(payload.get("ts") or row["ts"] or "")
            except HTTPException:
                continue
            if stamp < cutoff:
                continue
        events.append(payload)
    if cutoff is None:
        events = events[-100:]
    else:
        events = events[:100]
    return {"feedback": events}


STATUS_LINE = {
    "open": "A repair has not been sent.",
    "repair_draft": "The repair request is ready to approve.",
    "repair_requested": "The district has the repair request.",
    "budget_draft": "The budget note is ready to approve.",
    "budget_ok": "The budget is approved. Assign a builder.",
    "assign_draft": "The assignment is ready to approve.",
    "assigned": "A builder has this job.",
    "in_progress": "Work is underway.",
    "scheduled": "A visit is on the calendar.",
    "quote_draft": "The quote is ready to approve.",
    "quote_ok": "The quote is approved. The work can be marked done.",
    "done_draft": "The finished note is ready to approve.",
    "done": "The builder says the work is done.",
    "recheck_draft": "The re-check is ready to approve.",
    "recheck": "The latest readings are in.",
    "resolve_draft": "Marking this fixed is ready to approve.",
    "resolved": "This is fixed. Parents have not been told.",
    "notice_draft": "The note to parents is ready to approve.",
    "notified": "Parents were told. This is closed.",
}

# action -> (required status, draft status, status after approve, plain refusal)
LIFECYCLE = {
    "repair": ("open", "repair_draft", "repair_requested", "A repair request is already on its way."),
    "budget": ("repair_requested", "budget_draft", "budget_ok", "The school has not sent a repair request yet."),
    "assign": ("budget_ok", "assign_draft", "assigned", "Approve the budget before you assign a builder."),
    "quote": ("assigned", "quote_draft", "quote_ok", "This job is not assigned to a builder yet."),
    "done": ("quote_ok", "done_draft", "done", "Approve the quote before marking the work done."),
    "recheck": ("done", "recheck_draft", "recheck", "Mark the work done before a re-check."),
    "fixed": ("recheck", "resolve_draft", "resolved", "Ask for a re-check before marking this fixed."),
    "tell": ("resolved", "notice_draft", "notified", "Mark it fixed before telling parents."),
}

DRAFT_NEXT = {spec[1]: spec[2] for spec in LIFECYCLE.values()}
BUILDER_NAME = "Rivera HVAC"


def suggested_action(status):
    return {
        "open": "repair",
        "repair_draft": "approve",
        "repair_requested": "budget",
        "budget_draft": "approve",
        "budget_ok": "assign",
        "assign_draft": "approve",
        "assigned": "quote",
        "in_progress": "quote",
        "scheduled": "quote",
        "quote_draft": "approve",
        "quote_ok": "done",
        "done_draft": "approve",
        "done": "recheck",
        "recheck_draft": "approve",
        "recheck": "fixed",
        "resolve_draft": "approve",
        "resolved": "tell",
        "notice_draft": "approve",
    }.get(status, "")


def pick_demo_school():
    best = None
    for school in CATALOG["boston"]:
        try:
            tone = tier_of(school)
        except (KeyError, TypeError):
            continue
        if tone["tier"] != "severe":
            continue
        rank = (len(tone["severe"]), 1 if "heat" in tone["severe"] else 0)
        if best is None or rank > best[0]:
            best = (rank, school, tone)
    if best:
        return best[1], best[2]
    if CATALOG["boston"]:
        school = CATALOG["boston"][0]
        return school, tier_of(school)
    return None, None


def issue_title(tone):
    kinds = tone.get("severe") or []
    if "heat" in kinds and "asthma" in kinds:
        return "A room was too hot, and asthma is high"
    if "heat" in kinds:
        return "A room was too hot"
    if "air" in kinds:
        return "A classroom was very stuffy"
    if "water" in kinds:
        return "A fountain needs a repair"
    if "asthma" in kinds:
        return "Asthma is high and the building is stressed"
    return "This school needs a look"


def issue_detail(tone):
    kinds = tone.get("severe") or []
    if "heat" in kinds:
        return "A classroom ran hot enough to need a person."
    if "air" in kinds:
        return "The air was stuffy enough to need a person."
    if "water" in kinds:
        return "A fountain should be fixed before children drink from it."
    return "The building needs a person to look."


def seed_issue():
    with db() as conn:
        existing = conn.execute("SELECT id FROM issues LIMIT 1").fetchone()
    if existing:
        return
    school, tone = pick_demo_school()
    if not school:
        return
    title = issue_title(tone)
    with db() as conn:
        conn.execute(
            """INSERT INTO issues
               (ts, school_id, title, detail, status, builder, photo, draft_action, draft_body, urgency)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (iso_now(), school["id"], title, issue_detail(tone), "open", "", "", "", "", 100),
        )
    audit("monitor", "seed", f"Demo issue at {school['name']}: {title}")


def seed_builder_jobs():
    specs = [
        ("BPS-107", "Cooling repair at Hernandez", "Classrooms ran hot. This job is assigned.", "in_progress", "P.J. Kennedy & Sons", 96),
        ("BPS-106", "Ventilation at Burke High", "A visit is scheduled for ventilation.", "scheduled", "Commercial Air Control", 80),
        ("BPS-107", "Open quote: classroom air", "District approved. No builder is assigned yet.", "assigned", "", 70),
        ("BPS-031", "Open re-check: finished repair", "Work is marked done and waiting for a re-check.", "done", "", 40),
    ]
    added = []
    with db() as conn:
        have = {row["title"] for row in conn.execute("SELECT title FROM issues").fetchall()}
        for school_id, title, detail, status, builder, urgency in specs:
            if title in have:
                continue
            conn.execute(
                """INSERT INTO issues
                   (ts, school_id, title, detail, status, builder, photo, draft_action, draft_body, urgency)
                   VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (iso_now(), school_id, title, detail, status, builder, "", "", "", urgency),
            )
            added.append(f"{status} {title}")
    for line in added:
        audit("monitor", "seed-job", line)


def public_issue(row):
    school = find_school(row["school_id"])
    return {
        "id": row["id"],
        "ts": row["ts"],
        "schoolId": row["school_id"],
        "schoolName": (school or {}).get("name") or row["school_id"],
        "address": (school or {}).get("address") or "",
        "title": row["title"],
        "detail": row["detail"],
        "status": row["status"],
        "statusLine": STATUS_LINE.get(row["status"], row["status"]),
        "builder": row["builder"] or "",
        "photo": row["photo"] or "",
        "draftAction": row["draft_action"] or "",
        "draft": row["draft_body"] or "",
        "urgency": row["urgency"] or 0,
        "evidence": evidence(school) if school else (row["detail"] or ""),
        "suggested": suggested_action(row["status"]),
    }


def lifecycle_text(action, row, school):
    name = (school or {}).get("name") or row["school_id"]
    title = row["title"]
    ev = evidence(school) if school else row["detail"]
    prompts = {
        "repair": f"Write a 2-sentence repair request for {name}. Problem: {title}. Evidence: {ev}",
        "budget": f"Write one sentence approving funds for the repair at {name}. Problem: {title}.",
        "assign": f"Write one sentence assigning {BUILDER_NAME} to {name} for this job: {title}.",
        "quote": f"Write a 2-sentence quote from a contractor for {name}. Job: {title}. Evidence: {ev}",
        "done": f"Write one sentence saying the work at {name} is done. Job: {title}.",
        "recheck": f"Write one sentence about a re-check at {name} using this evidence: {ev}",
        "fixed": f"Write one sentence marking {name} fixed. Job: {title}.",
        "tell": f"Write a 2-sentence note telling parents the repair at {name} is done. Job: {title}. Not medical advice.",
    }
    text = xai(
        "You write short plain notes for parents and school staff. No jargon. Do not invent numbers.",
        prompts[action],
        timeout=6,
    )
    if text:
        return text
    fallback = {
        "repair": f"Please fix {name}. {title}. {ev}",
        "budget": f"Approve funds for {name}. The job is: {title}.",
        "assign": f"Assign {BUILDER_NAME} to {name}. The job is: {title}.",
        "quote": f"Quote for {name}: {title}. The work follows the evidence on the card.",
        "done": f"The work at {name} is done. {title}.",
        "recheck": f"Re-check at {name}. Latest readings: {ev}",
        "fixed": f"Mark {name} fixed. {title}. The re-check is in.",
        "tell": f"{name}: the repair is done. {title}. This is not medical advice.",
    }
    return fallback[action]


class ActIn(BaseModel):
    action: str | None = None
    photo: str | None = None
    builder: str | None = None


def load_issue(issue_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM issues WHERE id=?", (issue_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No issue")
    return row


@app.get("/api/lifecycle")
def lifecycle_list():
    with db() as conn:
        rows = conn.execute("SELECT * FROM issues ORDER BY urgency DESC, id ASC").fetchall()
    issues = [public_issue(row) for row in rows]
    demo = issues[0]["schoolId"] if issues else ""
    return {"demoSchoolId": demo, "builderName": BUILDER_NAME, "issues": issues}


@app.post("/api/lifecycle/{issue_id}/draft")
def lifecycle_draft(issue_id: int, body: ActIn):
    action = (body.action or "").strip()
    spec = LIFECYCLE.get(action)
    if not spec:
        raise HTTPException(400, "Unknown step")
    required, draft_status, _approved, refusal = spec
    row = load_issue(issue_id)
    if action == "quote" and row["status"] in ("assigned", "in_progress", "scheduled"):
        required = row["status"]
    if row["status"] == draft_status and row["draft_action"] == action:
        return public_issue(row)
    if row["status"] != required:
        raise HTTPException(409, refusal)
    if action == "done" and body.photo and len(body.photo) > 450000:
        raise HTTPException(400, "That photo is too big.")
    school = find_school(row["school_id"])
    text = lifecycle_text(action, row, school)
    photo = body.photo if action == "done" and body.photo else (row["photo"] or "")
    with db() as conn:
        conn.execute(
            "UPDATE issues SET status=?, draft_action=?, draft_body=?, photo=? WHERE id=?",
            (draft_status, action, text, photo, issue_id),
        )
        row = conn.execute("SELECT * FROM issues WHERE id=?", (issue_id,)).fetchone()
    audit("lifecycle-bot", "draft", f"{action} #{issue_id} {(school or {}).get('name', '')}".strip())
    return public_issue(row)


@app.post("/api/lifecycle/{issue_id}/approve")
def lifecycle_approve(issue_id: int):
    row = load_issue(issue_id)
    nxt = DRAFT_NEXT.get(row["status"])
    if not nxt:
        raise HTTPException(409, "Nothing is waiting for approval.")
    builder = row["builder"] or ""
    if row["draft_action"] == "assign":
        builder = BUILDER_NAME
    with db() as conn:
        conn.execute(
            "UPDATE issues SET status=?, builder=?, draft_action='' WHERE id=?",
            (nxt, builder, issue_id),
        )
        row = conn.execute("SELECT * FROM issues WHERE id=?", (issue_id,)).fetchone()
    school = find_school(row["school_id"])
    audit("human", "approve", f"{row['status']} #{issue_id} {(school or {}).get('name', '')}".strip())
    return public_issue(row)


SEED_BUILDERS = DATA / "seed_builders.json"


REQUEST_TRADES = {
    "cooling_repair": "HVAC/cooling",
    "ventilation_fix": "HVAC/ventilation & air balancing",
    "reinspection": "mechanical/IAQ inspector or test & balance firm",
    "water_fix": "plumbing / certified lab",
    "asthma_triggers": "IAQ / pest / mold remediation",
    "heating_repair": "boiler/HVAC",
}
SEED_REQUEST_TYPES = {"cooling_repair", "ventilation_fix"}
HVAC_SEED_TYPES = {"cooling_repair", "ventilation_fix", "heating_repair", "reinspection"}
EXAMPLE_SEED_TYPES = {"water_fix", "asthma_triggers"}


class RepairIn(BaseModel):
    school_code: str
    issue: str
    evidence: str | None = None
    request_type: str | None = None
    trade: str | None = None


class BuilderLetter(BaseModel):
    to: str | None = ""
    subject: str | None = ""
    body: str | None = ""


class RouterBuilder(BaseModel):
    name: str
    trade: str | None = ""
    why: str | None = ""
    website: str | None = ""
    phone: str | None = ""
    email: str | None = ""
    source_url: str | None = ""
    letter: BuilderLetter | None = None


class BuildersIn(BaseModel):
    builders: list[RouterBuilder]
    researched_by: str | None = ""


class SendLetter(BaseModel):
    letter: BuilderLetter | None = None


def clean_builder(item, status="ready"):
    letter = item.letter if hasattr(item, "letter") else None
    if isinstance(item, dict):
        raw = item.get("letter") or {}
        letter_out = {"to": raw.get("to") or "", "subject": raw.get("subject") or "", "body": raw.get("body") or ""}
        name = item.get("name") or ""
        return {
            "name": name,
            "trade": item.get("trade") or "",
            "why": item.get("why") or "",
            "website": item.get("website") or "",
            "phone": item.get("phone") or "",
            "email": item.get("email") or "",
            "source_url": item.get("source_url") or "",
            "letter": letter_out,
            "status": item.get("status") or status,
        }
    packed = letter or BuilderLetter()
    return {
        "name": item.name.strip(),
        "trade": (item.trade or "").strip(),
        "why": (item.why or "").strip(),
        "website": (item.website or "").strip(),
        "phone": (item.phone or "").strip(),
        "email": (item.email or "").strip(),
        "source_url": (item.source_url or "").strip(),
        "letter": {"to": packed.to or "", "subject": packed.subject or "", "body": packed.body or ""},
        "status": status,
    }


def read_seed_builders():
    if not SEED_BUILDERS.exists():
        return None
    try:
        data = json.loads(SEED_BUILDERS.read_text())
    except (OSError, json.JSONDecodeError):
        return None
    if isinstance(data, dict):
        builders = data.get("builders") or []
        school_code = data.get("school_code") or ""
        researched_by = data.get("researched_by") or ""
    elif isinstance(data, list):
        builders = data
        school_code = ""
        researched_by = ""
    else:
        return None
    cleaned = []
    for item in builders:
        if isinstance(item, dict) and (item.get("name") or "").strip():
            cleaned.append(clean_builder(item))
    if not cleaned:
        return None
    return {"school_code": school_code, "builders": cleaned[:3], "researched_by": kindred_credit(researched_by)}


def public_repair(row):
    try:
        builders = json.loads(row["builders"] or "[]")
    except json.JSONDecodeError:
        builders = []
    school = find_school(row["school_code"])
    return {
        "id": row["id"],
        "ts": row["ts"],
        "school_code": row["school_code"],
        "school_name": (school or {}).get("name") or "",
        "issue": row["issue"],
        "evidence": row["evidence"] or "",
        "status": row["status"],
        "request_type": row["request_type"] or "",
        "trade": row["trade"] or "",
        "builders": builders,
        "researched_by": kindred_credit(row["researched_by"] or ""),
        "builder_source": field(row, "builder_source", ""),
    }


def kindred_credit(value):
    text = (value or "").strip()
    if not text or "grok" in text.lower() or "spacexai" in text.lower():
        return "Kindred AI Bot"
    return text


def public_copy(text):
    value = text or ""
    value = re.sub(r"(?i)simulated reply \(demo\)", "", value)
    value = re.sub(r"(?i)\bsent \(simulated\)", "Sent", value)
    value = re.sub(r"(?i)\bdemo reply\b", "", value)
    value = re.sub(r"(?i)intended recipient:[^\n]*", "", value)
    value = re.sub(r"(?i)\bgrok\s*bot\b", "Kindred AI Bot", value)
    value = re.sub(r"(?i)\bgrok\b", "Kindred AI Bot", value)
    value = re.sub(r"(?i)spacexai", "Kindred AI Bot", value)
    value = re.sub(r"(?i)\bsimulated\b", "sample", value)
    return re.sub(r"[ ]{2,}", " ", value).strip()


def public_delivery(value):
    raw = (value or "").strip().lower()
    if raw == "sent":
        return "sent"
    if not raw:
        return ""
    return "recorded"


def example_seed_builders(school_code, issue, evidence_text, request_type):
    school = find_school(school_code) or {}
    school_name = school.get("name") or school_code
    address = (school.get("address") or "").strip()
    evidence_line = (evidence_text or "").strip() or issue
    note = "example – verify before sending"
    if request_type == "water_fix":
        firms = [
            ("Example Plumbing Co.", "licensed MA plumber", "A stand-in for a licensed Massachusetts plumber."),
            ("Example Water Lab", "water testing lab", "A stand-in for a certified drinking-water lab."),
        ]
    else:
        firms = [
            ("Example IAQ Remediation", "IAQ / asthma-trigger remediation", "A stand-in for indoor-air, mold, and pest cleanup."),
            ("Example Trigger Cleanup", "IAQ / asthma-trigger remediation", "A stand-in for asthma-trigger remediation."),
        ]
    out = []
    for name, trade, why in firms:
        out.append({
            "name": name,
            "trade": trade,
            "why": note + ". " + why,
            "website": "",
            "phone": "",
            "email": "",
            "source_url": "",
            "status": "ready",
            "letter": {
                "to": "",
                "subject": f"Request for a quote — {issue} at {school_name}",
                "body": (
                    f"{school_name}\n{address}\n\nDear {name},\n\n"
                    f"{note}. We are asking for a quote for {issue} at {school_name}.\n\n"
                    f"{evidence_line}\n\nSincerely,\n{school_name}"
                ),
            },
        })
    return out


def templated_seed_builders(school_code, issue, evidence_text):
    seed = read_seed_builders()
    if not seed:
        return []
    school = find_school(school_code) or {}
    school_name = school.get("name") or school_code
    address = (school.get("address") or "").strip()
    where = school_name + (", " + address if address else "")
    evidence_line = (evidence_text or "").strip() or (issue or "The school needs HVAC help.")
    out = []
    for item in seed["builders"][:3]:
        copy = dict(item)
        dear = (copy.get("name") or "Contractor").split("(")[0].strip().rstrip(",") or "Contractor"
        copy["letter"] = {
            "to": copy.get("email") or (copy.get("letter") or {}).get("to") or "",
            "subject": f"Request for site visit and quote — {issue} at {school_name}",
            "body": (
                f"{school_name}\n{address}\n\n"
                f"Dear {dear},\n\n"
                f"We request a site visit and written quote for {issue} at {where}.\n\n"
                f"{evidence_line}\n\n"
                "Please contact us to schedule a site visit and provide a quote.\n\n"
                f"Sincerely,\n{school_name}"
            ),
        }
        copy["status"] = "ready"
        out.append(copy)
    return out


def repair_webhook(body):
    post_bot_webhook({
        "event": "repair_request",
        "id": body["id"],
        "ts": body["ts"],
        "school_code": body["school_code"],
        "school_name": body["school_name"],
        "issue": body["issue"],
        "evidence": body["evidence"],
        "request_type": body.get("request_type") or "",
        "trade": body.get("trade") or "",
        "status": body["status"],
    })


def insert_repair(school_code, issue, evidence, builders=None, researched_by="", status="researching", request_type="", trade=""):
    stored = json.dumps(builders or [])
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO repair_requests
               (ts, school_code, issue, evidence, status, builders, researched_by, request_type, trade)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            (iso_now(), school_code, issue, evidence or "", status, stored, researched_by, request_type, trade),
        )
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (cur.lastrowid,)).fetchone()
    return public_repair(row)


def seed_repair_request():
    seed = read_seed_builders()
    if not seed:
        return
    code = seed["school_code"] or "BPS-107"
    packed = json.dumps(seed["builders"])
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM repair_requests WHERE school_code=? AND status!='sent' ORDER BY id DESC",
            (code,),
        ).fetchall()
        for row in rows:
            rtype = row["request_type"] or ""
            if rtype and rtype not in SEED_REQUEST_TYPES:
                continue
            try:
                current = json.loads(row["builders"] or "[]")
            except json.JSONDecodeError:
                current = []
            if current and rtype in SEED_REQUEST_TYPES:
                return
            if current:
                continue
            kind = rtype or "cooling_repair"
            conn.execute(
                """UPDATE repair_requests
                   SET status='builders_ready', builders=?, researched_by=?, request_type=?, trade=?
                   WHERE id=?""",
                (packed, seed["researched_by"], kind, REQUEST_TRADES[kind], row["id"]),
            )
            audit("monitor", "seed-builders", f"Loaded {len(seed['builders'])} builders onto request #{row['id']}.")
            return
    school = find_school(code)
    issue = "Too hot in class today"
    insert_repair(
        code, issue, evidence(school) if school else "", seed["builders"], seed["researched_by"],
        "builders_ready", "cooling_repair", REQUEST_TRADES["cooling_repair"],
    )
    audit("monitor", "seed-builders", f"Loaded {len(seed['builders'])} builders for {code}.")


def mark_lifecycle_requested(school_code):
    with db() as conn:
        row = conn.execute(
            "SELECT id FROM issues WHERE school_id=? AND status='open' ORDER BY id LIMIT 1",
            (school_code,),
        ).fetchone()
        if not row:
            return
        conn.execute("UPDATE issues SET status='repair_requested' WHERE id=?", (row["id"],))


@app.post("/api/repair-requests")
def create_repair_request(body: RepairIn):
    code = require_school(body.school_code)
    issue = clean_text(body.issue, 2000, "The issue")
    if not issue:
        raise HTTPException(400, "Describe the problem in a sentence.")
    evidence_text = clean_text(body.evidence or "", 4000, "The evidence")
    request_type = clean_text(body.request_type or "", 40, "The request type") or "general"
    if request_type != "general" and request_type not in REQUEST_TRADES:
        raise HTTPException(400, "Unknown request_type")
    trade = clean_text(body.trade or "", 80, "The trade") or REQUEST_TRADES.get(request_type, "General")
    saved = insert_repair(code, issue, evidence_text, request_type=request_type, trade=trade)
    audit("repair", saved["status"], f"#{saved['id']} {code} {issue}")
    repair_webhook(saved)
    schedule_builder_fallback(saved["id"])
    return saved


def attach_seed_builders(request_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
    if not row:
        return None
    if (row["status"] or "") != "researching" or (row["builders"] or "[]") not in ("[]", ""):
        return public_repair(row)
    request_type = row["request_type"] or "general"
    if request_type in EXAMPLE_SEED_TYPES:
        builders = example_seed_builders(row["school_code"], row["issue"], row["evidence"] or "", request_type)
        source = "example"
    else:
        builders = templated_seed_builders(row["school_code"], row["issue"], row["evidence"] or "")
        source = "seed"
    if not builders:
        return None
    with db() as conn:
        conn.execute(
            """UPDATE repair_requests
               SET status='builders_ready', builders=?, researched_by=?, builder_source=?,
                   request_type=?, trade=?
               WHERE id=? AND status='researching'""",
            (
                json.dumps(builders),
                "Kindred AI Bot",
                source,
                request_type,
                row["trade"] or REQUEST_TRADES.get(request_type, "General"),
                request_id,
            ),
        )
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
    audit("monitor", "seed-builders", f"#{request_id} fallback {source}")
    return public_repair(row)


def schedule_builder_fallback(request_id):
    delay = float(os.environ.get("WEBHOOK_FALLBACK_SECONDS") or "8")
    enqueue_job("builder_fallback", request_id, delay)


@app.get("/api/repair-requests")
def list_repair_requests():
    with db() as conn:
        rows = conn.execute("SELECT * FROM repair_requests ORDER BY id DESC").fetchall()
    return {"requests": [public_repair(row) for row in rows]}


@app.get("/api/repair-requests/{request_id}")
def get_repair_request(request_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No repair request")
    return public_repair(row)


CARE_ACTIONS = {
    "air_check": ("New air check", "the principal and facilities"),
    "records": ("Records request", "the Boston Public Schools records office"),
    "committee": ("School Committee comment", "the Boston School Committee"),
    "inspection": ("Inspection request", "BPS Facilities"),
    "sensor": ("CO2 sensor request", "BPS Facilities"),
    "tell": ("Note to parents", "families at this school"),
    "quote": ("Quote", "the school"),
}


class CareIn(BaseModel):
    school_code: str
    action: str
    role: str | None = "parent"


class CareSend(BaseModel):
    draft: str | None = ""
    subject: str | None = ""


def clock_now():
    return iso_now()


def care_letter(action, school, evidence_text, role):
    title, recipient = CARE_ACTIONS[action]
    name = (school or {}).get("name") or "the school"
    address = (school or {}).get("address") or ""
    who = "parent" if role == "parent" else "school admin"
    body = (
        f"{name}\n{address}\n\n"
        f"Hello,\n\n"
        f"This is a {title.lower()} for {name}. Please send it to {recipient}.\n\n"
        f"{(evidence_text or '').strip() or 'The school file shows this needs a person.'}\n\n"
        f"A person at the school approves this before it goes out. Nothing here is medical advice.\n\n"
        f"Sincerely,\nA {who} at {name}"
    )
    return title, recipient, body


def public_care(row):
    try:
        times = json.loads(row["step_times"] or "{}")
    except json.JSONDecodeError:
        times = {}
    school = find_school(row["school_code"])
    try:
        thread = json.loads(row["thread"] or "[]")
    except (json.JSONDecodeError, KeyError, IndexError):
        thread = []
    if not isinstance(thread, list):
        thread = []
    return {
        "id": row["id"],
        "ts": row["ts"],
        "role": row["role"] or "",
        "school_code": row["school_code"],
        "school_name": (school or {}).get("name") or row["school_code"],
        "action": row["action"] or "",
        "title": row["title"] or "",
        "recipient": row["recipient"] or "",
        "draft": row["draft"] or "",
        "status": row["status"] or "",
        "step_times": times,
        "urgency": row["urgency"] or 0,
        "approved": bool(row["approved"]),
        "builder": row["builder"] or "",
        "quote": row["quote"] or "",
        "note": row["note"] or "",
        "thread": [
            dict(item, text=public_copy(item.get("text") or "")) if isinstance(item, dict) else item
            for item in thread
        ],
        "delivery": public_delivery(row["delivery"] or ""),
        "intended": row["intended"] or "",
        "quote_amount": field(row, "quote_amount", ""),
        "quote_date": field(row, "quote_date", ""),
        "quote_note": field(row, "quote_note", ""),
        "quote_status": field(row, "quote_status", ""),
        "actions": care_actions(row),
    }


def field(row, name, default=""):
    try:
        value = row[name]
    except (KeyError, IndexError):
        return default
    return default if value is None else value


def insert_care(role, school_code, action, title, recipient, draft, status, times, urgency=40, approved=0, builder="", quote="", note=""):
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO care_requests
               (ts, role, school_code, action, title, recipient, draft, status, step_times, urgency, approved, builder, quote, note)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (iso_now(), role, school_code, action, title, recipient, draft, status, json.dumps(times), urgency, approved, builder, quote, note),
        )
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (cur.lastrowid,)).fetchone()
    return public_care(row)


def seed_care():
    with db() as conn:
        count = conn.execute("SELECT COUNT(*) AS n FROM care_requests").fetchone()["n"]
    if count:
        return
    school = find_school("BPS-107") or (CATALOG["boston"][0] if CATALOG.get("boston") else None)
    if not school:
        return
    code = school["id"]
    ev = evidence(school)
    samples = [
        ("parent", "records", "sent", 55, 0, "", "Records request is with the district."),
        ("parent", "air_check", "responded", 80, 1, "", "Facilities replied to your air-check request."),
        ("school", "inspection", "in_progress", 90, 0, "", ""),
        ("school", "tell", "done", 30, 1, "Rivera HVAC", "Room 204 is back to normal."),
    ]
    order = ["in_progress", "sent", "responded", "done"]
    for role, action, status, urgency, approved, builder, note in samples:
        title, recipient, draft = care_letter(action, school, ev, role)
        at = order.index(status)
        times = {step: clock_now() for step in order[: at + 1]}
        insert_care(role, code, action, title, recipient, draft, status, times, urgency, approved, builder, "", note)
    audit("monitor", "seed-care", f"Seeded demo requests for {code}.")


@app.get("/api/care")
def list_care():
    with db() as conn:
        rows = conn.execute("SELECT * FROM care_requests ORDER BY urgency DESC, id DESC").fetchall()
    return {"requests": [public_care(row) for row in rows]}


@app.post("/api/care")
def create_care(body: CareIn):
    action = clean_text(body.action, 40, "The request")
    if action not in CARE_ACTIONS:
        raise HTTPException(400, "Choose one of the requests on the card.")
    code = require_school(body.school_code)
    role = care_role(body.role if body.role else "")
    school = find_school(code)
    title, recipient, draft = care_letter(action, school, evidence(school) if school else "", role)
    try:
        urgency = int((school or {}).get("score") or 40)
    except (TypeError, ValueError):
        urgency = 40
    saved = insert_care(role, code, action, title, recipient, draft, "drafting", {"drafting": clock_now()}, urgency)
    audit("human", "care", f"#{saved['id']} {code} {action}")
    who = "parent" if role == "parent" else "school" if role == "school" else role
    target = "school" if role == "parent" else "admin"
    saved["message"] = insert_message(
        str(saved["id"]), who, target, code,
        f"{title} — {saved['school_name']}", draft, "draft", 0, 1,
    )
    return saved


@app.post("/api/care/{request_id}/send")
def send_care(request_id: int, body: CareSend | None = None):
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (request_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No request")
        if (row["status"] or "") != "drafting":
            return public_care(row)
        draft = clean_text((body.draft if body else None) or row["draft"] or "", 4000, "The letter")
        subject = clean_text((body.subject if body else None) or "", 200, "The subject")
        role_label = "parent" if (row["role"] or "") == "parent" else "school admin"
        school = find_school(row["school_code"])
        school_name = (school or {}).get("name") or row["school_code"]
        try:
            mailed = mailer.deliver(row["title"] or "Request", role_label, school_name, row["recipient"] or "", draft, request_id)
        except Exception:
            raise HTTPException(503, "The letter could not be prepared. Nothing was marked sent.")
        try:
            times = json.loads(row["step_times"] or "{}")
        except json.JSONDecodeError:
            times = {}
        times["sent"] = clock_now()
        try:
            thread = json.loads(row["thread"] or "[]")
        except json.JSONDecodeError:
            thread = []
        if not isinstance(thread, list):
            thread = []
        thread.append({"from": "Kindred AI School", "at": times["sent"], "text": public_copy(draft)})
        cur = conn.execute(
            """UPDATE care_requests
               SET status='sent', draft=?, step_times=?, thread=?, delivery=?, intended=?
               WHERE id=? AND status='drafting'""",
            (draft, json.dumps(times), json.dumps(thread), public_delivery(mailed["delivery"]), mailed["intended"], request_id),
        )
        if cur.rowcount != 1:
            return public_care(row)
        role = row["role"] if (row["role"] or "") in ("parent", "school", "builder", "admin") else "parent"
        title = status_sentence(school_name, row["title"] or "This request", "sent")
        audit(role, "sent", f"#{request_id} {title}", conn=conn)
        add_notification(role, row["school_code"], None, title, title, conn=conn)
        if role != "admin":
            add_notification("admin", row["school_code"], None, title, title, conn=conn)
        if mailer.send_mode() != "live":
            enqueue_job("care_reply", request_id, float(os.environ.get("CARE_REPLY_SECONDS") or "10"), conn=conn)
        mark_id = None
        message = conn.execute(
            "SELECT id, status, subject FROM messages WHERE request_id=? ORDER BY version DESC, id DESC LIMIT 1",
            (str(request_id),),
        ).fetchone()
        if message and message["status"] == "draft":
            conn.execute(
                "UPDATE messages SET status='sent', subject=?, body=?, updated_at=? WHERE id=? AND status='draft'",
                (subject or message["subject"], draft, iso_now(), message["id"]),
            )
            mark_id = message["id"]
    saved = public_care(load_care(request_id))
    if mark_id:
        saved["message"] = latest_message(str(request_id))
    return saved


def reply_line(action):
    if action == "air_check":
        return "Facilities replied to your air-check request"
    labels = {
        "records": "records",
        "committee": "School Committee",
        "inspection": "inspection",
        "sensor": "sensor",
        "tell": "parent note",
        "quote": "quote",
    }
    return "Facilities replied to your " + labels.get(action, "request") + " request"


def insert_message(request_id, from_role, to_role, to_school_id, subject, body, status="draft", simulated=0, version=1):
    stamp = iso_now()
    with db() as conn:
        cur = conn.execute(
            """INSERT INTO messages
               (request_id, from_role, to_role, to_school_id, subject, body, status, simulated, version, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (str(request_id or ""), from_role, to_role, to_school_id or "", subject or "", body or "", status, int(simulated), version, stamp, stamp),
        )
        row = conn.execute("SELECT * FROM messages WHERE id=?", (cur.lastrowid,)).fetchone()
    return public_message(row)


def public_message(row):
    if not row:
        return None
    return {
        "id": row["id"],
        "request_id": row["request_id"] or "",
        "from_role": row["from_role"] or "",
        "to_role": row["to_role"] or "",
        "to_school_id": row["to_school_id"] or "",
        "subject": row["subject"] or "",
        "body": row["body"] or "",
        "status": row["status"] or "draft",
        "version": row["version"] or 1,
        "created_at": row["created_at"] or "",
        "updated_at": row["updated_at"] or "",
    }


def latest_message(request_id):
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM messages WHERE request_id=? ORDER BY version DESC, id DESC LIMIT 1",
            (str(request_id),),
        ).fetchone()
    return public_message(row)


def mark_message_sent(request_id, subject, body):
    current = latest_message(request_id)
    if not current:
        return None
    if current["status"] != "draft":
        return current
    stamp = iso_now()
    with db() as conn:
        conn.execute(
            "UPDATE messages SET status='sent', subject=?, body=?, updated_at=? WHERE id=?",
            (subject or current["subject"], body or current["body"], stamp, current["id"]),
        )
        row = conn.execute("SELECT * FROM messages WHERE id=?", (current["id"],)).fetchone()
    return public_message(row)


def add_notification(role, scope_id, message_id, title, preview, conn=None):
    statement = """INSERT INTO notifications (role, scope_id, message_id, title, preview, read, created_at)
               VALUES (?,?,?,?,?,0,?)"""
    params = (role, scope_id or "", message_id, title, (preview or "")[:140], iso_now())
    if conn is not None:
        conn.execute(statement, params)
        return
    with db() as own:
        own.execute(statement, params)


def notify_roles_for_reply(sent_row, reply):
    school_id = sent_row["to_school_id"] or "BPS-107"
    school = find_school(school_id)
    school_name = (school or {}).get("name") or "Hernandez, Rafael K-8"
    add_notification(sent_row["from_role"], school_id, reply["id"], f"{school_name} replied to your request", reply["body"])
    add_notification("admin", school_id, sent_row["id"], "Inbox: " + (sent_row["subject"] or "A request"), sent_row["body"])
    if sent_row["from_role"] == "parent":
        add_notification("school", school_id, sent_row["id"], "A parent request came in", sent_row["body"])


def seed_inbox():
    with db() as conn:
        count = conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"]
    if count:
        return
    hern = "BPS-107"
    burke = "BPS-106"
    seeds = [
        ("seed-air", "school", "parent", hern, "Reply: air check at Hernandez K-8",
         "We checked the classrooms you asked about. The hot rooms are on the facilities list. This is not medical advice.",
         "replied", 1, "parent", hern, "The school replied to an air-check request"),
        ("seed-records", "school", "parent", hern, "Records request received",
         "Boston Public Schools received the records request for Hernandez K-8 and will send what is public.",
         "sent", 1, "parent", hern, "A records request was received"),
        ("seed-parent-in", "parent", "school", hern, "A parent asked about classroom heat",
         "A parent at Hernandez K-8 asked for a cooling repair. Kindred AI Bot drafted the note.",
         "sent", 1, "school", hern, "A parent request came in"),
        ("seed-district", "admin", "school", hern, "District acknowledged the repair ask",
         "The district received the repair request for Hernandez K-8 and put it in the queue.",
         "sent", 1, "school", hern, "The district acknowledged the repair ask"),
        ("seed-admin-parent", "parent", "admin", hern, "Parent request for Hernandez K-8",
         "A parent sent an air-check request for Hernandez K-8.",
         "sent", 1, "admin", hern, "Inbox from a parent"),
        ("seed-admin-school", "school", "admin", hern, "School repair ask for Hernandez K-8",
         "Hernandez K-8 asked the district for a ventilation fix.",
         "sent", 1, "admin", hern, "Inbox from a school admin"),
        ("seed-admin-quote", "builder", "admin", burke, "Quote from a builder for Burke High",
         "A builder sent a quote for ventilation at Burke High.",
         "sent", 1, "admin", burke, "Inbox: a builder quote"),
        ("seed-job", "school", "builder", hern, "New job request at Hernandez K-8",
         "Cooling repair at Hernandez K-8 is ready for a quote. Drafted by Kindred AI Bot.",
         "sent", 1, "builder", hern, "A new job request"),
        ("seed-recheck", "admin", "builder", burke, "Quote accepted, re-check requested",
         "The quote for Burke High was accepted. Please request a re-check when the work is done.",
         "replied", 1, "builder", burke, "A quote was accepted and a re-check was requested"),
    ]
    for request_id, from_role, to_role, school_id, subject, body, status, simulated, note_role, scope, title in seeds:
        message = insert_message(request_id, from_role, to_role, school_id, subject, body, status, simulated, 1)
        add_notification(note_role, scope, message["id"], title, body)


def add_notice(text, request_id=None):
    with db() as conn:
        conn.execute(
            "INSERT INTO notices (ts, audience, text, request_id, seen) VALUES (?,?,?,?,0)",
            (iso_now(), "all", text, request_id),
        )


def reply_care(request_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (request_id,)).fetchone()
    if not row or row["status"] != "sent":
        return None
    school = find_school(row["school_code"])
    school_name = (school or {}).get("name") or row["school_code"]
    reply_line = status_sentence(school_name, row["title"] or "this request", "responded")
    saved = transition_care(request_id, "responded", "system", reply_line)
    who = row["recipient"] or "the recipient"
    note = (
        f"Thank you. We received the {(row['title'] or 'request').lower()} "
        "and will follow up shortly."
    )
    with db() as conn:
        current = conn.execute("SELECT thread, step_times FROM care_requests WHERE id=?", (request_id,)).fetchone()
        try:
            thread = json.loads(current["thread"] or "[]")
        except (TypeError, json.JSONDecodeError):
            thread = []
        if not isinstance(thread, list):
            thread = []
        try:
            times = json.loads(current["step_times"] or "{}")
        except (TypeError, json.JSONDecodeError):
            times = {}
        thread.append({"from": who, "at": times.get("responded") or clock_now(), "text": note})
        conn.execute("UPDATE care_requests SET thread=? WHERE id=?", (json.dumps(thread), request_id))
    add_notice(reply_line, request_id)
    sent = latest_message(str(request_id))
    if sent and sent["status"] == "sent":
        simulate_message_reply(sent["id"], notify=False)
    return public_care(load_care(request_id)) if saved else None


def request_id_from_address(value):
    import re
    match = re.search(r"(?:req-|\+)(\d+)@", value or "", re.I)
    return int(match.group(1)) if match else None


def strip_quoted(text):
    kept = []
    for line in (text or "").splitlines():
        stripped = line.strip()
        if stripped.startswith(">"):
            break
        lower = stripped.lower()
        if lower.startswith("on ") and lower.endswith("wrote:"):
            break
        kept.append(line)
    return "\n".join(kept).strip()


def bearer_ok(authorization):
    expected = (os.environ.get("BOT_TOKEN") or "").strip()
    scheme, _, rest = (authorization or "").partition(" ")
    given = rest.strip() if scheme.lower() == "bearer" else ""
    return secret_match(given, expected)


def signature_ok(header, raw):
    secret = (os.environ.get("BOT_WEBHOOK_SECRET") or "").strip()
    if not header or not secret:
        return False
    parts = {}
    for piece in header.split(","):
        if "=" not in piece:
            continue
        key, value = piece.split("=", 1)
        parts[key.strip()] = value.strip()
    stamp = parts.get("t") or ""
    given = parts.get("v1") or ""
    digest = hmac.new(secret.encode("utf-8"), stamp.encode("utf-8") + b"." + raw, hashlib.sha256).hexdigest()
    return secret_match(given, digest)


def schedule_care_reply(request_id):
    delay = float(os.environ.get("CARE_REPLY_SECONDS") or "10")
    enqueue_job("care_reply", request_id, delay)


def seed_notices():
    with db() as conn:
        count = conn.execute("SELECT COUNT(*) AS n FROM notices").fetchone()["n"]
    if count:
        return
    for text in (
        "Room 204 is back to normal",
        "Facilities received the records request for Hernandez K-8",
        "A repair at Hernandez K-8 is ready for a quote",
    ):
        add_notice(text)
    audit("monitor", "seed-notices", "Seeded demo notifications.")


@app.get("/api/notices")
def list_notices():
    with db() as conn:
        rows = conn.execute("SELECT * FROM notices ORDER BY id DESC LIMIT 20").fetchall()
    return {"notices": [{"id": r["id"], "ts": r["ts"], "text": r["text"], "request_id": r["request_id"], "seen": bool(r["seen"])} for r in rows]}


class MessageIn(BaseModel):
    from_role: str | None = "parent"
    to_role: str | None = "school"
    to_school_id: str | None = ""
    subject: str | None = ""
    body: str | None = ""
    request_id: str | None = ""


class MessageEdit(BaseModel):
    subject: str | None = None
    body: str | None = None


def load_message(message_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM messages WHERE id=?", (message_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No message")
    return row


@app.get("/api/inbox")
def get_inbox(role: str = "parent", schools: str = ""):
    wanted = [part.strip() for part in (schools or "").split(",") if part.strip()]
    if role in ("parent", "school") and not wanted:
        wanted = ["BPS-107"]
    if role == "builder" and not wanted:
        wanted = ["BPS-107", "BPS-106"]
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM notifications WHERE role=? ORDER BY id DESC",
            (role,),
        ).fetchall()
    items = []
    for row in rows:
        if role != "admin" and wanted and row["scope_id"] and row["scope_id"] not in wanted:
            continue
        items.append({
            "id": row["id"],
            "role": row["role"],
            "scope_id": row["scope_id"] or "",
            "message_id": row["message_id"],
            "title": public_copy(row["title"] or ""),
            "preview": public_copy(row["preview"] or ""),
            "read": bool(row["read"]),
            "created_at": row["created_at"] or "",
        })
    return {"notifications": items[:12]}


@app.get("/api/messages/{message_id}")
def get_message(message_id: int):
    return public_message(load_message(message_id))


@app.post("/api/messages")
def create_message(body: MessageIn):
    return insert_message(
        clean_text(body.request_id or "", 40, "The request"),
        clean_text(body.from_role or "parent", 20, "The sender"),
        clean_text(body.to_role or "school", 20, "The recipient"),
        require_school(body.to_school_id or "BPS-107"),
        clean_text(body.subject or "", 200, "The subject"),
        clean_text(body.body or "", 4000, "The letter"),
        "draft", 0, 1,
    )


@app.post("/api/messages/{message_id}")
def edit_message(message_id: int, body: MessageEdit):
    row = load_message(message_id)
    if row["status"] != "draft":
        raise HTTPException(409, "Sent messages are read-only. Use Edit & resend.")
    subject = clean_text(row["subject"] if body.subject is None else body.subject, 200, "The subject")
    text = clean_text(row["body"] if body.body is None else body.body, 4000, "The letter")
    stamp = iso_now()
    with db() as conn:
        conn.execute(
            "UPDATE messages SET subject=?, body=?, updated_at=? WHERE id=?",
            (subject, text, stamp, message_id),
        )
    return public_message(load_message(message_id))


@app.post("/api/messages/{message_id}/send")
def send_message(message_id: int, body: MessageEdit | None = None):
    row = load_message(message_id)
    if row["status"] != "draft":
        return public_message(row)
    subject = clean_text(row["subject"] if not body or body.subject is None else body.subject, 200, "The subject")
    text = clean_text(row["body"] if not body or body.body is None else body.body, 4000, "The letter")
    stamp = iso_now()
    with db() as conn:
        cur = conn.execute(
            "UPDATE messages SET status='sent', subject=?, body=?, updated_at=? WHERE id=? AND status='draft'",
            (subject or "", text or "", stamp, message_id),
        )
        claimed = cur.rowcount == 1
    if not claimed:
        return public_message(load_message(message_id))
    if mailer.send_mode() != "live":
        delay = float(os.environ.get("CARE_REPLY_SECONDS") or "10")
        enqueue_job("message_reply", message_id, delay)
    return public_message(load_message(message_id))


def simulate_message_reply(message_id, notify=True):
    sent = public_message(load_message(message_id))
    if not sent or sent["status"] == "draft":
        return None
    with db() as conn:
        existing = conn.execute(
            """SELECT id FROM messages
               WHERE request_id=? AND status='replied' AND subject=?
               ORDER BY id DESC LIMIT 1""",
            (sent["request_id"], "Re: " + (sent["subject"] or "your request")),
        ).fetchone()
    if existing:
        return public_message(load_message(existing["id"]))
    reply = insert_message(
        sent["request_id"], sent["to_role"] or "school", sent["from_role"] or "parent",
        sent["to_school_id"] or "BPS-107", "Re: " + (sent["subject"] or "your request"),
        "Thank you. We received this and will follow up shortly.",
        "replied", 1, (sent["version"] or 1),
    )
    if notify:
        notify_roles_for_reply(sent, reply)
    return reply


@app.post("/api/messages/{message_id}/resend")
def resend_message(message_id: int):
    row = load_message(message_id)
    next_version = (row["version"] or 1) + 1
    with db() as conn:
        existing = conn.execute(
            """SELECT * FROM messages
               WHERE request_id=? AND status='draft' AND version=?
               ORDER BY id DESC LIMIT 1""",
            (row["request_id"], next_version),
        ).fetchone()
        if existing:
            return public_message(existing)
        cur = conn.execute(
            """INSERT INTO messages
               (request_id, from_role, to_role, to_school_id, subject, body, status, simulated, version, created_at, updated_at)
               SELECT ?,?,?,?,?,?,?,?,?,?,?
               WHERE NOT EXISTS (
                 SELECT 1 FROM messages WHERE request_id=? AND status='draft' AND version=?
               )""",
            (
                row["request_id"], row["from_role"], row["to_role"], row["to_school_id"],
                row["subject"] or "", row["body"] or "", "draft", 0, next_version, iso_now(), iso_now(),
                row["request_id"], next_version,
            ),
        )
        if cur.rowcount != 1:
            existing = conn.execute(
                """SELECT * FROM messages
                   WHERE request_id=? AND status='draft' AND version=?
                   ORDER BY id DESC LIMIT 1""",
                (row["request_id"], next_version),
            ).fetchone()
            return public_message(existing)
        saved = conn.execute("SELECT * FROM messages WHERE id=?", (cur.lastrowid,)).fetchone()
    return public_message(saved)


@app.post("/api/notifications/{notice_id}/read")
def read_notification(notice_id: int):
    with db() as conn:
        conn.execute("UPDATE notifications SET read=1 WHERE id=?", (notice_id,))
        row = conn.execute("SELECT * FROM notifications WHERE id=?", (notice_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No notification")
    return {"id": row["id"], "read": True, "message_id": row["message_id"]}


@app.post("/api/inbound/email")
async def inbound_email(request: Request, authorization: str | None = Header(default=None), x_kindred_signature: str | None = Header(default=None)):
    raw = await request.body()
    if not (bearer_ok(authorization) or signature_ok(x_kindred_signature, raw)):
        raise HTTPException(401, "Unauthorized")
    try:
        body = json.loads(raw.decode("utf-8") or "{}")
    except json.JSONDecodeError:
        raise HTTPException(400, "JSON body required")
    request_id = request_id_from_address(body.get("to") or "")
    if not request_id:
        raise HTTPException(400, "No request id in the To address")
    row = load_care(request_id)
    text = strip_quoted(body.get("text") or "")
    if not text:
        raise HTTPException(400, "text is required")
    try:
        thread = json.loads(row["thread"] or "[]")
    except json.JSONDecodeError:
        thread = []
    if not isinstance(thread, list):
        thread = []
    try:
        times = json.loads(row["step_times"] or "{}")
    except json.JSONDecodeError:
        times = {}
    times["responded"] = clock_now()
    thread.append({"from": (body.get("from") or "reply").strip(), "at": times["responded"], "text": text})
    with db() as conn:
        conn.execute(
            "UPDATE care_requests SET status='responded', step_times=?, thread=? WHERE id=?",
            (json.dumps(times), json.dumps(thread), request_id),
        )
    school = find_school(row["school_code"])
    school_name = (school or {}).get("name") or row["school_code"]
    add_notice(f"{school_name} replied to your request", request_id)
    return public_care(load_care(request_id))


@app.post("/api/notices/seen")
def see_notices():
    with db() as conn:
        conn.execute("UPDATE notices SET seen=1 WHERE seen=0")
    return list_notices()


def load_care(request_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (request_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No request")
    return row


CARE_TRANSITIONS = {
    "drafting": {"sent": {"parent", "school", "admin", "builder"}, "assigned": {"admin"}, "done": {"admin"}},
    "sent": {"responded": {"admin", "system"}, "assigned": {"admin"}, "done": {"admin"}},
    "responded": {"assigned": {"admin"}, "done": {"admin"}},
    "assigned": {"in_progress": {"builder", "admin"}, "done": {"admin"}},
    "in_progress": {"done": {"builder", "admin"}},
}


def care_role(value):
    if value is None or not str(value).strip():
        return "parent"
    role = str(value).strip().lower()
    if role in ("parent", "school", "builder", "admin", "system"):
        return role
    raise HTTPException(400, "Choose parent, school, builder, or district admin.")


def care_actions(row):
    status = (row["status"] if not isinstance(row, dict) else row.get("status")) or "drafting"
    try:
        quote = (field(row, "quote_status", "") or "")
        builder = row["builder"] or ""
    except (KeyError, IndexError, TypeError):
        quote = ""
        builder = ""
    actions = []
    if status in ("sent", "responded", "in_progress"):
        actions.append("approve")
    if status in ("sent", "responded"):
        actions.append("assign")
    if status == "sent":
        actions.append("reply")
    if status in ("sent", "responded", "assigned", "in_progress"):
        actions.append("close")
    if status in ("assigned", "in_progress") and quote == "pending" and builder:
        actions.extend(["accept", "reject"])
    return actions


def status_sentence(school_name, title, to_status):
    name = title or "This request"
    place = school_name or "the school"
    if to_status == "sent":
        return f"{name} was sent for {place}"
    if to_status == "responded":
        return f"{place} replied about {name}"
    if to_status == "assigned":
        return f"A builder was assigned for {name} at {place}"
    if to_status == "in_progress":
        return f"Work is underway on {name} at {place}"
    if to_status == "done":
        return f"{name} at {place} is finished"
    return f"{name} at {place} was updated"


def notify_status(row, to_status, role, detail=""):
    request_id = row["id"]
    school = find_school(row["school_code"])
    school_name = (school or {}).get("name") or row["school_code"]
    title = status_sentence(school_name, row["title"] or "This request", to_status)
    note = detail or title
    if f"#{request_id}" not in note:
        note = f"#{request_id} {note}"
    audit(role, to_status, note)
    add_notification(row["role"] or "parent", row["school_code"], None, title, title)


def transition_care(request_id, to_status, role, detail=""):
    row = load_care(request_id)
    current = row["status"] or "drafting"
    allowed = CARE_TRANSITIONS.get(current, {}).get(to_status)
    if role not in (allowed or set()):
        if not allowed:
            raise HTTPException(409, "That step isn't available yet.")
        raise HTTPException(403, "You can't make that change from this view.")
    try:
        times = json.loads(row["step_times"] or "{}")
    except json.JSONDecodeError:
        times = {}
    times[to_status] = clock_now()
    with db() as conn:
        cur = conn.execute(
            "UPDATE care_requests SET status=?, step_times=? WHERE id=? AND status=?",
            (to_status, json.dumps(times), request_id, current),
        )
        changed = cur.rowcount == 1
    if not changed:
        raise HTTPException(409, "That step isn't available yet.")
    notify_status(row, to_status, role, detail)
    return public_care(load_care(request_id))


class RoleIn(BaseModel):
    role: str | None = ""
    note: str | None = ""
    builder: str | None = ""
    amount: str | None = ""
    date: str | None = ""


@app.post("/api/care/{request_id}/approve")
def approve_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can approve priority.")
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (request_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No request")
        if (row["status"] or "") not in ("sent", "responded", "in_progress"):
            raise HTTPException(409, "Priority cannot be approved at this step.")
        urgency = max(int(row["urgency"] or 0), 95)
        cur = conn.execute(
            """UPDATE care_requests SET approved=1, urgency=?
               WHERE id=? AND status!='done' AND (approved=0 OR urgency<?)""",
            (urgency, request_id, urgency),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "Priority is already approved.")
        audit("admin", "priority", f"Approved priority on request #{request_id}.", conn=conn)
        add_notification("admin", row["school_code"], None, "Priority approved", row["title"] or "", conn=conn)
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/assign")
def assign_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can assign a builder.")
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        row = conn.execute("SELECT * FROM care_requests WHERE id=?", (request_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No request")
        if (row["status"] or "") == "done":
            raise HTTPException(409, "This request is already closed.")
        if (row["status"] or "") not in ("sent", "responded", "assigned"):
            raise HTTPException(409, "A builder cannot be assigned at this step.")
        builder = clean_text((body.builder if body else "") or BUILDER_NAME, 120, "The builder")
        if (row["status"] or "") != "assigned":
            try:
                times = json.loads(row["step_times"] or "{}")
            except json.JSONDecodeError:
                times = {}
            times["assigned"] = clock_now()
            cur = conn.execute(
                """UPDATE care_requests SET status='assigned', approved=1, builder=?, step_times=?
                   WHERE id=? AND status=?""",
                (builder, json.dumps(times), request_id, row["status"]),
            )
        else:
            cur = conn.execute(
                "UPDATE care_requests SET approved=1, builder=? WHERE id=? AND status='assigned'",
                (builder, request_id),
            )
        if cur.rowcount != 1:
            raise HTTPException(409, "This request is already closed.")
        school = find_school(row["school_code"])
        school_name = (school or {}).get("name") or row["school_code"]
        assigned_line = status_sentence(school_name, row["title"] or "This request", "assigned")
        audit(role, "assigned", f"#{request_id} {assigned_line}", conn=conn)
        add_notification(row["role"] or "parent", row["school_code"], None, assigned_line, assigned_line, conn=conn)
        add_notification("builder", row["school_code"], None, f"You were assigned {row['title'] or 'a job'} at {school_name}", assigned_line, conn=conn)
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/reply")
def reply_to_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can reply from the inbox.")
    row = load_care(request_id)
    if row["status"] != "sent":
        raise HTTPException(409, "Send the request before replying.")
    note = (body.note if body else "") or "District admin replied"
    saved = transition_care(request_id, "responded", "admin", note)
    with db() as conn:
        conn.execute("UPDATE care_requests SET note=? WHERE id=?", (note, request_id))
    add_notice("District admin replied about " + (row["title"] or "a request"), request_id)
    return public_care(load_care(request_id)) if saved else public_care(load_care(request_id))


@app.post("/api/care/{request_id}/close")
def close_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can close a request.")
    row = load_care(request_id)
    if (row["status"] or "") in ("drafting", "done"):
        raise HTTPException(409, "This request cannot be closed at this step.")
    return transition_care(request_id, "done", role, (body.note if body else "") or "Closed this request")


@app.post("/api/care/{request_id}/quote")
def quote_care(request_id: int, body: RoleIn):
    role = care_role(body.role if body else "")
    if role not in ("builder", "admin"):
        raise HTTPException(403, "Only a builder can write a quote.")
    row = load_care(request_id)
    if not (row["builder"] or "").strip() or row["status"] not in ("assigned", "in_progress"):
        raise HTTPException(409, "Assign a builder before writing a quote.")
    amount = parse_amount(body.amount or "")
    date = parse_quote_date(body.date or "")
    note = clean_text(body.note or "", 2000, "The note")
    if not (amount or date or note):
        raise HTTPException(409, "Add an amount, a date, or a note.")
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        current = conn.execute("SELECT status, quote_status, builder, title, school_code FROM care_requests WHERE id=?", (request_id,)).fetchone()
        if not current:
            raise HTTPException(404, "No request")
        if (current["quote_status"] or "") == "accepted":
            raise HTTPException(409, "This quote was already accepted.")
        cur = conn.execute(
            """UPDATE care_requests
               SET quote_amount=?, quote_date=?, quote_note=?, quote_status='pending'
               WHERE id=? AND status IN ('assigned', 'in_progress')
                 AND (quote_status IS NULL OR quote_status='' OR quote_status='rejected')""",
            (amount, date, note, request_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "A quote is already in for this job.")
        audit(role, "quote", f"Quote on #{request_id} for {amount or 'an amount'}", conn=conn)
        add_notification("admin", current["school_code"], None, "A builder sent a quote", note or current["title"] or "", conn=conn)
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/quote/accept")
def accept_quote(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can accept a quote.")
    row = load_care(request_id)
    amount = (field(row, "quote_amount", "") or "").strip()
    note = (field(row, "quote_note", "") or "").strip()
    quote_status = (field(row, "quote_status", "") or "").strip()
    if quote_status != "pending" or not (amount or note):
        raise HTTPException(409, "Add a quote before accepting it.")
    if not (row["builder"] or "").strip() or row["status"] not in ("assigned", "in_progress"):
        raise HTTPException(409, "Assign a builder before accepting a quote.")
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        cur = conn.execute(
            "UPDATE care_requests SET quote_status='accepted' WHERE id=? AND quote_status='pending'",
            (request_id,),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "That quote is no longer waiting.")
        if row["status"] == "assigned":
            conn.execute(
                "UPDATE care_requests SET status='in_progress' WHERE id=? AND status='assigned'",
                (request_id,),
            )
        audit(role, "quote-accept", f"Accepted quote on #{request_id}", conn=conn)
        add_notification("builder", row["school_code"], None, "Your quote was accepted", row["title"] or "", conn=conn)
        add_notification(row["role"] or "parent", row["school_code"], None, "A quote was accepted", row["title"] or "", conn=conn)
    if row["status"] == "assigned":
        audit("admin", "in_progress", f"Quote accepted on #{request_id}")
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/quote/reject")
def reject_quote(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can reject a quote.")
    row = load_care(request_id)
    quote_status = (field(row, "quote_status", "") or "").strip()
    if quote_status != "pending":
        raise HTTPException(409, "There is no quote to turn down.")
    with db() as conn:
        lock_row(conn, "care_requests", request_id)
        cur = conn.execute(
            "UPDATE care_requests SET quote_status='rejected' WHERE id=? AND quote_status='pending'",
            (request_id,),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "That quote is no longer waiting.")
        audit(role, "quote-reject", f"Rejected quote on #{request_id}", conn=conn)
        add_notification("builder", row["school_code"], None, "Your quote was not accepted", row["title"] or "", conn=conn)
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/progress")
def progress_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role not in ("builder", "admin"):
        raise HTTPException(403, "Only a builder can update the job.")
    row = load_care(request_id)
    if row["status"] == "done":
        raise HTTPException(409, "This job is already finished.")
    note = clean_text(body.note, 2000, "The note") if body and body.note else ""
    if row["status"] != "in_progress":
        transition_care(request_id, "in_progress", role, note or "Work started")
    if note:
        with db() as conn:
            cur = conn.execute(
                "UPDATE care_requests SET note=? WHERE id=? AND status!='done'",
                (note, request_id),
            )
            if cur.rowcount != 1:
                raise HTTPException(409, "This job is already finished.")
    return public_care(load_care(request_id))


@app.post("/api/care/{request_id}/done")
def done_care(request_id: int, body: RoleIn | None = None):
    role = care_role(body.role if body else "")
    if role not in ("builder", "admin"):
        raise HTTPException(403, "Only a builder can update the job.")
    row = load_care(request_id)
    if row["status"] == "assigned":
        transition_care(request_id, "in_progress", role, "Work started")
    note = clean_text(body.note, 2000, "The note") if body and body.note else ""
    saved = transition_care(request_id, "done", role, note or "Work finished")
    if note:
        with db() as conn:
            conn.execute(
                "UPDATE care_requests SET note=? WHERE id=? AND status='done'",
                (note, request_id),
            )
        saved = public_care(load_care(request_id))
    return saved


def qa_cleanup():
    """Delete rows whose text starts with QA. Called by an admin, never on startup."""
    removed = {"care": 0, "repair": 0, "feedback": 0, "notifications": 0, "audit": 0, "proposals": 0}
    with db() as conn:
        feedback_rows = conn.execute("SELECT id, school_id, target, comment FROM feedback").fetchall()
        feedback_ids = [
            row["id"] for row in feedback_rows
            if starts_qa(row["comment"]) or starts_qa(row["school_id"]) or starts_qa(row["target"])
        ]
        for row_id in feedback_ids:
            conn.execute("DELETE FROM feedback WHERE id=?", (row_id,))
        removed["feedback"] = len(feedback_ids)
        care_rows = conn.execute("SELECT id, title, draft, note, school_code FROM care_requests").fetchall()
        care_ids = [
            row["id"] for row in care_rows
            if any(starts_qa(row[key]) for key in ("title", "draft", "note", "school_code"))
        ]
        for row_id in care_ids:
            conn.execute("DELETE FROM care_requests WHERE id=?", (row_id,))
        removed["care"] = len(care_ids)
        repair_rows = conn.execute("SELECT id, issue, evidence, school_code FROM repair_requests").fetchall()
        repair_ids = [
            row["id"] for row in repair_rows
            if any(starts_qa(row[key]) for key in ("issue", "evidence", "school_code"))
        ]
        for row_id in repair_ids:
            conn.execute("DELETE FROM repair_requests WHERE id=?", (row_id,))
        removed["repair"] = len(repair_ids)
        note_rows = conn.execute("SELECT id, title, preview FROM notifications").fetchall()
        note_ids = [row["id"] for row in note_rows if starts_qa(row["title"]) or starts_qa(row["preview"])]
        for row_id in note_ids:
            conn.execute("DELETE FROM notifications WHERE id=?", (row_id,))
        removed["notifications"] = len(note_ids)
        audit_rows = conn.execute("SELECT id, detail FROM audit").fetchall()
        audit_ids = [row["id"] for row in audit_rows if starts_qa(row["detail"])]
        for row_id in audit_ids:
            conn.execute("DELETE FROM audit WHERE id=?", (row_id,))
        removed["audit"] = len(audit_ids)
        proposals = conn.execute("SELECT id, summary, reason, evidence, change, path, status FROM proposals").fetchall()
        proposal_ids = []
        for row in proposals:
            if (row["status"] or "") != "pending":
                continue
            text_hit = any(starts_qa(row[key]) for key in ("summary", "reason", "evidence", "change", "path"))
            cited = False
            try:
                cited_ids = json.loads(row["evidence"] or "[]")
            except json.JSONDecodeError:
                cited_ids = []
            if isinstance(cited_ids, list):
                cited = any(item in feedback_ids for item in cited_ids)
            if text_hit or cited:
                proposal_ids.append(row["id"])
        for row_id in proposal_ids:
            conn.execute("DELETE FROM proposals WHERE id=?", (row_id,))
        removed["proposals"] = len(proposal_ids)
    return removed


class CleanupIn(BaseModel):
    role: str | None = ""


@app.post("/api/admin/cleanup")
def admin_cleanup(body: CleanupIn | None = None):
    role = care_role(body.role if body else "")
    if role != "admin":
        raise HTTPException(403, "Only a district admin can clean up test records.")
    return qa_cleanup()


@app.get("/api/admin/inbox")
def admin_inbox():
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM care_requests ORDER BY urgency DESC, id DESC"
        ).fetchall()
    groups = {}
    for row in rows:
        item = public_care(row)
        groups.setdefault(item["school_code"], {"school_code": item["school_code"], "school_name": item["school_name"], "requests": []})
        groups[item["school_code"]]["requests"].append(item)
    schools = sorted(groups.values(), key=lambda group: max((r.get("urgency") or 0) for r in group["requests"]), reverse=True)
    return {"schools": schools}


@app.get("/api/builder/jobs")
def builder_jobs():
    with db() as conn:
        rows = conn.execute(
            """SELECT * FROM care_requests
               WHERE approved=1 AND status IN ('assigned', 'in_progress', 'responded', 'done')
               ORDER BY urgency DESC, id DESC"""
        ).fetchall()
    jobs = [public_care(row) for row in rows]
    return {
        "open": [job for job in jobs if not job["builder"] and job["status"] != "done"],
        "assigned": [job for job in jobs if job["builder"] and job["status"] != "done"],
        "done": [job for job in jobs if job["status"] == "done"],
    }


@app.get("/api/learning/lessons")
def learning_lessons():
    return {"lessons": recent_lessons()}


@app.post("/api/bot/repair-requests/{request_id}/builders")
def bot_repair_builders(request_id: int, body: BuildersIn, authorization: str | None = Header(default=None)):
    require_bot(authorization)
    if not body.builders:
        raise HTTPException(400, "builders is required")
    if len(body.builders) > 3:
        raise HTTPException(400, "Send at most 3 builders")
    cleaned = []
    for item in body.builders:
        item.name = clean_text(item.name, 160, "The builder name")
        if not item.name:
            raise HTTPException(400, "Each builder needs a name")
        item.why = clean_text(item.why or "", 2000, "The builder note")
        if item.letter and item.letter.body:
            item.letter.body = clean_text(item.letter.body, 4000, "The letter")
            item.letter.subject = clean_text(item.letter.subject or "", 200, "The subject")
        cleaned.append(clean_builder(item))
    packed = json.dumps(cleaned, sort_keys=True)
    with db() as conn:
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No repair request")
        try:
            current = json.dumps(json.loads(row["builders"] or "[]"), sort_keys=True)
        except json.JSONDecodeError:
            current = ""
        if current == packed and (row["builder_source"] or "") == "bot":
            return public_repair(row)
        conn.execute(
            """UPDATE repair_requests
               SET status='builders_ready', builders=?, researched_by=?, builder_source='bot'
               WHERE id=?""",
            (json.dumps(cleaned), kindred_credit(body.researched_by), request_id),
        )
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
    saved = public_repair(row)
    audit("kindred-ai-bot", "builders", f"#{request_id} {len(cleaned)} builders")
    return saved


class LetterIn(BaseModel):
    subject: str | None = ""
    body: str | None = ""


class VerifyIn(BaseModel):
    ok: bool | None = True
    note: str | None = ""


@app.post("/api/bot/repair-requests/{request_id}/letter")
def bot_repair_letter(request_id: int, body: LetterIn, authorization: str | None = Header(default=None)):
    require_bot(authorization)
    row = load_repair(request_id)
    note = clean_text(body.body or "", 4000, "The letter")
    if (row["evidence"] or "").strip() == note and note:
        return public_repair(row)
    with db() as conn:
        conn.execute(
            "UPDATE repair_requests SET evidence=? WHERE id=?",
            (note or row["evidence"] or "", request_id),
        )
    audit("kindred-ai-bot", "letter", f"#{request_id} letter draft")
    return get_repair_request(request_id)


@app.post("/api/bot/repair-requests/{request_id}/verify")
def bot_repair_verify(request_id: int, body: VerifyIn, authorization: str | None = Header(default=None)):
    require_bot(authorization)
    row = load_repair(request_id)
    note = clean_text(body.note or "", 2000, "The note")
    marker = "Verified." if body.ok else "Needs another look."
    if marker in (row["evidence"] or "") and note in (row["evidence"] or ""):
        return public_repair(row)
    text = ((row["evidence"] or "").strip() + "\n" + marker + (" " + note if note else "")).strip()
    with db() as conn:
        conn.execute("UPDATE repair_requests SET evidence=? WHERE id=?", (text, request_id))
    audit("kindred-ai-bot", "verify", f"#{request_id} {marker}")
    return get_repair_request(request_id)


def load_repair(request_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
    if not row:
        raise HTTPException(404, "No repair request")
    return row


@app.post("/api/repair-requests/{request_id}/builders/{index}/send")
def send_repair_builder(request_id: int, index: int, body: SendLetter | None = None):
    row = load_repair(request_id)
    builders = json.loads(row["builders"] or "[]")
    if index < 0 or index >= len(builders):
        raise HTTPException(404, "No builder")
    with db() as conn:
        lock_row(conn, "repair_requests", request_id)
        row = conn.execute("SELECT * FROM repair_requests WHERE id=?", (request_id,)).fetchone()
        if not row:
            raise HTTPException(404, "No repair request")
        builders = json.loads(row["builders"] or "[]")
        if index < 0 or index >= len(builders):
            raise HTTPException(404, "No builder")
        chosen = builders[index]
        if chosen.get("status") == "sent":
            already = True
        else:
            already = False
            if body and body.letter:
                letter = chosen.get("letter") or {}
                if body.letter.to is not None:
                    letter["to"] = scrub_chars(body.letter.to)
                if body.letter.subject is not None:
                    letter["subject"] = scrub_chars(body.letter.subject)
                if body.letter.body is not None:
                    letter["body"] = scrub_chars(body.letter.body)
                chosen["letter"] = letter
            chosen["status"] = "sent"
            builders[index] = chosen
            conn.execute(
                "UPDATE repair_requests SET status='sent', builders=? WHERE id=?",
                (json.dumps(builders), request_id),
            )
            school = find_school(row["school_code"])
            audit("human", "approve", f"Sent the repair letter for {(school or {}).get('name', row['school_code'])} to {chosen.get('name')}.", conn=conn)
    if already:
        saved = get_repair_request(request_id)
        letter = chosen.get("letter") or {}
        addr = chosen.get("email") or ""
        if not addr and "@" in (letter.get("to") or ""):
            addr = letter.get("to")
        saved["mailto"] = "mailto:" + urllib.parse.quote(addr, safe="@") + "?subject=" + urllib.parse.quote(letter.get("subject") or "") + "&body=" + urllib.parse.quote(letter.get("body") or "")
        return saved
    mark_lifecycle_requested(row["school_code"])
    saved = get_repair_request(request_id)
    letter = chosen.get("letter") or {}
    addr = chosen.get("email") or ""
    if not addr and "@" in (letter.get("to") or ""):
        addr = letter.get("to")
    saved["mailto"] = "mailto:" + urllib.parse.quote(addr, safe="@") + "?subject=" + urllib.parse.quote(letter.get("subject") or "") + "&body=" + urllib.parse.quote(letter.get("body") or "")
    return saved


@app.post("/api/repair-requests/{request_id}/builders/{index}/skip")
def skip_repair_builder(request_id: int, index: int):
    row = load_repair(request_id)
    builders = json.loads(row["builders"] or "[]")
    if index < 0 or index >= len(builders):
        raise HTTPException(404, "No builder")
    builders[index]["status"] = "skipped"
    with db() as conn:
        conn.execute(
            "UPDATE repair_requests SET builders=? WHERE id=?",
            (json.dumps(builders), request_id),
        )
    audit("human", "skip", f"Skipped builder {builders[index].get('name')} on repair request #{request_id}.")
    return get_repair_request(request_id)


@app.get("/api/audit")
def get_audit():
    with db() as conn:
        rows = conn.execute("SELECT * FROM audit ORDER BY id DESC LIMIT 40").fetchall()
    return {"audit": [dict(r) for r in rows]}


LANDING = ROOT / "landing"


@app.get("/")
def landing_page():
    return FileResponse(LANDING / "index.html")


@app.get("/map")
def map_redirect():
    return RedirectResponse("/map/")


@app.get("/app")
def app_redirect():
    return RedirectResponse("/app/")


app.mount("/assets", StaticFiles(directory=LANDING / "assets"), name="landing-assets")
app.mount("/map", StaticFiles(directory=WEB, html=True), name="map")
app.mount("/app", StaticFiles(directory=WEB, html=True), name="app")
app.mount("/", StaticFiles(directory=WEB, html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
