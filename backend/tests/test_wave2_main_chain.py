"""
Heal6 Wave 2 Main-Chain Regression Suite
========================================
Verifies:
1. Follow-up scans do NOT wipe existing age, HbA1c, diabetes_type, gender, or real patient name.
2. Merging a walk-in (user_id=NULL) chart into a registered user's chart propagates user_id so
   the patient is never locked out with HTTP 403 on future screenings/appointments.
3. Queue & registry server search matches hba1c, diabetes_type, and reportNumber with synced X-Total-Count.
4. PATCH /api/v1/patients/{id} and POST /api/v1/patients/{id}/referrals rebuild the stored PDF bytes.
5. Authenticated patient submitting a random PAT-... ID is canonicalized to their existing PT-{uid} chart.
6. PATCH /api/v1/appointments/{id} without notes preserves existing appointment notes.
"""

import asyncio
import io
import json
import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from PIL import Image

_TMP_DIR = tempfile.mkdtemp(prefix="heal6_wave2_")
_TMP_DB = os.path.join(_TMP_DIR, "wave2.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_TMP_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _TMP_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.api.routes_patients import add_or_update_patient_in_db
from app.core.database import AsyncSessionLocal, init_db
from app.core.security import (
    VERIFIED_STAFF_REGISTRY,
    assert_patient_identifier_claimable_sync,
    create_access_token,
)
from app.crud.crud_assessment import create_wound_assessment
from app.crud.crud_patient import get_patient_by_id, upsert_patient
from app.db.patient_db import execute, fetchone, init_patient_db
from app.main import app
from app.services.object_storage import object_storage


@pytest.fixture(scope="module")
def setup_db():
    asyncio.run(init_db())
    init_patient_db()
    yield


def _doctor_headers(email: str, clinic_id: str = "clinic-w2", role: str = "attending"):
    VERIFIED_STAFF_REGISTRY[email.lower()] = {
        "email": email.lower(),
        "name": "Dr. Wave2",
        "role": "Attending Physician",
        "department": "Podiatry",
        "license": "MD-W2",
        "facility": "Heal6 Wave2",
        "clinic_id": clinic_id,
        "clinic_role": role,
        "is_active": True,
        "password_hash": "",
        "tokens_invalidated_before": None,
    }
    tok = create_access_token(
        data={
            "sub": email.lower(),
            "role": "doctor",
            "clinic_id": clinic_id,
            "clinic_role": role,
            "name": "Dr. Wave2",
        }
    )
    return {"Authorization": f"Bearer {tok}"}


def _patient_headers(user_id: int, email: str):
    tok = create_access_token(
        data={"sub": str(user_id), "email": email, "role": "patient"}
    )
    return {"Authorization": f"Bearer {tok}"}


def _make_jpeg_bytes() -> bytes:
    import numpy as np
    rng = np.random.default_rng(42)
    arr = rng.integers(90, 210, size=(600, 800, 3), dtype=np.uint8)
    arr[:, :, 0] = np.clip(arr[:, :, 0] + 25, 0, 255)
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def test_followup_scan_preserves_existing_demographics(setup_db):
    pid = f"PT-W2D-{uuid.uuid4().hex[:6].upper()}"

    async def _run():
        async with AsyncSessionLocal() as db:
            await add_or_update_patient_in_db(
                db,
                {
                    "id": pid,
                    "name": "Ramesh Kumar",
                    "age": 64,
                    "gender": "Male",
                    "diabetesType": "Type 2 DM (10 yrs)",
                    "hba1c": "8.7%",
                    "clinicId": "clinic-w2",
                    "locationLabel": "Plantar Forefoot",
                    "woundAreaCm2": 1.4,
                    "calculatedSinbad": 2,
                },
            )
            # Follow-up scan omits age, HbA1c, diabetesType, gender, and uses placeholder name
            await add_or_update_patient_in_db(
                db,
                {
                    "id": pid,
                    "name": "Walk-In Patient",
                    "age": "",
                    "gender": "Unknown",
                    "diabetesType": "Not recorded",
                    "hba1c": "",
                    "clinicId": "clinic-w2",
                    "locationLabel": "Plantar Forefoot",
                    "woundAreaCm2": 1.1,
                    "calculatedSinbad": 1,
                },
            )
            pat = await get_patient_by_id(db, pid)
            assert pat is not None
            assert pat.name == "Ramesh Kumar"
            assert pat.age == 64
            assert pat.gender == "Male"
            assert pat.diabetes_type == "Type 2 DM (10 yrs)"
            assert pat.hba1c == "8.7%"

    asyncio.run(_run())


def test_merge_walkin_into_mobile_user_prevents_403_lockout(setup_db):
    client = TestClient(app)
    doc_hdr = _doctor_headers("doc.merge@heal6.test", "clinic-w2")
    now = datetime.now(timezone.utc).isoformat()
    uid = 80000 + int(uuid.uuid4().hex[:4], 16) % 9000
    email = f"w2-merge-{uid}@heal6.test"
    execute(
        "INSERT OR REPLACE INTO users(id, email, name, auth_provider, created_at) VALUES(?, ?, ?, ?, ?)",
        (uid, email, "Merge Patient", "email", now),
    )

    target_pid = f"PT-{uid}"
    walkin_pid = f"PAT-{uuid.uuid4().hex[:6].upper()}"
    walkin_rep = f"H6-20261222-{uuid.uuid4().hex[:6].upper()}"

    async def _seed():
        async with AsyncSessionLocal() as db:
            p_target = await upsert_patient(db, target_pid, "Merge Patient", 55, "Female", "Type 2 DM", "7.8%", "clinic-w2")
            p_walkin = await upsert_patient(db, walkin_pid, "Merge Patient Walkin", 55, "Female", "Type 2 DM", "7.8%", "clinic-w2")
            await create_wound_assessment(db, p_target, {"assessmentId": f"ASMT-{uuid.uuid4().hex[:8].upper()}", "calculatedSinbad": 2})
            await create_wound_assessment(db, p_walkin, {"assessmentId": f"ASMT-{uuid.uuid4().hex[:8].upper()}", "calculatedSinbad": 3})
            await db.commit()

    asyncio.run(_seed())
    execute(
        "INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, generated_at, payload_json, image_path) "
        "VALUES(NULL, ?, ?, ?, ?, ?, ?)",
        (walkin_rep, f"ASMT-{uuid.uuid4().hex[:8].upper()}", walkin_pid, now, json.dumps({"patientIdentifier": walkin_pid}), ""),
    )

    merge_resp = client.post(
        f"/api/v1/patients/{target_pid}/merge",
        json={"sourcePatientId": walkin_pid},
        headers=doc_hdr,
    )
    assert merge_resp.status_code == 200

    # Merged row must now be owned by uid (never left user_id=NULL)
    row = fetchone("SELECT user_id, patient_identifier FROM mobile_reports WHERE report_number = ?", (walkin_rep,))
    assert row is not None
    assert int(row["user_id"]) == uid
    assert row["patient_identifier"] == target_pid

    # Patient can still claim target_pid without HTTP 403!
    assert_patient_identifier_claimable_sync(uid, target_pid)


def test_queue_search_matches_hba1c_diabetes_and_report_number(setup_db):
    client = TestClient(app)
    doc_hdr = _doctor_headers("doc.search@heal6.test", "clinic-w2-search")
    uniq_hb = f"11.{uuid.uuid4().hex[:2]}%"
    uniq_dm = f"Gestational-{uuid.uuid4().hex[:5]}"
    uniq_rep = f"H6-W2S-{uuid.uuid4().hex[:6].upper()}"
    pid = f"PT-W2S-{uuid.uuid4().hex[:6].upper()}"

    async def _seed():
        async with AsyncSessionLocal() as db:
            p = await upsert_patient(db, pid, "Searchable Patient", 49, "Female", uniq_dm, uniq_hb, "clinic-w2-search")
            await create_wound_assessment(
                db,
                p,
                {
                    "assessmentId": f"ASMT-{uuid.uuid4().hex[:8].upper()}",
                    "calculatedSinbad": 2,
                    "actionPlan": {"reportNumber": uniq_rep},
                },
            )
            await db.commit()

    asyncio.run(_seed())

    for q in (uniq_hb, uniq_dm, uniq_rep):
        res = client.get(f"/api/v1/patients/queue?search={q}", headers=doc_hdr)
        assert res.status_code == 200
        ids = [r["id"] for r in res.json()]
        assert pid in ids, f"Expected {pid} when searching for {q}, got {ids}"
        assert int(res.headers.get("X-Total-Count", "0")) == len(res.json())


def test_demographics_patch_and_referral_rebuild_pdf(setup_db):
    client = TestClient(app)
    doc_hdr = _doctor_headers("doc.pdf@heal6.test", "clinic-w2-pdf")
    pid = f"PT-W2PDF-{uuid.uuid4().hex[:6].upper()}"
    rep_num = f"H6-PDF-{uuid.uuid4().hex[:6].upper()}"
    now = datetime.now(timezone.utc).isoformat()

    async def _seed():
        async with AsyncSessionLocal() as db:
            p = await upsert_patient(db, pid, "Old Name", 60, "Male", "Type 2 DM", "7.0%", "clinic-w2-pdf")
            await create_wound_assessment(
                db,
                p,
                {
                    "assessmentId": f"ASMT-{uuid.uuid4().hex[:8].upper()}",
                    "calculatedSinbad": 3,
                    "actionPlan": {"reportNumber": rep_num},
                },
            )
            await db.commit()

    asyncio.run(_seed())
    execute(
        "INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, generated_at, payload_json, image_path) "
        "VALUES(NULL, ?, ?, ?, ?, ?, ?)",
        (
            rep_num,
            f"ASMT-{uuid.uuid4().hex[:8].upper()}",
            pid,
            now,
            json.dumps({
                "reportNumber": rep_num,
                "patientIdentifier": pid,
                "generatedAt": now,
                "profile": {"name": "Old Name", "age": 60, "gender": "Male", "diabetesType": "Type 2 DM", "hba1c": "7.0%"},
                "sinbadBreakdown": {"totalScore": 3, "maxPossibleScore": 6},
                "aiDiagnostics": {"calculatedAreaCm2": 1.5, "woundDetected": True},
            }),
            "",
        ),
    )

    patch_resp = client.patch(
        f"/api/v1/patients/{pid}",
        json={"name": "Corrected Name", "hba1c": "9.4%", "locationLabel": "Midfoot Arch"},
        headers=doc_hdr,
    )
    assert patch_resp.status_code == 200
    pdf_after_patch = object_storage.get_bytes(f"reports/{rep_num}.pdf")
    assert pdf_after_patch and pdf_after_patch.startswith(b"%PDF")

    ref_resp = client.post(
        f"/api/v1/patients/{pid}/referrals",
        json={
            "department": "vascular_surgery",
            "priority": "stat",
            "clinicalNotes": "Urgent duplex arterial mapping requested.",
            "patientName": "Corrected Name",
            "sinbadScore": 3,
            "woundAreaCm2": 1.5,
            "infectionRiskPercent": 45.0,
        },
        headers=doc_hdr,
    )
    assert ref_resp.status_code == 200
    pdf_after_ref = object_storage.get_bytes(f"reports/{rep_num}.pdf")
    assert pdf_after_ref and pdf_after_ref.startswith(b"%PDF")
    assert len(pdf_after_ref) >= len(pdf_after_patch)


def test_authenticated_screening_canonicalizes_random_pat_id(setup_db):
    client = TestClient(app)
    now = datetime.now(timezone.utc).isoformat()
    uid = 90000 + int(uuid.uuid4().hex[:4], 16) % 9000
    email = f"w2-canon-{uid}@heal6.test"
    execute(
        "INSERT OR REPLACE INTO users(id, email, name, auth_provider, created_at) VALUES(?, ?, ?, ?, ?)",
        (uid, email, "Canonical Patient", "email", now),
    )
    existing_pid = f"PT-{uid}"
    execute(
        "INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, generated_at, payload_json, image_path) "
        "VALUES(?, ?, ?, ?, ?, ?, ?)",
        (uid, f"H6-C-{uuid.uuid4().hex[:6].upper()}", f"ASMT-{uuid.uuid4().hex[:8].upper()}", existing_pid, now, "{}", ""),
    )

    import numpy as np
    fake_task1 = {
        "prediction": "Abnormal(Ulcer)",
        "is_ulcer": True,
        "confidence": 91.4,
        "infection_probability": 0.76,
    }
    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[220:320, 320:420] = 1
    fake_seg = {
        "mask_pixel_count": 10000,
        "total_wound_pixels": 10000,
        "is_wound_detected": True,
        "coverage_percentage": 2.1,
        "tissue_breakdown": {"granulation": 55.0, "slough": 30.0, "necrotic": 15.0},
        "mask_image_base64": "",
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "wound_roi": {"x": 320, "y": 220, "width": 100, "height": 100},
        "raw_mask_np": raw_mask,
    }
    with (
        patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
        patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
        patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.8}),
        patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
    ):
        resp = client.post(
            "/api/v1/screenings",
            headers=_patient_headers(uid, email),
            data={
                "patient_identifier": "PAT-RANDOM1234",
                "clinical_data": json.dumps({
                    "name": "Canonical Patient",
                    "age": 52,
                    "gender": "Male",
                    "diabetesType": "Type 2 Diabetes",
                    "consentAccepted": True,
                }),
            },
            files={"image": ("foot.jpg", _make_jpeg_bytes(), "image/jpeg")},
        )
    assert resp.status_code == 200, resp.text
    assert resp.json().get("patientIdentifier") == existing_pid


def test_appointment_reschedule_without_notes_preserves_existing_notes(setup_db):
    client = TestClient(app)
    now = datetime.now(timezone.utc).isoformat()
    uid = 70000 + int(uuid.uuid4().hex[:4], 16) % 9000
    email = f"w2-appt-{uid}@heal6.test"
    execute(
        "INSERT OR REPLACE INTO users(id, email, name, auth_provider, created_at) VALUES(?, ?, ?, ?, ?)",
        (uid, email, "Appt Patient", "email", now),
    )
    hdr = _patient_headers(uid, email)
    create_resp = client.post(
        "/api/v1/appointments",
        headers=hdr,
        json={
            "patient_identifier": f"PT-{uid}",
            "patient_name": "Appt Patient",
            "reason": "Ulcer Review",
            "preferred_date": "2026-12-28",
            "preferred_time": "10:00 AM",
            "notes": "Original clinical notes must persist",
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    appt_id = create_resp.json()["id"]

    patch_resp = client.patch(
        f"/api/v1/appointments/{appt_id}",
        headers=hdr,
        json={"preferred_date": "2026-12-30", "preferred_time": "02:00 PM", "status": "RESCHEDULED"},
    )
    assert patch_resp.status_code == 200
    saved_row = fetchone("SELECT notes, preferred_date, preferred_time, status FROM appointments WHERE id = ?", (appt_id,))
    assert saved_row is not None
    assert saved_row["notes"] == "Original clinical notes must persist"
    assert saved_row["preferred_date"] == "2026-12-30"
    assert saved_row["status"] == "RESCHEDULED"
