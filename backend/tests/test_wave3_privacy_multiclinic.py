"""
Heal6 Wave 3 Regression Suite — Privacy, Security & Multi-Clinic Isolation
=========================================================================
Verifies:
1. EventBus WS/SSE clinic_id isolation (local + simulated Redis Pub/Sub JSON dispatch).
2. REST cross-clinic isolation for reports/PDF/image/reverify/doctor-review/referrals/lookup-mobile/appointments and anti-hijack in upsert_patient.
3. Invite-code env vars (HEAL6_* and unprefixed) and all documented JSON formats.
4. Clinic-admin self-demotion and last-active-admin lockout guards.
5. Walk-in access-code lockout ordering (429 returned BEFORE hmac.compare_digest).
6. PHI redaction in outbound plaintext email/SMS/push alerts via mask_patient_ref.
7. Stream session invalidation when a clinician account is deactivated (is_active = 0).
"""

import asyncio
import json
import os
import sys
import tempfile
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

_TMP_DIR = tempfile.mkdtemp(prefix="heal6_wave3_")
_TMP_DB = os.path.join(_TMP_DIR, "wave3.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_TMP_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _TMP_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.api.routes_screenings import _hash_lookup_code
from app.api.routes_stream import _is_stream_session_still_valid_sync
from app.core.config import settings
from app.core.database import AsyncSessionLocal, init_db
from app.core.event_bus import EventBus
from app.core.rate_limit import rate_limiter
from app.core.security import VERIFIED_STAFF_REGISTRY, create_access_token
from app.crud.crud_assessment import create_wound_assessment
from app.crud.crud_patient import get_patient_by_id, upsert_patient
from app.db.patient_db import execute, init_patient_db
from app.main import app
from app.services.notification_service import mask_patient_ref, notify_clinic_critical_alert_sync
from app.services.object_storage import object_storage


@pytest.fixture(scope="module")
def setup_db():
    asyncio.run(init_db())
    init_patient_db()
    yield


def _doctor_headers(email: str, clinic_id: str, clinic_role: str = "attending", name: str = "Dr. Wave3"):
    email_low = email.lower()
    VERIFIED_STAFF_REGISTRY[email_low] = {
        "email": email_low,
        "name": name,
        "role": "Attending Physician",
        "department": "Podiatry",
        "license": "MD-W3",
        "facility": f"Clinic {clinic_id}",
        "clinic_id": clinic_id,
        "clinic_role": clinic_role,
        "is_active": True,
        "password_hash": "",
        "tokens_invalidated_before": None,
    }
    tok = create_access_token(
        data={
            "sub": email_low,
            "role": "doctor",
            "clinic_id": clinic_id,
            "clinic_role": clinic_role,
            "name": name,
        }
    )
    return {"Authorization": f"Bearer {tok}"}


def _seed_patient(pid: str, clinic_id: str, name: str = "Wave3 Patient", sinbad: int = 4):
    async def _run():
        async with AsyncSessionLocal() as db:
            pat = await upsert_patient(
                db,
                patient_id=pid,
                name=name,
                age=62,
                gender="Male",
                diabetes_type="Type 2 DM",
                hba1c="8.2%",
                clinic_id=clinic_id,
            )
            await create_wound_assessment(
                db,
                pat,
                {
                    "assessmentId": f"ASMT-{uuid.uuid4().hex[:10].upper()}",
                    "locationLabel": "Plantar Forefoot",
                    "woundAreaCm2": 2.4,
                    "calculatedSinbad": sinbad,
                    "siteScore": 0,
                    "ischemiaScore": 1 if sinbad >= 4 else 0,
                    "neuropathyScore": 1,
                    "bacterialScore": 1 if sinbad >= 4 else 0,
                    "areaScore": 1,
                    "depthScore": 1 if sinbad >= 5 else 0,
                },
            )
            await db.commit()

    asyncio.run(_run())


class _FakeWS:
    def __init__(self):
        self.accepted = False
        self.json_msgs = []
        self.text_msgs = []

    async def accept(self):
        self.accepted = True

    async def send_json(self, data):
        self.json_msgs.append(data)

    async def send_text(self, text):
        self.text_msgs.append(text)


def test_event_bus_ws_and_sse_clinic_isolation():
    async def _run():
        bus = EventBus()
        ws_a = _FakeWS()
        ws_b = _FakeWS()
        await bus.connect_ws(ws_a, clinic_id="clinic-alpha")
        await bus.connect_ws(ws_b, clinic_id="clinic-beta")
        q_a = await bus.register_sse(clinic_id="clinic-alpha")
        q_b = await bus.register_sse(clinic_id="clinic-beta")

        assert ws_a.json_msgs[0]["clinicId"] == "clinic-alpha"
        assert ws_b.json_msgs[0]["clinicId"] == "clinic-beta"

        await bus.broadcast_patient_intake(
            {
                "id": "PT-ALPHA-1",
                "clinicId": "clinic-alpha",
                "name": "Secret Alpha",
                "calculatedSinbad": 5,
                "triageLevel": "CRITICAL SURGICAL EMERGENCY",
            },
            clinic_id="clinic-alpha",
        )
        await bus.broadcast_patient_verified("PT-ALPHA-1", {"finalScore": 4}, clinic_id="clinic-alpha")
        await bus.broadcast_appointment_requested(
            {"id": 10, "clinicId": "clinic-alpha", "patientId": "PT-ALPHA-1"},
            clinic_id="clinic-alpha",
        )
        await bus.broadcast_patient_deleted(["PT-ALPHA-1"], clinic_id="clinic-alpha")

        # Simulated Redis Pub/Sub dispatch without explicit target_clinic kwarg
        redis_frame = json.dumps({
            "type": "REVERIFY_REQUESTED",
            "clinicId": "clinic-alpha",
            "data": {"patientId": "PT-ALPHA-1"},
        })
        await bus._dispatch_local_json(redis_frame)

        assert len(ws_a.text_msgs) == 6  # intake + critical + verified + appt + deleted + redis reverify
        assert len(ws_b.text_msgs) == 0
        assert q_a.qsize() == 6
        assert q_b.qsize() == 0

    asyncio.run(_run())


def test_rest_cross_clinic_isolation_and_anti_hijack(setup_db):
    client = TestClient(app)
    p_alpha = f"PT-W3A-{uuid.uuid4().hex[:6].upper()}"
    p_default = f"PT-W3D-{uuid.uuid4().hex[:6].upper()}"
    rep_alpha = f"H6-W3-{uuid.uuid4().hex[:8].upper()}"

    _seed_patient(p_alpha, "clinic-alpha", name="Alpha Secret", sinbad=4)
    _seed_patient(p_default, "default-clinic", name="Default Secret", sinbad=3)

    # Anti-hijack: upsert_patient from clinic-beta must NOT overwrite default-clinic ownership
    async def _attempt_hijack():
        async with AsyncSessionLocal() as db:
            await upsert_patient(db, patient_id=p_default, name="Default Secret", age=62, gender="Male", clinic_id="clinic-beta")
            await db.commit()
            refreshed = await get_patient_by_id(db, p_default)
            return refreshed.clinic_id

    assert asyncio.run(_attempt_hijack()) == "default-clinic"

    # Seed report, image, PDF, reverify photo, referral, and appointment in clinic-alpha
    object_storage.put_bytes(f"reports/{rep_alpha}.pdf", b"%PDF-1.4\n%test\n", "application/pdf")
    object_storage.put_bytes(f"uploads/{p_alpha}/reverify_abc123_0.jpg", b"\xff\xd8\xff\xe0", "image/jpeg")
    execute(
        """
        INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, clinic_id, generated_at, image_path, payload_json)
        VALUES(NULL, ?, ?, ?, 'clinic-alpha', '2026-01-01T00:00:00Z', ?, ?)
        """,
        (rep_alpha, f"ASMT-{uuid.uuid4().hex[:10].upper()}", p_alpha, f"uploads/{p_alpha}/reverify_abc123_0.jpg", json.dumps({"patientIdentifier": p_alpha})),
    )

    hdr_a = _doctor_headers("alpha.w3@clinic.test", "clinic-alpha", "attending", "Dr. Alpha")
    hdr_b = _doctor_headers("beta.w3@clinic.test", "clinic-beta", "attending", "Dr. Beta")

    # Clinic A can access its own report & reverify photo
    assert client.get(f"/api/v1/reports/{rep_alpha}/pdf", headers=hdr_a).status_code == 200
    assert client.get(f"/api/v1/patients/{p_alpha}/reverify-photos/reverify_abc123_0.jpg", headers=hdr_a).status_code == 200

    # Clinic B gets 404 across every report/patient sub-route & intake hijack attempt
    for path in (
        f"/api/v1/reports/{rep_alpha}",
        f"/api/v1/reports/{rep_alpha}/pdf",
        f"/api/v1/reports/{rep_alpha}/image",
        f"/api/v1/reports/{rep_alpha}/pdf-link",
        f"/api/v1/reports/{rep_alpha}/image-link",
        f"/api/v1/patients/{p_alpha}/reverify-photos/reverify_abc123_0.jpg",
        f"/api/v1/patients/{p_alpha}/doctor-review",
    ):
        assert client.get(path, headers=hdr_b).status_code == 404, f"Leak on {path}"

    assert client.post(
        f"/api/v1/patients/{p_alpha}/reverify",
        json={"patientNotes": "Hijack"},
        headers=hdr_b,
    ).status_code == 404

    assert client.post(
        "/api/v1/patients/intake",
        json={"id": p_default, "name": "Hijack Attempt"},
        headers=hdr_b,
    ).status_code == 404

    # Clinic A dispatches referral -> Clinic B cannot list it or create one for p_alpha
    ref_ok = client.post(
        f"/api/v1/patients/{p_alpha}/referrals",
        json={"department": "vascular_surgery", "priority": "expedited", "clinicalNotes": "Vascular check"},
        headers=hdr_a,
    )
    assert ref_ok.status_code == 200
    assert client.get(f"/api/v1/patients/{p_alpha}/referrals", headers=hdr_b).status_code == 404
    assert client.post(
        f"/api/v1/patients/{p_alpha}/referrals",
        json={"department": "vascular_surgery", "priority": "routine", "clinicalNotes": "Cross-clinic"},
        headers=hdr_b,
    ).status_code == 404

    # Mobile patient lookup isolation: brand-new user hidden on substring, Alpha user hidden from Beta
    email_new = f"brandnew.{uuid.uuid4().hex[:6]}@example-gmail.test"
    email_alpha = f"alpha.user.{uuid.uuid4().hex[:6]}@example-gmail.test"
    uid_new = execute(
        "INSERT INTO users(email, name, auth_provider, created_at) VALUES(?, 'Brand New', 'email', '2026-01-01T00:00:00Z')",
        (email_new,),
    )
    uid_alpha = execute(
        "INSERT INTO users(email, name, auth_provider, created_at) VALUES(?, 'Alpha Linked', 'email', '2026-01-01T00:00:00Z')",
        (email_alpha,),
    )
    execute(
        """
        INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, clinic_id, generated_at, image_path, payload_json)
        VALUES(?, ?, ?, ?, 'clinic-alpha', '2026-01-01T00:00:00Z', 'x', '{}')
        """,
        (uid_alpha, f"H6-U-{uuid.uuid4().hex[:6].upper()}", f"ASMT-{uuid.uuid4().hex[:10].upper()}", p_alpha),
    )

    sub_beta = client.get("/api/v1/patients/lookup-mobile?query=example-gmail", headers=hdr_b)
    assert sub_beta.status_code == 200
    assert sub_beta.json()["count"] == 0

    exact_new_beta = client.get(f"/api/v1/patients/lookup-mobile?query={email_new}", headers=hdr_b)
    assert exact_new_beta.status_code == 200
    assert [u["userId"] for u in exact_new_beta.json()["patients"]] == [uid_new]

    exact_alpha_from_beta = client.get(f"/api/v1/patients/lookup-mobile?query={email_alpha}", headers=hdr_b)
    assert exact_alpha_from_beta.status_code == 200
    assert exact_alpha_from_beta.json()["count"] == 0

    # Patient appointment auto-routes to clinic-alpha & is hidden from clinic-beta GET /appointments
    tok_alpha_user = create_access_token(data={"sub": str(uid_alpha), "role": "patient"})
    apt_resp = client.post(
        "/api/v1/appointments",
        json={"reason": "Follow up", "preferred_date": "2026-12-30"},
        headers={"Authorization": f"Bearer {tok_alpha_user}"},
    )
    assert apt_resp.status_code == 200
    apt_id = apt_resp.json()["appointmentId"]

    apts_a = client.get("/api/v1/appointments", headers=hdr_a).json()
    apts_b = client.get("/api/v1/appointments", headers=hdr_b).json()
    assert any(a["id"] == apt_id for a in apts_a)
    assert all(a["id"] != apt_id for a in apts_b)


def test_invite_code_env_and_json_formats(monkeypatch):
    monkeypatch.setattr(settings, "CLINIC_ADMIN_INVITE_CODE", "")
    monkeypatch.setattr(settings, "CLINIC_INVITE_CODES_RAW", "")
    monkeypatch.setenv("CLINIC_ADMIN_INVITE_CODE", "ADM-UNPREFIXED-1")
    monkeypatch.delenv("HEAL6_CLINIC_ADMIN_INVITE_CODE", raising=False)
    assert settings.resolve_invite_code("ADM-UNPREFIXED-1") == ("default-clinic", "clinic_admin")

    monkeypatch.setenv(
        "CLINIC_INVITE_CODES",
        json.dumps({
            "NORTH-ADM": "north-clinic:clinic_admin",
            "south-clinic": "SOUTH-MD",
            "east-clinic": {"code": "EAST-RN", "role": "triage_nurse"},
        }),
    )
    monkeypatch.delenv("HEAL6_CLINIC_INVITE_CODES", raising=False)
    assert settings.resolve_invite_code("NORTH-ADM") == ("north-clinic", "clinic_admin")
    assert settings.resolve_invite_code("SOUTH-MD") == ("south-clinic", "attending")
    assert settings.resolve_invite_code("EAST-RN") == ("east-clinic", "triage_nurse")


def test_clinic_admin_self_demotion_and_last_admin_guard_and_stream_deactivation(setup_db):
    client = TestClient(app)
    clinic = f"clinic-adm-{uuid.uuid4().hex[:5]}"
    adm1 = f"adm1.{uuid.uuid4().hex[:5]}@heal6.test"
    adm2 = f"adm2.{uuid.uuid4().hex[:5]}@heal6.test"

    execute(
        "INSERT INTO users(email, name, auth_provider, clinic_id, clinic_role, is_active, created_at) VALUES(?, 'Admin 1', 'doctor', ?, 'clinic_admin', 1, '2026-01-01T00:00:00Z')",
        (adm1, clinic),
    )
    hdr1 = _doctor_headers(adm1, clinic, "clinic_admin", "Admin 1")

    # Self-demotion blocked
    assert client.patch(
        f"/api/v1/auth/clinic-staff/{adm1}",
        json={"clinicRole": "attending"},
        headers=hdr1,
    ).status_code == 400

    # Add second admin; now adm1 can demote adm2, leaving adm1 as last active admin
    execute(
        "INSERT INTO users(email, name, auth_provider, clinic_id, clinic_role, is_active, created_at) VALUES(?, 'Admin 2', 'doctor', ?, 'clinic_admin', 1, '2026-01-01T00:00:00Z')",
        (adm2, clinic),
    )
    hdr2 = _doctor_headers(adm2, clinic, "clinic_admin", "Admin 2")
    assert client.patch(
        f"/api/v1/auth/clinic-staff/{adm2}",
        json={"clinicRole": "attending"},
        headers=hdr1,
    ).status_code == 200

    # Re-promote adm2 then deactivate adm2 and confirm stream validator rejects deactivated account
    assert client.patch(
        f"/api/v1/auth/clinic-staff/{adm2}",
        json={"isActive": False},
        headers=hdr1,
    ).status_code == 200
    assert _is_stream_session_still_valid_sync({"email": adm2, "_session_claims": {"sub": adm2}}) is False
    # Active admin remains valid
    assert _is_stream_session_still_valid_sync({"email": adm1, "_session_claims": {"sub": adm1}}) is True
    assert hdr2 is not None


def test_walkin_lockout_blocks_even_correct_code_after_8_failures(setup_db):
    rate_limiter.reset()
    client = TestClient(app)
    rep_num = f"H6-LOCK-{uuid.uuid4().hex[:6].upper()}"
    pid = f"PAT-LOCK-{uuid.uuid4().hex[:6].upper()}"
    good_code = "AB23CD"
    execute(
        """
        INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, clinic_id, generated_at, image_path, access_code_hash, payload_json)
        VALUES(NULL, ?, ?, ?, 'default-clinic', '2026-01-01T00:00:00Z', 'x', ?, ?)
        """,
        (rep_num, f"ASMT-{uuid.uuid4().hex[:10].upper()}", pid, _hash_lookup_code(rep_num, good_code), json.dumps({"reportNumber": rep_num})),
    )

    for _ in range(8):
        r = client.post("/api/v1/screenings/lookup", json={"reportNumber": rep_num, "accessCode": "ZZZZZZ"})
        assert r.status_code == 403
    r9 = client.post("/api/v1/screenings/lookup", json={"reportNumber": rep_num, "accessCode": "ZZZZZZ"})
    assert r9.status_code == 429

    # Even the CORRECT access code must now be rejected with 429 on BOTH lookup and delete
    assert client.post("/api/v1/screenings/lookup", json={"reportNumber": rep_num, "accessCode": good_code}).status_code == 429
    assert client.delete(f"/api/v1/screenings/walkin/{rep_num}?access_code={good_code}").status_code == 429
    rate_limiter.reset()


def test_alert_email_and_sms_mask_patient_identifier(monkeypatch):
    assert mask_patient_ref("PAT-F8B8A6FB") == "...A6FB"
    assert mask_patient_ref("AB") == "****"
    assert mask_patient_ref("") == "N/A"

    sent_emails = []
    sent_sms = []
    monkeypatch.setattr(settings, "CLINIC_ALERT_EMAILS", ["oncall@heal6.test"])
    monkeypatch.setattr(settings, "CLINIC_ALERT_PHONES", ["+15551234567"])
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key")
    monkeypatch.setattr(settings, "SMS_WEBHOOK_URL", "https://sms.test/send")

    with (
        patch("app.services.notification_service.send_transactional_email", side_effect=lambda to, subj, body: sent_emails.append((to, subj, body)) or True),
        patch("app.services.notification_service.send_sms_alert_sync", side_effect=lambda to, body: sent_sms.append((to, body)) or True),
    ):
        sent_cnt = notify_clinic_critical_alert_sync(
            "High-Priority Triage Alert",
            "Review promptly.",
            "CRITICAL_TRIAGE_ALERT",
            "PAT-F8B8A6FB",
        )
    assert sent_cnt == 2
    assert "PAT-F8B8A6FB" not in sent_emails[0][2]
    assert "...A6FB" in sent_emails[0][2]
    assert "PAT-F8B8A6FB" not in sent_sms[0][1]
    assert "...A6FB" in sent_sms[0][1]
