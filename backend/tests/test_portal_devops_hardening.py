"""
Heal6 Doctor Web Portal & Public Cloud DevOps Hardening Regression Suite
========================================================================
Verifies:
1. Multi-tenant clinic_id isolation across patients, queue, verify, FHIR, and audit logs.
2. Clinician RBAC (clinic_admin, attending, triage_nurse), clinic-staff management & deactivation.
3. Seeded production doctor DB persistence & password-reset request.
4. Patient demographics PATCH, permanent DELETE (?confirm=true), and duplicate chart merge.
5. Server pagination X-Total-Count, compact_list reverifyPhotos stripping, and server-wide analytics summary.
6. Appointment filtering/pagination + X-Total-Count.
7. Anti-spoofing resolve_public_base_url() Host-header check, SMS dispatch, and JsonLogFormatter.
"""

import asyncio
import json
import logging
import os
import sys
import tempfile
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

_TMP_DIR = tempfile.mkdtemp(prefix="heal6_portal_devops_")
_TMP_DB = os.path.join(_TMP_DIR, "portal_devops.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_TMP_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _TMP_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.core.config import resolve_public_base_url, settings
from app.core.database import AsyncSessionLocal, init_db
from app.core.logging_config import JsonLogFormatter
from app.core.security import (
    VERIFIED_STAFF_REGISTRY,
    create_access_token,
    ensure_seeded_staff_in_db_sync,
)
from app.crud.crud_assessment import create_wound_assessment
from app.crud.crud_patient import upsert_patient
from app.db.patient_db import execute, fetchone, init_patient_db
from app.main import app
from app.services.notification_service import send_sms_alert_sync


@pytest.fixture(scope="module")
def setup_db():
    asyncio.run(init_db())
    init_patient_db()
    yield


def _doctor_headers(email: str, clinic_id: str, clinic_role: str, name: str = "Dr. Test"):
    VERIFIED_STAFF_REGISTRY[email.lower()] = {
        "email": email.lower(),
        "name": name,
        "role": "Attending Physician",
        "department": "Podiatry",
        "license": "MD-999",
        "facility": f"Facility {clinic_id}",
        "clinic_id": clinic_id,
        "clinic_role": clinic_role,
        "is_active": True,
        "password_hash": "",
        "tokens_invalidated_before": None,
    }
    tok = create_access_token(
        data={
            "sub": email.lower(),
            "role": "doctor",
            "clinic_id": clinic_id,
            "clinic_role": clinic_role,
            "name": name,
        },
    )
    return {"Authorization": f"Bearer {tok}"}


def _seed_patient_and_assessment(pid: str, clinic_id: str, name: str = "Patient One", sinbad: int = 2, area: float = 1.8):
    async def _run():
        async with AsyncSessionLocal() as db:
            patient = await upsert_patient(
                db,
                patient_id=pid,
                name=name,
                age=58,
                gender="Male",
                diabetes_type="Type 2 DM",
                hba1c="8.4%",
                clinic_id=clinic_id,
            )
            await create_wound_assessment(
                db,
                patient,
                {
                    "assessmentId": f"ASMT-{uuid.uuid4().hex[:10].upper()}",
                    "locationLabel": "Plantar Forefoot",
                    "arucoDetected": True,
                    "woundAreaCm2": area,
                    "infectionRiskPercent": 65.0 if sinbad >= 4 else 25.0,
                    "calculatedSinbad": sinbad,
                    "siteScore": 0,
                    "ischemiaScore": 1 if sinbad >= 4 else 0,
                    "neuropathyScore": 1,
                    "bacterialScore": 1 if sinbad >= 4 else 0,
                    "areaScore": 1 if area >= 1.0 else 0,
                    "depthScore": 1 if sinbad >= 5 else 0,
                    "aiAnalysis": {
                        "reverifyPhotos": [
                            {"filename": "angle1.jpg", "thumbnail": "data:image/jpeg;base64,/9j/4AAQ"}
                        ]
                    },
                },
            )
            await db.commit()

    asyncio.run(_run())


def test_multi_tenant_clinic_isolation(setup_db):
    p_a = f"PT-CA-{uuid.uuid4().hex[:6].upper()}"
    p_b = f"PT-CB-{uuid.uuid4().hex[:6].upper()}"
    _seed_patient_and_assessment(p_a, "clinic-alpha", name="Alpha Patient", sinbad=4)
    _seed_patient_and_assessment(p_b, "clinic-beta", name="Beta Patient", sinbad=2)

    hdr_a = _doctor_headers("doc.a@alpha.health", "clinic-alpha", "attending", "Dr. Alpha")
    hdr_b = _doctor_headers("doc.b@beta.health", "clinic-beta", "attending", "Dr. Beta")

    client = TestClient(app)

    q_a = client.get("/api/v1/patients/queue", headers=hdr_a)
    assert q_a.status_code == 200
    assert "X-Total-Count" in q_a.headers
    ids_a = [item["id"] for item in q_a.json()]
    assert p_a in ids_a
    assert p_b not in ids_a

    # Compact list strips heavy reverifyPhotos array and preserves reverifyPhotoCount
    row_a = next(item for item in q_a.json() if item["id"] == p_a)
    assert "reverifyPhotos" not in row_a or not row_a["reverifyPhotos"]
    assert row_a.get("reverifyPhotoCount", 0) >= 1

    # Same-clinic access succeeds (200)
    assert client.get(f"/api/v1/patients/{p_a}", headers=hdr_a).status_code == 200
    assert client.get(f"/api/v1/fhir/Bundle/{p_a}", headers=hdr_a).status_code == 200

    # Cross-tenant detail, verify, and FHIR export return anti-enumeration 404
    assert client.get(f"/api/v1/patients/{p_b}", headers=hdr_a).status_code == 404
    assert client.get(f"/api/v1/patients/{p_a}", headers=hdr_b).status_code == 404
    assert client.post(
        f"/api/v1/patients/{p_b}/verify",
        json={"finalScore": 3, "verifiedSite": False},
        headers=hdr_a,
    ).status_code == 404
    assert client.get(f"/api/v1/fhir/Bundle/{p_b}", headers=hdr_a).status_code == 404

    # Audit logs are strictly tenant-scoped
    logs_b = client.get("/api/v1/auth/audit-logs", headers=hdr_b)
    assert logs_b.status_code == 200
    assert all(ev.get("targetId") != p_a for ev in logs_b.json().get("events", []))


def test_clinician_rbac_staff_management_and_seeded_reset(setup_db):
    client = TestClient(app)

    admin_email = f"admin.rbac.{uuid.uuid4().hex[:6]}@heal6.health"
    nurse_email = f"nurse.{uuid.uuid4().hex[:6]}@heal6.health"
    clinic = "clinic-rbac"

    admin_hdr = _doctor_headers(admin_email, clinic, "clinic_admin", "Dr. Admin")
    execute(
        """
        INSERT INTO users (email, name, role, department, license, facility, password_hash, auth_provider, clinic_id, clinic_role, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'doctor', ?, ?, 1, '2026-01-01T00:00:00Z')
        """,
        (admin_email, "Dr. Admin", "Clinic Admin", "Podiatry", "MD-ADM", "Clinic RBAC", "x", clinic, "clinic_admin"),
    )
    execute(
        """
        INSERT INTO users (email, name, role, department, license, facility, password_hash, auth_provider, clinic_id, clinic_role, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'doctor', ?, ?, 1, '2026-01-01T00:00:00Z')
        """,
        (nurse_email, "Nurse Triage", "Triage Nurse", "Podiatry", "RN-1", "Clinic RBAC", "x", clinic, "triage_nurse"),
    )
    nurse_hdr = _doctor_headers(nurse_email, clinic, "triage_nurse", "Nurse Triage")

    pid = f"PT-RBAC-{uuid.uuid4().hex[:6].upper()}"
    _seed_patient_and_assessment(pid, clinic, name="RBAC Patient", sinbad=3)

    # Nurse cannot verify, delete, inspect audit logs, or access clinic-staff admin API
    assert client.post(
        f"/api/v1/patients/{pid}/verify",
        json={"finalScore": 2},
        headers=nurse_hdr,
    ).status_code == 403
    assert client.delete(f"/api/v1/patients/{pid}?confirm=true", headers=nurse_hdr).status_code == 403
    assert client.get("/api/v1/auth/audit-logs", headers=nurse_hdr).status_code == 403
    assert client.get("/api/v1/auth/clinic-staff", headers=nurse_hdr).status_code == 403

    # Admin lists clinic staff, promotes or deactivates nurse
    staff_resp = client.get("/api/v1/auth/clinic-staff", headers=admin_hdr)
    assert staff_resp.status_code == 200
    emails = [m["email"] for m in staff_resp.json()["staff"]]
    assert nurse_email in emails

    deact_resp = client.patch(
        f"/api/v1/auth/clinic-staff/{nurse_email}",
        json={"isActive": False},
        headers=admin_hdr,
    )
    assert deact_resp.status_code == 200
    assert deact_resp.json()["isActive"] is False

    # Deactivated clinician token is immediately rejected
    assert client.get("/api/v1/patients/queue", headers=nurse_hdr).status_code in (401, 403)

    # Seeded production doctor persistence + password reset request
    ensure_seeded_staff_in_db_sync()
    seeded_row = fetchone("SELECT email, clinic_role FROM users WHERE LOWER(email) = 'dr.sharma@heal6.health'")
    assert seeded_row is not None
    reset_resp = client.post(
        "/api/v1/auth/password-reset-request",
        json={"email": "dr.sharma@heal6.health"},
    )
    assert reset_resp.status_code == 200


def test_patient_patch_delete_merge_analytics_and_appointments(setup_db):
    clinic = "clinic-ops"
    doc_hdr = _doctor_headers("doc.ops@heal6.health", clinic, "attending", "Dr. Ops")
    client = TestClient(app)

    p1 = f"PT-OP1-{uuid.uuid4().hex[:6].upper()}"
    p2 = f"PT-OP2-{uuid.uuid4().hex[:6].upper()}"
    _seed_patient_and_assessment(p1, clinic, name="Primary Chart", sinbad=5, area=3.2)
    _seed_patient_and_assessment(p2, clinic, name="Duplicate Chart", sinbad=2, area=1.1)

    # PATCH demographics
    patch_resp = client.patch(
        f"/api/v1/patients/{p1}",
        json={"name": "Primary Chart Updated", "hba1c": "9.1%", "age": 61},
        headers=doc_hdr,
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["patient"]["name"] == "Primary Chart Updated"
    assert patch_resp.json()["patient"]["hba1c"] == "9.1%"

    # Server analytics summary covers clinic records accurately
    sum_resp = client.get("/api/v1/patients/analytics/summary?cohort=critical", headers=doc_hdr)
    assert sum_resp.status_code == 200
    assert sum_resp.json()["count"] >= 1
    assert sum_resp.json()["totalBase"] >= 2

    # Merge p2 -> p1
    merge_resp = client.post(
        f"/api/v1/patients/{p1}/merge",
        json={"sourcePatientId": p2},
        headers=doc_hdr,
    )
    assert merge_resp.status_code == 200
    assert client.get(f"/api/v1/patients/{p2}", headers=doc_hdr).status_code == 404

    # Delete requires confirm=true
    assert client.delete(f"/api/v1/patients/{p1}", headers=doc_hdr).status_code == 400
    del_ok = client.delete(f"/api/v1/patients/{p1}?confirm=true", headers=doc_hdr)
    assert del_ok.status_code == 200
    assert client.get(f"/api/v1/patients/{p1}", headers=doc_hdr).status_code == 404

    # Appointments pagination & status filtering returns X-Total-Count
    appt_resp = client.get("/api/v1/appointments/doctor?limit=10&offset=0", headers=doc_hdr)
    assert appt_resp.status_code == 200
    assert "X-Total-Count" in appt_resp.headers


def test_public_base_url_anti_spoofing_sms_and_json_logging(monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "")
    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
    monkeypatch.setattr(settings, "ALLOWED_PUBLIC_HOSTS", "doctor.heal6.health")

    spoofed_req = SimpleNamespace(
        base_url="http://backend:8000/",
        headers={"x-forwarded-host": "evil-attacker.com", "x-forwarded-proto": "https"},
        client=SimpleNamespace(host="10.0.0.5"),
    )
    resolved_spoof = resolve_public_base_url(spoofed_req)
    assert "evil-attacker.com" not in resolved_spoof

    valid_req = SimpleNamespace(
        base_url="http://backend:8000/",
        headers={"x-forwarded-host": "doctor.heal6.health", "x-forwarded-proto": "https"},
        client=SimpleNamespace(host="10.0.0.5"),
    )
    assert resolve_public_base_url(valid_req) == "https://doctor.heal6.health"

    # Mock SMS dispatch via webhook
    monkeypatch.setattr(settings, "SMS_WEBHOOK_URL", "https://sms.example.local/send")
    monkeypatch.setattr(settings, "SMS_WEBHOOK_TOKEN", "test-token")
    monkeypatch.setattr(settings, "TWILIO_ACCOUNT_SID", "")
    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.post.return_value = SimpleNamespace(status_code=200)
    with patch("app.services.notification_service.httpx.Client", return_value=mock_client):
        assert send_sms_alert_sync("+919876543210", "Critical DFU Alert") is True
        mock_client.post.assert_called_once()

    # JsonLogFormatter produces valid single-line JSON
    fmt = JsonLogFormatter()
    rec = logging.LogRecord("heal6.test", logging.INFO, __file__, 1, "clinic event %s", ("ok",), None)
    parsed = json.loads(fmt.format(rec))
    assert parsed["level"] == "INFO"
    assert parsed["message"] == "clinic event ok"
