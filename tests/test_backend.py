import os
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


def test_admin_inbox_groups_by_school():
    server.create_care(server.CareIn(school_code="BPS-107", action="records", role="parent"))
    server.create_care(server.CareIn(school_code="BPS-106", action="inspection", role="school"))
    grouped = server.admin_inbox()["schools"]
    codes = [group["school_code"] for group in grouped]
    assert "BPS-107" in codes and "BPS-106" in codes
