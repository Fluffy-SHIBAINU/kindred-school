"""Send a Kindred letter through Resend, or mark it simulated when mail is off."""

import json
import os
import urllib.request

DEFAULT_FROM = "Kindred AI School <onboarding@resend.dev>"


def send_mode():
    return (os.environ.get("SEND_MODE") or "demo").strip().lower() or "demo"


def deliver(kind, role_label, school_name, recipient, letter, request_id):
    """Return delivery, intended recipient, subject, and the exact text."""
    mode = send_mode()
    subject = f"[Kindred AI School] {kind} request from a {role_label} at {school_name}"
    text = (
        f"Kindred AI School is sending this on behalf of a {role_label} at {school_name}.\n\n"
        + (letter or "").strip()
    )
    intended = ""
    if mode != "live":
        intended = recipient or ""
        if intended:
            text += f"\n\nIntended recipient: {intended}"
    key = (os.environ.get("RESEND_API_KEY") or "").strip()
    dest = recipient if mode == "live" else (os.environ.get("DEMO_INBOX") or "").strip()
    reply_to = (os.environ.get("REPLY_TO") or "").strip().replace("{id}", str(request_id or ""))
    result = {
        "delivery": "simulated",
        "intended": intended,
        "mode": mode,
        "subject": subject,
        "text": text,
    }
    if not key or not dest:
        return result
    payload = {
        "from": (os.environ.get("MAIL_FROM") or DEFAULT_FROM).strip() or DEFAULT_FROM,
        "to": [dest],
        "subject": subject,
        "text": text,
    }
    if reply_to:
        payload["reply_to"] = reply_to
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            resp.read()
        result["delivery"] = "sent" if mode == "live" else "demo"
    except Exception as exc:
        result["delivery"] = "simulated"
        result["error"] = str(exc)
    return result
