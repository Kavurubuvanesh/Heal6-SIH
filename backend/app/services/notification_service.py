"""
Heal6 Transactional Email & Mobile Push Notification Service
============================================================
Supports:
1. Transactional Email via Resend HTTPS API (`RESEND_API_KEY`) or SMTP (`SMTP_HOST`, supporting
   both implicit SSL port 465 and STARTTLS port 587) with structured error logging.
2. Mobile Push Notifications via Expo Push API (`https://exp.host/--/api/v2/push/send`)
   for doctor sign-offs, STAT vascular referrals, and appointment status updates.
"""

import logging
import smtplib
from datetime import datetime, timezone
from email.message import EmailMessage
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import settings
from app.db.patient_db import execute, fetchall, fetchone

logger = logging.getLogger("heal6.notifications")

_EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send"
_RESEND_EMAIL_ENDPOINT = "https://api.resend.com/emails"


def is_email_configured() -> bool:
    if settings.RESEND_API_KEY:
        return True
    return bool(settings.SMTP_HOST and settings.SMTP_USER and settings.SMTP_PASS)


def is_sms_configured() -> bool:
    has_twilio = bool(settings.TWILIO_ACCOUNT_SID and settings.TWILIO_AUTH_TOKEN and settings.TWILIO_FROM_NUMBER)
    has_webhook = bool(settings.SMS_WEBHOOK_URL)
    return has_twilio or has_webhook


def send_sms_alert_sync(recipient_phone: str, message_text: str) -> bool:
    """
    Sends an urgent SMS notification via Twilio HTTPS REST API or an authenticated
    SMS gateway webhook (`SMS_WEBHOOK_URL`). Never logs secrets or raw PHI payloads.
    """
    to_phone = (recipient_phone or "").strip()
    body = (message_text or "").strip()[:480]
    if not to_phone or not body or not is_sms_configured():
        return False

    if settings.TWILIO_ACCOUNT_SID and settings.TWILIO_AUTH_TOKEN and settings.TWILIO_FROM_NUMBER:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json"
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    url,
                    auth=(settings.TWILIO_ACCOUNT_SID, settings.TWILIO_AUTH_TOKEN),
                    data={
                        "To": to_phone,
                        "From": settings.TWILIO_FROM_NUMBER,
                        "Body": body,
                    },
                )
                if resp.status_code in (200, 201, 202):
                    return True
                logger.warning("Twilio SMS delivery failed (%s)", resp.status_code)
        except Exception as exc:
            logger.warning("Twilio SMS request error: %s", exc)

    if settings.SMS_WEBHOOK_URL:
        headers = {"Content-Type": "application/json"}
        if settings.SMS_WEBHOOK_TOKEN:
            headers["Authorization"] = f"Bearer {settings.SMS_WEBHOOK_TOKEN}"
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    settings.SMS_WEBHOOK_URL,
                    headers=headers,
                    json={"to": to_phone, "message": body, "source": "heal6"},
                )
                if resp.status_code in (200, 201, 202, 204):
                    return True
                logger.warning("SMS webhook delivery failed (%s)", resp.status_code)
        except Exception as exc:
            logger.warning("SMS webhook request error: %s", exc)

    return False


def send_transactional_email(recipient_email: str, subject: str, body_text: str) -> bool:
    """
    Sends a plain-text transactional email via Resend HTTPS API (preferred on cloud hosts
    where outbound SMTP ports may be blocked) or SMTP (SSL 465 / STARTTLS 587).
    """
    to_addr = (recipient_email or "").strip()
    if not to_addr or "@" not in to_addr:
        return False

    sender = (settings.SMTP_FROM or settings.SMTP_USER or "").strip()

    if settings.RESEND_API_KEY:
        if not sender:
            logger.error("Resend email delivery skipped: SMTP_FROM (or SMTP_USER) must be set to a verified sender domain address.")
            return False
        try:
            with httpx.Client(timeout=12.0) as client:
                resp = client.post(
                    _RESEND_EMAIL_ENDPOINT,
                    headers={
                        "Authorization": f"Bearer {settings.RESEND_API_KEY}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "from": sender,
                        "to": [to_addr],
                        "subject": subject,
                        "text": body_text,
                    },
                )
                if resp.status_code in (200, 201, 202):
                    return True
                logger.error("Resend email delivery failed (%s): %s", resp.status_code, resp.text[:200])
        except Exception as exc:
            logger.error("Resend email request error: %s", exc)

    if not (settings.SMTP_HOST and settings.SMTP_USER and settings.SMTP_PASS):
        return False

    sender = sender or "noreply@heal6.health"
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = to_addr
    msg.set_content(body_text)

    try:
        if settings.SMTP_PORT == 465:
            with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=12) as server:
                server.login(settings.SMTP_USER, settings.SMTP_PASS)
                server.send_message(msg)
        else:
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=12) as server:
                server.starttls()
                server.login(settings.SMTP_USER, settings.SMTP_PASS)
                server.send_message(msg)
        return True
    except Exception as exc:
        logger.error("SMTP email delivery failed (host=%s port=%s): %s", settings.SMTP_HOST, settings.SMTP_PORT, exc)
        return False


def register_push_token_sync(user_id: int, expo_push_token: str, platform: str = "unknown") -> bool:
    tok = (expo_push_token or "").strip()
    if not tok or not (tok.startswith("ExponentPushToken[") or tok.startswith("ExpoPushToken[")):
        return False
    now_iso = datetime.now(timezone.utc).isoformat()
    safe_platform = (platform or "unknown").strip().lower()[:24]
    execute(
        """
        INSERT INTO device_push_tokens(user_id, expo_push_token, platform, updated_at)
        VALUES(?, ?, ?, ?)
        ON CONFLICT(expo_push_token) DO UPDATE SET
            user_id = excluded.user_id,
            platform = excluded.platform,
            updated_at = excluded.updated_at
        """,
        (user_id, tok, safe_platform, now_iso),
    )
    # Keep at most 10 active push tokens per user to prevent unbounded growth
    try:
        user_tokens = fetchall(
            "SELECT id FROM device_push_tokens WHERE user_id = ? ORDER BY updated_at DESC, id DESC",
            (user_id,),
        )
        for stale in user_tokens[10:]:
            execute("DELETE FROM device_push_tokens WHERE id = ?", (stale["id"],))
    except Exception:
        pass
    return True


def unregister_push_token_sync(user_id: int, expo_push_token: Optional[str] = None) -> int:
    if expo_push_token and expo_push_token.strip():
        tok = expo_push_token.strip()
        rows = fetchall(
            "SELECT id FROM device_push_tokens WHERE user_id = ? AND expo_push_token = ?",
            (user_id, tok),
        )
        execute(
            "DELETE FROM device_push_tokens WHERE user_id = ? AND expo_push_token = ?",
            (user_id, tok),
        )
        return len(rows)
    rows = fetchall("SELECT id FROM device_push_tokens WHERE user_id = ?", (user_id,))
    execute("DELETE FROM device_push_tokens WHERE user_id = ?", (user_id,))
    return len(rows)


def send_expo_push_to_user_sync(
    user_id: int,
    title: str,
    body: str,
    data: Optional[Dict[str, Any]] = None,
    priority: str = "high",
) -> int:
    """Delivers an Expo push notification to all registered devices for `user_id`."""
    try:
        rows = fetchall(
            "SELECT expo_push_token FROM device_push_tokens WHERE user_id = ?",
            (user_id,),
        )
    except Exception as exc:
        logger.warning("Could not fetch push tokens for user %s: %s", user_id, exc)
        return 0

    tokens = [str(r["expo_push_token"]).strip() for r in rows if r["expo_push_token"]]
    if not tokens:
        return 0

    messages = [
        {
            "to": tok,
            "sound": "default",
            "title": title,
            "body": body,
            "priority": priority,
            "data": data or {},
        }
        for tok in tokens
    ]
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if settings.EXPO_PUSH_ACCESS_TOKEN:
        headers["Authorization"] = f"Bearer {settings.EXPO_PUSH_ACCESS_TOKEN}"

    # Expo Push API caps each batch request at 100 notifications
    total_sent = 0
    try:
        with httpx.Client(timeout=10.0) as client:
            for idx in range(0, len(messages), 100):
                chunk_msgs = messages[idx:idx + 100]
                chunk_tokens = tokens[idx:idx + 100]
                resp = client.post(_EXPO_PUSH_ENDPOINT, json=chunk_msgs, headers=headers)
                if resp.status_code == 200:
                    try:
                        body_json = resp.json()
                        tickets = body_json.get("data") if isinstance(body_json, dict) else None
                    except Exception:
                        tickets = None
                    if isinstance(tickets, list) and len(tickets) == len(chunk_tokens):
                        for tok, ticket in zip(chunk_tokens, tickets):
                            if isinstance(ticket, dict) and ticket.get("status") == "error":
                                err_code = ((ticket.get("details") or {}).get("error") or "")
                                if err_code == "DeviceNotRegistered":
                                    try:
                                        unregister_push_token_sync(user_id, tok)
                                    except Exception:
                                        pass
                            else:
                                total_sent += 1
                    else:
                        total_sent += len(chunk_tokens)
                else:
                    logger.warning("Expo push API returned %s: %s", resp.status_code, resp.text[:200])
    except Exception as exc:
        logger.warning("Expo push delivery skipped/failed: %s", exc)
    return total_sent


def mask_patient_ref(patient_id: str) -> str:
    """Returns a non-identifying trailing reference suffix safe for plaintext email/SMS alerts."""
    alnum = "".join(ch for ch in str(patient_id or "") if ch.isalnum())
    if not alnum:
        return "N/A"
    if len(alnum) <= 4:
        return "****"
    return f"...{alnum[-4:].upper()}"


def notify_clinic_critical_alert_sync(
    subject: str,
    body: str,
    event_type: str = "",
    patient_id: str = "",
) -> int:
    """
    Out-of-band transactional email & optional SMS alerts for on-call clinicians when
    configured via CLINIC_ALERT_EMAILS / CLINIC_ALERT_PHONES.
    Always masks patient identifiers so raw PHI never traverses plaintext SMTP/SMS relays.
    """
    recipients = getattr(settings, "CLINIC_ALERT_EMAILS", None) or []
    phones = getattr(settings, "CLINIC_ALERT_PHONES", None) or []
    masked_ref = mask_patient_ref(patient_id)
    sent = 0
    full_body = f"{body}\n\nEvent: {event_type or 'CLINICAL_ALERT'}\nCase Ref: {masked_ref}\nSign in to the Heal6 Doctor Portal to review and triage."
    if recipients and is_email_configured():
        for addr in recipients:
            try:
                if send_transactional_email(addr, f"[Heal6 Clinical Alert] {subject}", full_body):
                    sent += 1
            except Exception as exc:
                logger.warning("Clinic alert email failed for %s: %s", addr, exc)
    if phones and is_sms_configured():
        sms_text = f"[Heal6 Alert] {subject} (Case Ref: {masked_ref}). Review in Doctor Portal."
        for phone_num in phones:
            try:
                if send_sms_alert_sync(phone_num, sms_text):
                    sent += 1
            except Exception as exc:
                logger.warning("Clinic alert SMS failed: %s", exc)
    return sent


def notify_patient_clinical_update_sync(
    patient_identifier: str,
    title: str,
    body: str,
    data: Optional[Dict[str, Any]] = None,
    user_id: Optional[int] = None,
    send_email: bool = True,
    send_sms: bool = False,
) -> Dict[str, Any]:
    """
    Best-effort patient notification across Mobile Push, Email, and optional SMS (when configured).
    Never raises into primary clinical API handlers.
    """
    from app.db.patient_db import resolve_mobile_user_id

    resolved_uid = user_id if user_id is not None else resolve_mobile_user_id(patient_identifier)
    pushed = 0
    emailed = False
    sms_sent = False

    if resolved_uid is not None:
        pushed = send_expo_push_to_user_sync(resolved_uid, title=title, body=body, data=data)
        if send_email and is_email_configured():
            try:
                u_row = fetchone("SELECT email, auth_provider FROM users WHERE id = ? LIMIT 1", (resolved_uid,))
                if u_row and u_row["email"] and (u_row["auth_provider"] or "") != "doctor":
                    emailed = send_transactional_email(
                        u_row["email"],
                        f"Heal6 Clinical Update: {title}",
                        f"{body}\n\nOpen the Heal6 Patient App to view full clinical details and care instructions.",
                    )
            except Exception as exc:
                logger.warning("Email notification lookup failed for user %s: %s", resolved_uid, exc)
        if send_sms and is_sms_configured():
            try:
                p_row = fetchone("SELECT phone FROM profiles WHERE user_id = ? LIMIT 1", (resolved_uid,))
                if p_row and p_row["phone"]:
                    sms_sent = send_sms_alert_sync(str(p_row["phone"]), f"Heal6: {title}. {body}")
            except Exception as exc:
                logger.warning("SMS notification lookup failed for user %s: %s", resolved_uid, exc)

    return {"userId": resolved_uid, "pushSent": pushed, "emailSent": emailed, "smsSent": sms_sent}
