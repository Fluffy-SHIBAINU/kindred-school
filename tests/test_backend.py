import json
import os
import pathlib
import re
import subprocess
import tempfile

os.environ.pop("DATABASE_URL", None)
os.environ["SQLITE_PATH"] = tempfile.mktemp(suffix=".sqlite")
os.environ["BOT_TOKEN"] = "test-token"
os.environ["BOT_WEBHOOK_SECRET"] = "test-secret"
os.environ["WEBHOOK_RETRY_DELAY"] = "0"
os.environ["SEND_MODE"] = "demo"

import server
from fastapi import HTTPException


def setup_function():
    os.environ["SQLITE_PATH"] = tempfile.mktemp(suffix=".sqlite")
    server.init_db()


def test_sign_webhook_matches_documented_header():
    raw = b'{"event":"repair_request"}'
    digest = server.sign_webhook("test-secret", raw, "10")
    assert digest == server.sign_webhook("test-secret", raw, "10")
    assert digest != server.sign_webhook("other", raw, "10")


def test_lifecycle_permissions_and_audit():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    assert saved["status"] == "drafting"
    sent = server.send_care(saved["id"], server.CareSend(draft="Please check the air.", subject="Air"))
    assert sent["status"] == "sent"
    try:
        server.transition_care(saved["id"], "assigned", "parent", "nope")
        raise AssertionError("parent should not assign")
    except HTTPException as exc:
        assert exc.status_code == 403
    assigned = server.assign_care(saved["id"], server.RoleIn(role="admin", builder="Example Builder"))
    assert assigned["status"] == "assigned"
    assert assigned["builder"] == "Example Builder"
    quoted = server.quote_care(saved["id"], server.RoleIn(role="builder", amount="1200", date="2026-12-20", note="Replace the unit"))
    assert quoted["quote_status"] == "pending"
    accepted = server.accept_quote(saved["id"], server.RoleIn(role="admin"))
    assert accepted["quote_status"] == "accepted"
    assert accepted["status"] == "in_progress"
    finished = server.done_care(saved["id"], server.RoleIn(role="builder", note="Installed"))
    assert finished["status"] == "done"
    with server.db() as conn:
        audits = conn.execute("SELECT action FROM audit WHERE detail LIKE ?", (f"%{saved['id']}%",)).fetchall()
    actions = [row["action"] for row in audits]
    assert "sent" in actions
    assert "assigned" in actions
    assert "done" in actions


def test_builder_callback_is_idempotent_and_seed_fallback_marks_source():
    saved = server.create_repair_request(server.RepairIn(
        school_code="BPS-107", issue="Too hot", evidence="Room 12", request_type="cooling_repair",
    ))
    assert saved["status"] == "researching"
    body = server.BuildersIn(
        builders=[server.RouterBuilder(name="Example Co", trade="HVAC", email="a@example.com")],
        researched_by="Kindred AI Bot",
    )
    auth = "Bearer test-token"
    first = server.bot_repair_builders(saved["id"], body, authorization=auth)
    second = server.bot_repair_builders(saved["id"], body, authorization=auth)
    assert first["builders"][0]["name"] == second["builders"][0]["name"]
    assert second["builder_source"] == "bot"
    other = server.create_repair_request(server.RepairIn(
        school_code="BPS-031", issue="Fountain", evidence="Lead", request_type="water_fix",
    ))
    seeded = server.attach_seed_builders(other["id"])
    assert seeded["builder_source"] == "example"
    assert seeded["status"] == "builders_ready"
    again = server.attach_seed_builders(other["id"])
    assert again["status"] == "builders_ready"


def test_lessons_and_health_persist():
    server.init_db()
    with server.db() as conn:
        conn.execute(
            "INSERT INTO feedback (ts, school_id, target, verdict, comment, rule, payload) VALUES (?,?,?,?,?,?,?)",
            ("t", "BPS-107", "heat", "Wrong", "", "heat_watch", "{}"),
        )
    lessons = server.learning_lessons()["lessons"]
    assert lessons and lessons[0]["job"] == "KS Data Monitor"
    server.post_bot_webhook({"event": "repair_request", "id": 1})
    import time
    time.sleep(0.3)
    health = server.health()
    assert health["database"] == "sqlite"
    assert health["webhook"]["skipped"] >= 1
    with server.db() as conn:
        again = conn.execute("SELECT COUNT(*) AS n FROM feedback").fetchone()["n"]
    assert again >= 1


def test_letter_and_verify_callbacks_are_idempotent():
    saved = server.create_repair_request(server.RepairIn(
        school_code="BPS-107", issue="Too hot", evidence="Room 12", request_type="cooling_repair",
    ))
    auth = "Bearer test-token"
    letter = server.LetterIn(subject="Note", body="Draft letter")
    first = server.bot_repair_letter(saved["id"], letter, authorization=auth)
    second = server.bot_repair_letter(saved["id"], letter, authorization=auth)
    assert first["evidence"] == second["evidence"] == "Draft letter"
    verify = server.VerifyIn(ok=True, note="lead checked")
    once = server.bot_repair_verify(saved["id"], verify, authorization=auth)
    twice = server.bot_repair_verify(saved["id"], verify, authorization=auth)
    assert once["evidence"] == twice["evidence"]
    assert once["evidence"].count("Verified.") == 1


def test_startup_does_not_wipe_rows():
    with server.db() as conn:
        conn.execute(
            "INSERT INTO care_requests (ts, role, school_code, action, title, status) VALUES (?,?,?,?,?,?)",
            ("t", "parent", "BPS-107", "records", "Keep me", "sent"),
        )
    server.init_db()
    with server.db() as conn:
        titles = [row["title"] for row in conn.execute("SELECT title FROM care_requests").fetchall()]
    assert "Keep me" in titles


def walk_to_done():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    server.send_care(saved["id"], server.CareSend(draft="Please check the air.", subject="Air"))
    server.assign_care(saved["id"], server.RoleIn(role="admin", builder="Example Builder"))
    server.quote_care(saved["id"], server.RoleIn(role="builder", amount="1200", date="2026-12-20", note="Replace the unit"))
    server.accept_quote(saved["id"], server.RoleIn(role="admin"))
    return server.done_care(saved["id"], server.RoleIn(role="builder", note="Installed"))


def test_role_is_checked_in_every_state_and_missing_role_is_not_admin():
    finished = walk_to_done()
    builder_before = finished["builder"]
    for body in (server.RoleIn(role="parent"), server.RoleIn(role=""), None):
        try:
            server.assign_care(finished["id"], body)
            raise AssertionError("assign should be refused")
        except HTTPException as exc:
            assert exc.status_code == 403
    again = server.public_care(server.load_care(finished["id"]))
    assert again["status"] == "done"
    assert again["builder"] == builder_before


def test_send_is_idempotent_and_early_reply_does_not_change_state():
    calls = {"n": 0}
    real = server.mailer.deliver

    def wrapped(*args, **kwargs):
        calls["n"] += 1
        return real(*args, **kwargs)

    server.mailer.deliver = wrapped
    try:
        saved = server.create_care(server.CareIn(school_code="BPS-107", action="records", role="parent"))
        first = server.send_care(saved["id"], server.CareSend(draft="Please send the records.", subject="Records"))
        second = server.send_care(saved["id"], server.CareSend(draft="Please send the records again.", subject="Records"))
    finally:
        server.mailer.deliver = real
    assert calls["n"] == 1
    assert second["status"] == "sent"
    assert len(second["thread"]) == len(first["thread"])
    assert second["delivery"] != "simulated"
    assert "demo" not in second["delivery"]
    draft = server.create_care(server.CareIn(school_code="BPS-107", action="inspection", role="school"))
    try:
        server.reply_to_care(draft["id"], server.RoleIn(role="admin"))
        raise AssertionError("early reply should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    assert server.load_care(draft["id"])["status"] == "drafting"


def test_accept_requires_a_quote_and_an_assigned_builder():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    server.send_care(saved["id"], server.CareSend(draft="Please check the air.", subject="Air"))
    assigned = server.assign_care(saved["id"], server.RoleIn(role="admin", builder="Example Builder"))
    try:
        server.accept_quote(saved["id"], server.RoleIn(role="admin"))
        raise AssertionError("accept without a quote should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    assert server.load_care(saved["id"])["status"] == "assigned"
    assert (server.field(server.load_care(saved["id"]), "quote_status", "") or "") == ""
    open_request = server.create_care(server.CareIn(school_code="BPS-106", action="inspection", role="school"))
    server.send_care(open_request["id"], server.CareSend(draft="Please inspect.", subject="Inspection"))
    with server.db() as conn:
        conn.execute(
            "UPDATE care_requests SET quote_amount=?, quote_note=?, quote_status='pending' WHERE id=?",
            ("900", "Look at the roof", open_request["id"]),
        )
    try:
        server.accept_quote(open_request["id"], server.RoleIn(role="admin"))
        raise AssertionError("accept without a builder should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    row = server.load_care(open_request["id"])
    assert row["status"] == "sent"
    assert row["builder"] in ("", None)
    assert server.field(row, "quote_status", "") == "pending"
    assert assigned["builder"] == "Example Builder"


def test_overdue_reply_writes_an_audit_and_a_notification():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    server.send_care(saved["id"], server.CareSend(draft="Please check the air.", subject="Air"))
    with server.db() as conn:
        conn.execute(
            "UPDATE scheduled_jobs SET due_at=? WHERE kind='care_reply' AND ref_id=?",
            ("2000-01-01T00:00:00Z", str(saved["id"])),
        )
    server.sweep_scheduled()
    row = server.load_care(saved["id"])
    assert row["status"] == "responded"
    with server.db() as conn:
        audits = conn.execute(
            "SELECT action FROM audit WHERE action='responded' AND detail LIKE ?",
            (f"%{saved['id']}%",),
        ).fetchall()
        notes = conn.execute(
            "SELECT title FROM notifications WHERE role='parent'"
        ).fetchall()
    assert audits
    assert notes
    blob = " ".join(note["title"] for note in notes).lower()
    assert "simulated" not in blob
    assert "grok" not in blob


def test_repair_without_a_type_gets_fallback_builders():
    saved = server.create_repair_request(server.RepairIn(school_code="BPS-107", issue="Door sticks", evidence="Lobby"))
    assert saved["request_type"] == "general"
    assert saved["status"] == "researching"
    ready = server.attach_seed_builders(saved["id"])
    assert ready["status"] == "builders_ready"
    assert ready["builders"]
    packed = json.dumps(ready).lower()
    assert "grok" not in packed
    assert "simulated" not in packed
    text, via = server.draft_text("alert", {"name": "Hernandez", "id": "BPS-107"})
    assert via == "kindred-bot"
    assert "grok" not in text.lower()


def test_inputs_are_limited_and_script_text_stays_text():
    try:
        server.create_repair_request(server.RepairIn(school_code="NO-SUCH", issue="Door", evidence="Hall"))
        raise AssertionError("unknown school should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
        assert "map" in str(exc.detail)
    try:
        server.create_repair_request(server.RepairIn(school_code="BPS-107", issue="   ", evidence="Hall"))
        raise AssertionError("empty issue should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
    try:
        server.create_repair_request(server.RepairIn(school_code="BPS-107", issue="x" * 2001, evidence="Hall"))
        raise AssertionError("long issue should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
        assert "too long" in str(exc.detail)
    saved = server.create_repair_request(server.RepairIn(
        school_code="BPS-107\u202e",
        issue="<script>alert(1)</script>\u202e Door",
        evidence="note\u202e<img src=x onerror=alert(1)>",
    ))
    assert "\u202e" not in saved["issue"]
    assert "\u202e" not in saved["evidence"]
    assert "\u202e" not in saved["school_code"]
    assert "<script>alert(1)</script>" in saved["issue"]
    escaped = server.escape_html(saved["issue"] + saved["evidence"])
    assert "<script>" not in escaped
    assert "<img" not in escaped
    assert "&lt;script&gt;" in escaped


def test_cleanup_deletes_only_qa_rows():
    kept = server.create_care(server.CareIn(school_code="BPS-107", action="records", role="parent"))
    with server.db() as conn:
        conn.execute(
            "INSERT INTO care_requests (ts, role, school_code, action, title, status) VALUES (?,?,?,?,?,?)",
            ("t", "parent", "BPS-107", "records", "QA probe request", "sent"),
        )
        cur = conn.execute(
            "INSERT INTO feedback (ts, school_id, target, verdict, comment, rule) VALUES (?,?,?,?,?,?)",
            ("t", "BPS-107", "heat", "Wrong", "QA heat mark", "heat_watch"),
        )
        feedback_id = cur.lastrowid
        conn.execute(
            """INSERT INTO proposals
               (ts, summary, path, before, after, status, reason, source, bot_name, rule, change, evidence)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            ("t", "A real line", "heat.watchF", "{}", "{}", "pending", "Two marks", "rule", "", "heat", "{}", json.dumps([feedback_id])),
        )
        conn.execute(
            "INSERT INTO notifications (role, scope_id, title, preview, read, created_at) VALUES (?,?,?,?,0,?)",
            ("admin", "BPS-107", "QA bell", "leave this", "t"),
        )
        conn.execute(
            "INSERT INTO audit (ts, actor, action, detail) VALUES (?,?,?,?)",
            ("t", "qa", "note", "QA wrote this"),
        )
    removed = server.qa_cleanup()
    assert removed["care"] == 1
    assert removed["feedback"] == 1
    assert removed["proposals"] == 1
    assert removed["notifications"] == 1
    assert removed["audit"] == 1
    with server.db() as conn:
        titles = [row["title"] for row in conn.execute("SELECT title FROM care_requests").fetchall()]
    assert kept["title"] in titles
    assert "QA probe request" not in titles


def test_bad_characters_roles_and_quote_races():
    saved = server.create_repair_request(server.RepairIn(
        school_code="BPS-107",
        issue="Door\x00\ud800 stuck",
        evidence="Hall\x00",
    ))
    assert "\x00" not in saved["issue"]
    assert "\ud800" not in saved["issue"]
    assert "stuck" in saved["issue"]
    care = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    server.send_care(care["id"], server.CareSend(draft="Please check the air\x00.", subject="Air"))
    sent = server.public_care(server.load_care(care["id"]))
    assert sent["status"] == "sent"
    assert "\x00" not in sent["draft"]
    with server.db() as conn:
        audits = conn.execute("SELECT action FROM audit WHERE detail LIKE ?", (f"%{care['id']}%",)).fetchall()
    assert "sent" in [row["action"] for row in audits]
    finished = server.assign_care(care["id"], server.RoleIn(role="admin", builder="Example Builder"))
    server.quote_care(care["id"], server.RoleIn(role="builder", amount="1200", date="2026-12-20", note="Replace the unit"))
    accepted = server.accept_quote(care["id"], server.RoleIn(role="admin"))
    assert accepted["quote_status"] == "accepted"
    try:
        server.reject_quote(care["id"], server.RoleIn(role="admin"))
        raise AssertionError("reject after accept should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    try:
        server.quote_care(care["id"], server.RoleIn(role="builder", amount="1400", date="2026-12-21", note="Again"))
        raise AssertionError("re-quote after accept should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    assert server.field(server.load_care(care["id"]), "quote_status", "") == "accepted"
    done = server.done_care(care["id"], server.RoleIn(role="builder", note="Installed"))
    assert done["status"] == "done"
    try:
        server.approve_care(care["id"], server.RoleIn(role="admin"))
        raise AssertionError("approve on a closed request should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    try:
        server.assign_care(care["id"], server.RoleIn(role="mayor"))
        raise AssertionError("invalid role should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
    assert server.public_bot_name("Grok Bot") == "Kindred AI Bot" if hasattr(server, "public_bot_name") else server.kindred_credit("Grok Bot") == "Kindred AI Bot"
    assert finished["builder"] == "Example Builder"


def test_trade_message_edit_assign_and_quote_edges():
    saved = server.create_repair_request(server.RepairIn(
        school_code="BPS-107\x00",
        issue="Door",
        evidence="Hall",
        trade="HVAC\x00\ud800",
    ))
    assert saved["trade"]
    assert "\x00" not in saved["trade"]
    assert "\ud800" not in saved["trade"]
    message = server.create_message(server.MessageIn(
        request_id="1", from_role="parent", to_role="school", to_school_id="BPS-107",
        subject="Hello", body="Draft",
    ))
    edited = server.edit_message(message["id"], server.MessageEdit(subject="Hello", body="Draft\x00\ud800"))
    assert "\x00" not in edited["body"]
    assert "\ud800" not in edited["body"]
    try:
        server.create_care(server.CareIn(school_code="BPS-107", action="records", role="mayor"))
        raise AssertionError("invalid role should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
    care = server.create_care(server.CareIn(school_code="BPS-107", action="records", role="parent"))
    server.send_care(care["id"], server.CareSend(draft="Please send the records.", subject="Records"))
    server.assign_care(care["id"], server.RoleIn(role="admin", builder="Example Builder"))
    try:
        server.quote_care(care["id"], server.RoleIn(role="builder", amount="nan", date="2026-12-20", note="No"))
        raise AssertionError("nan should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
    try:
        server.quote_care(care["id"], server.RoleIn(role="builder", amount="inf", date="2026-12-20", note="No"))
        raise AssertionError("inf should be refused")
    except HTTPException as exc:
        assert exc.status_code == 400
    finished = server.done_care(care["id"], server.RoleIn(role="builder", note="Done"))
    assert finished["status"] == "done"
    try:
        server.assign_care(care["id"], server.RoleIn(role="admin", builder="Other Builder"))
        raise AssertionError("assign on a closed request should be refused")
    except HTTPException as exc:
        assert exc.status_code == 409
    assert server.load_care(care["id"])["builder"] == "Example Builder"
    actions = server.care_actions(server.load_care(care["id"]))
    assert "assign" not in actions and "approve" not in actions
    draft = server.create_care(server.CareIn(school_code="BPS-106", action="inspection", role="school"))
    draft_actions = server.care_actions(server.load_care(draft["id"]))
    assert "assign" not in draft_actions and "close" not in draft_actions
    first = server.resend_message(message["id"])
    second = server.resend_message(message["id"])
    assert first["id"] == second["id"]
    shown = server.present_proposal({
        "source": "bot", "change": "{}", "evidence": "[]", "bot_name": "Kindred AI Bot",
        "summary": "Proposed by Kindred AI Bot Kindred AI Bot", "status": "rejected",
        "reason": "", "path": "", "before": "", "after": "", "rule": "heat_severe 85F", "id": 1, "ts": "",
    })
    assert shown["summary"] == "Proposed by Kindred AI Bot"
    assert shown["status_label"] == "Rejected"
    assert "85°F" in shown["rule"]
    assert server.kindred_credit("Grok Bot · KS Escalation Repair") == "Kindred AI Bot"


def test_notifications_use_sentences_and_rules_read_clearly():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    sent = server.send_care(saved["id"], server.CareSend(draft="Please check the air.", subject="Air"))
    assert "Z" in (sent["step_times"].get("sent") or "")
    with server.db() as conn:
        notes = conn.execute(
            "SELECT role, title, preview FROM notifications ORDER BY id DESC"
        ).fetchall()
    titles = [row["title"] for row in notes]
    previews = [row["preview"] for row in notes]
    assert any("was sent" in title for title in titles)
    assert not any(title.endswith("is sent") for title in titles)
    assert not any(preview.startswith("Sent #") for preview in previews)
    assigned = server.assign_care(saved["id"], server.RoleIn(role="admin", builder="Example Builder"))
    assert assigned["status"] == "assigned"
    with server.db() as conn:
        roles = [row["role"] for row in conn.execute(
            "SELECT role, title FROM notifications WHERE title LIKE ?",
            ("%assigned%",),
        ).fetchall()]
    assert "parent" in roles
    sentence = server.status_sentence("Hernandez", "New air check", "responded")
    assert "replied" in sentence
    assert "Reply on #" not in sentence
    assert server.human_rule("heat_severe 85F") == "Severe heat at 85°F"


def test_naive_timestamps_become_utc():
    saved = server.create_care(server.CareIn(school_code="BPS-107", action="air_check", role="parent"))
    with server.db() as conn:
        row = conn.execute("SELECT ts FROM care_requests WHERE id=?", (saved["id"],)).fetchone()
        day = row["ts"][:10]
        conn.execute(
            "UPDATE care_requests SET step_times=?, thread=? WHERE id=?",
            (
                json.dumps({
                    "sent": "2026-12-05T19:40:00",
                    "draft": "07:40 PM",
                    "kept": "2026-12-05T19:42:00Z",
                }),
                json.dumps([
                    {"from": "school", "at": "2026-12-05 19:41:00", "text": "ok"},
                    {"from": "school", "at": "2026-12-05T19:42:00Z", "text": "already"},
                ]),
                saved["id"],
            ),
        )
    server.migrate_timestamps()
    server.migrate_timestamps()
    with server.db() as conn:
        row = conn.execute("SELECT step_times, thread FROM care_requests WHERE id=?", (saved["id"],)).fetchone()
    times = json.loads(row["step_times"])
    thread = json.loads(row["thread"])
    assert times["sent"] == "2026-12-05T19:40:00Z"
    assert times["draft"] == day + "T19:40:00Z"
    assert times["kept"] == "2026-12-05T19:42:00Z"
    assert thread[0]["at"] == "2026-12-05T19:41:00Z"
    assert thread[1]["at"] == "2026-12-05T19:42:00Z"
    assert server.aware_stamp("12:05 AM", "2026-12-05") == "2026-12-05T00:05:00Z"
    assert server.aware_stamp("12:05 PM", "2026-12-05") == "2026-12-05T12:05:00Z"


def test_admin_inbox_groups_by_school():
    server.create_care(server.CareIn(school_code="BPS-107", action="records", role="parent"))
    server.create_care(server.CareIn(school_code="BPS-106", action="inspection", role="school"))
    grouped = server.admin_inbox()["schools"]
    codes = [group["school_code"] for group in grouped]
    assert "BPS-107" in codes and "BPS-106" in codes


def test_restored_step_follows_the_request_and_feedback_targets_are_tall():
    root = pathlib.Path(__file__).resolve().parents[1]
    src = (root / "web" / "app.js").read_text()
    css = (root / "web" / "styles.css").read_text()
    match = re.search(r"function clampFlowStep\(step, status\) \{.*?\n  \}", src, re.S)
    assert match, "clampFlowStep should decide the restored step"
    assert 'field.scrollIntoView({ block: "center", inline: "nearest" })' in src
    assert re.search(r"\.fb button \{[^}]*min-height:\s*44px", css)
    script = match.group(0) + """
const cases = [
  ["draft", "sent", "sent"],
  ["draft", "responded", "sent"],
  ["draft", "assigned", "sent"],
  ["draft", "in_progress", "sent"],
  ["draft", "done", "sent"],
  ["sent", "drafting", "draft"],
  ["draft", "drafting", "draft"],
  ["sent", "sent", "sent"]
];
for (const row of cases) {
  const got = clampFlowStep(row[0], row[1]);
  if (got !== row[2]) throw new Error(row.join(" ") + " -> " + got);
}
"""
    subprocess.run(["node", "-e", script], check=True)
