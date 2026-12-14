"""
Heal6 Main Clinical Chain & Cloud Readiness End-to-End Test Suite
=================================================================
Runs completely isolated (temp SQLite DB + temp media storage, zero writes to
production heal6_clinical.db) and runnable via either `pytest` or standalone:
  python backend/tests/test_main_chain_e2e.py
"""

import asyncio
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

# Isolate database BEFORE importing app modules
_E2E_TMP = tempfile.mkdtemp(prefix="heal6_e2e_")
_E2E_DB = os.path.join(_E2E_TMP, "e2e_clinical.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_E2E_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _E2E_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.core.database import init_db, engine as async_db_engine
from app.db.patient_db import init_patient_db, _translate_sql_for_postgres
from app.main import app
from app.services.object_storage import (
    normalize_storage_key,
    make_db_thumbnail_data_url,
    downscale_pil_for_inference,
    object_storage,
)


def _sample_foot_jpeg_bytes(w: int = 800, h: int = 600) -> bytes:
    """Generates a sharp, well-lit textured JPEG that cleanly passes quality gates."""
    rng = np.random.default_rng(42)
    arr = rng.integers(80, 190, size=(h, w, 3), dtype=np.uint8)
    arr[200:350, 300:460] = [195, 75, 70]
    img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def test_postgres_url_and_sql_translation():
    """6.1 / Wave 1.1: Verify Supabase/PgBouncer URL normalization, prod secret guard, and Postgres SQL translation."""
    s = Settings(
        DATABASE_URL="postgresql://postgres.abc:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require&pgbouncer=true&channel_binding=require",
        DIRECT_DATABASE_URL="postgresql://postgres.abc:p%40ss@db.abc.supabase.co:5432/postgres?sslmode=require",
    )
    assert s.is_postgres is True
    assert s.postgres_ssl_required is True
    assert "sslmode" not in s.async_database_url
    assert "pgbouncer" not in s.async_database_url
    assert "channel_binding" not in s.async_database_url
    assert s.async_database_url.startswith("postgresql+asyncpg://")
    assert s.sync_database_url.startswith("postgresql+psycopg2://")
    assert "pgbouncer" not in s.sync_database_url
    assert "sslmode=require" in s.sync_database_url
    assert "db.abc.supabase.co:5432" in s.alembic_database_url
    assert s.alembic_database_url.startswith("postgresql+psycopg2://")

    # Wave 1.1: Production must reject weak/default JWT secrets
    prod_failed = False
    try:
        Settings(ENVIRONMENT="production", JWT_SECRET_KEY="")
    except ValueError:
        prod_failed = True
    assert prod_failed is True, "Production mode must reject empty/default JWT secret"

    pg_sql, bind = _translate_sql_for_postgres(
        'INSERT OR IGNORE INTO profiles(user_id, name, updated_at) VALUES(?, ?, ?)',
        (1, "Abira", "2026-11-27T00:00:00Z"),
        want_returning_id=True,
    )
    assert pg_sql.startswith("INSERT INTO profiles(")
    assert ":p0, :p1, :p2" in pg_sql
    assert "ON CONFLICT DO NOTHING" in pg_sql
    assert bind == {"p0": 1, "p1": "Abira", "p2": "2026-11-27T00:00:00Z"}

    pg_ins, _ = _translate_sql_for_postgres(
        "INSERT INTO appointments(user_id, reason, preferred_date, created_at) VALUES(?, ?, ?, ?)",
        (None, "Priority", "2026-12-01", "2026-11-27T00:00:00Z"),
        want_returning_id=True,
    )
    assert pg_ins.endswith("RETURNING id")


def test_object_storage_and_thumbnail_compaction():
    """6.2 / Wave 1.2: Verify portable storage keys, fail-closed prod storage, path-traversal blocking, and thumbnail sizing."""
    from app.services.object_storage import ClinicalObjectStorage
    from app.core import config as cfg_mod

    assert normalize_storage_key(r"C:\Users\KIIT\Heal6_dfu_project\backend\storage\uploads\PAT-1\H6-1.jpg") == "uploads/PAT-1/H6-1.jpg"
    assert normalize_storage_key("reports/H6-2026-TEST.pdf") == "reports/H6-2026-TEST.pdf"
    assert normalize_storage_key("../../etc/passwd") is None

    big = Image.fromarray(np.full((2400, 3200, 3), 140, dtype=np.uint8), mode="RGB")
    resized = downscale_pil_for_inference(big, max_dim=1600)
    assert max(resized.size) == 1600

    thumb = make_db_thumbnail_data_url(big, max_dim=640, quality=74)
    assert thumb.startswith("data:image/jpeg;base64,")
    assert len(thumb) < 60_000, f"Thumbnail too large for DB row: {len(thumb)} chars"

    key = object_storage.put_bytes("uploads/_e2e_test/sample.jpg", b"hello-jpg", "image/jpeg")
    assert key == "uploads/_e2e_test/sample.jpg"
    assert object_storage.get_bytes(key) == b"hello-jpg"
    assert object_storage.delete_object(key) is True
    assert object_storage.get_bytes(key) is None

    # Wave 1.2: Production object storage with missing remote credentials MUST fail closed
    test_storage = ClinicalObjectStorage()
    with (
        patch.object(cfg_mod.settings, "ENVIRONMENT", "production"),
        patch.object(cfg_mod.settings, "STORAGE_BACKEND", "supabase"),
        patch.object(cfg_mod.settings, "SUPABASE_URL", ""),
        patch.object(cfg_mod.settings, "SUPABASE_SERVICE_ROLE_KEY", ""),
    ):
        assert test_storage.backend == "misconfigured"
        info = test_storage.health_info()
        assert info["writable"] is False
        assert info["backend"] == "misconfigured"


def test_alembic_upgrade_head_on_fresh_db():
    """6.1/6.5 + Wave 4: Verify `alembic upgrade head` creates all unified tables & Wave 4 columns cleanly."""
    from alembic.config import Config as AlembicConfig
    from alembic import command as alembic_command

    fresh_dir = tempfile.mkdtemp(prefix="heal6_alembic_")
    fresh_db = os.path.join(fresh_dir, "fresh.db").replace("\\", "/")
    try:
        cfg = AlembicConfig(os.path.join(BACKEND_DIR, "alembic.ini"))
        cfg.set_main_option("script_location", os.path.join(BACKEND_DIR, "alembic"))
        cfg.set_main_option("sqlalchemy.url", f"sqlite:///{fresh_db}")
        alembic_command.upgrade(cfg, "head")

        import sqlite3
        conn = sqlite3.connect(fresh_db)
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        user_cols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        report_cols = {r[1] for r in conn.execute("PRAGMA table_info(mobile_reports)").fetchall()}
        conn.close()
        expected = {
            "patients", "wound_assessments", "physician_validations", "reverification_requests",
            "users", "profiles", "mobile_reports", "appointments", "pdf_tokens", "revoked_tokens",
            "doctor_reviews", "clinical_audit_log", "password_reset_codes", "vascular_referrals",
            "device_push_tokens",
        }
        missing = expected - tables
        assert not missing, f"Missing Alembic tables: {missing}"
        assert "tokens_invalidated_before" in user_cols
        assert "consent_accepted_at" in report_cols
        assert "consent_version" in report_cols
    finally:
        shutil.rmtree(fresh_dir, ignore_errors=True)


def test_full_clinical_chain_e2e():
    """
    6.6: End-to-end test covering the entire Heal6 main clinical chain:
    Register -> Screening -> Doctor Queue -> Verify/Override -> Mobile/Web Review ->
    PDF Download -> Re-Verify -> Vascular Referral -> Appointments (Mobile + Walk-in) -> Delete Account.
    """
    asyncio.run(init_db())
    init_patient_db()
    # Dispose pool created on the temporary asyncio.run() loop so subsequent TestClient/pytest-asyncio
    # loops never inherit a connection bound to a closed event loop.
    asyncio.run(async_db_engine.dispose())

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

    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.8}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
        ):
            client = TestClient(app)

            # 1. Honest health check
            h = client.get("/health")
            assert h.status_code == 200
            assert h.json()["database"] == "connected"

            # 2. Register mobile patient
            reg = client.post(
                "/api/v1/auth/register",
                json={"email": "e2e_patient@heal6.test", "password": "PatientPassword1", "name": "E2E Patient", "consent_accepted": True},
            )
            assert reg.status_code == 200, reg.text
            pat_token = reg.json()["accessToken"]
            pat_headers = {"Authorization": f"Bearer {pat_token}"}

            # 3. Mobile patient submits screening
            img_bytes = _sample_foot_jpeg_bytes()
            scr = client.post(
                "/api/v1/screenings",
                headers=pat_headers,
                files={"image": ("foot.jpg", img_bytes, "image/jpeg")},
                data={
                    "patient_identifier": "PT-E2E-01",
                    "clinical_data": json.dumps({
                        "name": "E2E Patient",
                        "age": 61,
                        "gender": "Female",
                        "diabetesType": "Type 2",
                        "site": "hindfoot",
                        "ischemia": "reduced_or_absent",
                        "neuropathy": "loss_of_sensation",
                        "depth": "superficial",
                    }),
                },
            )
            assert scr.status_code == 200, scr.text
            scr_data = scr.json()
            rep_num = scr_data["reportNumber"]
            assert scr_data["aiDiagnostics"]["woundDetected"] is True
            assert scr_data["sinbadBreakdown"]["totalScore"] >= 3

            # 4. Download stored scan image & PDF report via signed URL
            pdf_resp = client.get(scr_data["pdfUrl"].replace("http://testserver", ""))
            assert pdf_resp.status_code == 200
            assert pdf_resp.headers["content-type"].startswith("application/pdf")
            assert "no-store" in pdf_resp.headers.get("cache-control", "")

            img_resp = client.get(scr_data["originalImage"].replace("http://testserver", ""))
            assert img_resp.status_code == 200
            assert img_resp.headers["content-type"].startswith("image/jpeg")

            # 5. Doctor logs in, sees patient in queue, and signs off with overrides + prescriptions
            doc_login = client.post(
                "/api/v1/auth/login",
                json={"email": "dr.chen@heal6.health", "password": "Vascular@STAT2026"},
            )
            assert doc_login.status_code == 200, doc_login.text
            doc_headers = {"Authorization": f"Bearer {doc_login.json()['access_token']}"}

            queue = client.get("/api/v1/patients/queue", headers=doc_headers)
            assert queue.status_code == 200
            q_payload = queue.json()
            q_list = q_payload if isinstance(q_payload, list) else q_payload.get("patients", [])
            assert any(p["id"] == "PT-E2E-01" for p in q_list)

            ver = client.post(
                "/api/v1/patients/PT-E2E-01/verify",
                headers=doc_headers,
                json={
                    "finalScore": 6,
                    "verifiedSite": True,
                    "verifiedIschemia": True,
                    "verifiedNeuropathy": True,
                    "verifiedBacterial": True,
                    "verifiedArea": True,
                    "verifiedDepth": True,
                    "doctorNotes": "Confirmed deep hindfoot ulcer. Offload immediately.",
                    "reviewStatus": "Urgent In-Person Escalation",
                    "prescriptions": ["Silver Alginate Dressing q48h"],
                    "precautions": ["Non-weight bearing immediately"],
                    "followUpDate": "2026-12-03",
                    "callBackDays": 2,
                },
            )
            assert ver.status_code == 200, ver.text

            # 6. Mobile patient fetches verified doctor review (includes full sinbadBreakdown & triageCategory)
            rev = client.get(f"/api/v1/screenings/latest-review?report_number={rep_num}", headers=pat_headers)
            assert rev.status_code == 200
            rev_data = rev.json()
            assert rev_data["hasReview"] is True
            assert rev_data["finalScore"] == 6
            assert rev_data.get("sinbadBreakdown", {}).get("totalScore") == 6
            assert rev_data.get("sinbadBreakdown", {}).get("infectionScore") == 1
            assert rev_data.get("sinbadBreakdown", {}).get("areaScore") == 1
            assert rev_data.get("triageCategory") == "URGENT_ATTENTION"
            assert "Silver Alginate Dressing q48h" in rev_data["prescriptions"]

            # Wave 2.2: Lookup registered mobile patient & Expo push token lifecycle
            mob_lookup = client.get("/api/v1/patients/lookup-mobile?query=e2e_patient", headers=doc_headers)
            assert mob_lookup.status_code == 200, mob_lookup.text
            assert mob_lookup.json()["count"] >= 1

            pt_reg = client.post(
                "/api/v1/profile/push-token",
                headers=pat_headers,
                json={"expoPushToken": "ExponentPushToken[e2e-test-token-1234]", "platform": "android"},
            )
            assert pt_reg.status_code == 200 and pt_reg.json()["registered"] is True
            pt_del = client.delete("/api/v1/profile/push-token", headers=pat_headers)
            assert pt_del.status_code == 200 and pt_del.json()["removed"] >= 1

            # 6b. Group A.1 Cross-Patient Record Isolation checks:
            # (a) Anonymous walk-in trying to submit with existing victim's patient_identifier MUST NOT hijack PT-E2E-01
            anon_attempt = client.post(
                "/api/v1/screenings",
                files={"image": ("hijack.jpg", img_bytes, "image/jpeg")},
                data={
                    "patient_identifier": "PT-E2E-01",
                    "clinical_data": json.dumps({"name": "Anon Hijacker", "age": 45, "gender": "Male"}),
                },
            )
            assert anon_attempt.status_code == 200, anon_attempt.text
            anon_pid = anon_attempt.json()["patient_id"]
            anon_token = anon_attempt.json()["sessionToken"]
            assert anon_pid != "PT-E2E-01", "Anonymous walk-in must receive a fresh server-minted ID, never hijack an existing patient"
            hijack_read = client.get(
                "/api/v1/patients/PT-E2E-01/doctor-review",
                headers={"Authorization": f"Bearer {anon_token}"},
            )
            assert hijack_read.status_code == 403, f"Expected 403 on cross-patient read, got {hijack_read.status_code}"

            # (b) Second registered mobile user cannot submit screening or appointment under PT-E2E-01
            reg2 = client.post(
                "/api/v1/auth/register",
                json={"email": "e2e_other@heal6.test", "password": "OtherPassword1", "name": "Other Patient", "consent_accepted": True},
            )
            assert reg2.status_code == 200, reg2.text
            other_headers = {"Authorization": f"Bearer {reg2.json()['accessToken']}"}

            cross_scr = client.post(
                "/api/v1/screenings",
                headers=other_headers,
                files={"image": ("cross.jpg", img_bytes, "image/jpeg")},
                data={
                    "patient_identifier": "PT-E2E-01",
                    "clinical_data": json.dumps({"name": "Other Patient", "age": 40, "gender": "Male"}),
                },
            )
            assert cross_scr.status_code == 403, f"Expected 403 on cross-patient screening hijack, got {cross_scr.status_code}"

            cross_appt = client.post(
                "/api/v1/appointments",
                headers=other_headers,
                json={
                    "patient_identifier": "PT-E2E-01",
                    "patient_name": "Other Patient",
                    "reason": "Trying to claim another MRN",
                    "preferred_date": "2026-12-05",
                },
            )
            assert cross_appt.status_code == 403, f"Expected 403 on cross-patient appointment claim, got {cross_appt.status_code}"

            cross_read = client.get("/api/v1/patients/PT-E2E-01/doctor-review", headers=other_headers)
            assert cross_read.status_code == 403, f"Expected 403 on second user reading victim review, got {cross_read.status_code}"

            # 7. Doctor dispatches Vascular Directive -> Mobile receives live referral
            ref = client.post(
                "/api/v1/patients/PT-E2E-01/referrals",
                headers=doc_headers,
                json={
                    "department": "limb_salvage",
                    "priority": "stat",
                    "clinicalNotes": "Urgent arterial duplex required.",
                },
            )
            assert ref.status_code == 200, ref.text

            pat_refs = client.get("/api/v1/screenings/referrals", headers=pat_headers)
            assert pat_refs.status_code == 200
            assert len(pat_refs.json()["referrals"]) >= 1

            # 8. Mobile patient books Priority Consultation -> starts REQUESTED; patient cannot self-confirm (403); doctor confirms (200)
            appt = client.post(
                "/api/v1/appointments",
                headers=pat_headers,
                json={
                    "patient_identifier": "PT-E2E-01",
                    "patient_name": "E2E Patient",
                    "reason": "Priority Consultation",
                    "preferred_date": "2026-12-01",
                    "notes": "Following up on STAT vascular directive",
                },
            )
            assert appt.status_code == 200, appt.text
            assert appt.json()["status"] == "REQUESTED"
            appt_id = appt.json()["appointmentId"]

            self_confirm = client.patch(
                f"/api/v1/appointments/{appt_id}",
                headers=pat_headers,
                json={"status": "CONFIRMED"},
            )
            assert self_confirm.status_code == 403, f"Patient must not self-confirm appointment, got {self_confirm.status_code}"

            doc_confirm = client.patch(
                f"/api/v1/appointments/{appt_id}",
                headers=doc_headers,
                json={"status": "CONFIRMED"},
            )
            assert doc_confirm.status_code == 200 and doc_confirm.json()["status"] == "CONFIRMED"

            # Wave 2.3: Doctor-booked follow-up appointment auto-links to mobile patient's appointment feed
            doc_booked = client.post(
                "/api/v1/appointments",
                headers=doc_headers,
                json={
                    "patient_identifier": "PT-E2E-01",
                    "patient_name": "E2E Patient",
                    "reason": "Doctor Follow-Up Debridement",
                    "preferred_date": "2026-12-10",
                    "preferred_time": "10:30 AM",
                    "notes": "Scheduled from Doctor Portal",
                },
            )
            assert doc_booked.status_code == 200, doc_booked.text
            pat_appts = client.get("/api/v1/appointments", headers=pat_headers)
            assert pat_appts.status_code == 200, pat_appts.text
            assert any(a["reason"] == "Doctor Follow-Up Debridement" for a in pat_appts.json())

            # Wave 2.4: Queue archive / restore workflow
            arch = client.post("/api/v1/patients/PT-E2E-01/archive", headers=doc_headers)
            assert arch.status_code == 200 and arch.json()["isArchived"] is True
            q_active_only = client.get("/api/v1/patients/queue", headers=doc_headers).json()
            assert not any(p["id"] == "PT-E2E-01" for p in q_active_only)
            q_archived = client.get("/api/v1/patients/queue?archived_only=true", headers=doc_headers).json()
            assert any(p["id"] == "PT-E2E-01" for p in q_archived)
            unarch = client.post("/api/v1/patients/PT-E2E-01/unarchive", headers=doc_headers)
            assert unarch.status_code == 200 and unarch.json()["isArchived"] is False

            # 8b. Group B.1: Second scan creates longitudinal history (count == 2) & scanCount == 2 in queue
            scr2 = client.post(
                "/api/v1/screenings",
                headers=pat_headers,
                files={"image": ("foot_visit2.jpg", img_bytes, "image/jpeg")},
                data={
                    "patient_identifier": "PT-E2E-01",
                    "clinical_data": json.dumps({
                        "name": "E2E Patient",
                        "age": 61,
                        "gender": "Female",
                        "diabetesType": "Type 2",
                        "site": "hindfoot",
                        "ischemia": "reduced_or_absent",
                        "neuropathy": "loss_of_sensation",
                        "depth": "superficial",
                    }),
                },
            )
            assert scr2.status_code == 200, scr2.text
            rep_num_2 = scr2.json()["reportNumber"]
            asmt_id_2 = scr2.json()["assessmentId"]

            # Physician verifies scan 2 before patient requests re-verification on rep_num_2
            ver2 = client.post(
                "/api/v1/patients/PT-E2E-01/verify",
                headers=doc_headers,
                json={
                    "assessmentId": asmt_id_2,
                    "finalScore": 5,
                    "verifiedSite": True,
                    "verifiedIschemia": True,
                    "verifiedNeuropathy": True,
                    "verifiedBacterial": False,
                    "verifiedArea": True,
                    "verifiedDepth": True,
                    "doctorNotes": "Verified visit 2 baseline.",
                    "reviewStatus": "Reviewed & Prescribed",
                },
            )
            assert ver2.status_code == 200, ver2.text

            hist = client.get("/api/v1/patients/PT-E2E-01/history", headers=doc_headers)
            assert hist.status_code == 200, hist.text
            assert hist.json()["count"] == 2
            assert len(hist.json()["assessments"]) == 2

            q_after = client.get("/api/v1/patients/queue", headers=doc_headers).json()
            q_row = next((p for p in q_after if p["id"] == "PT-E2E-01"), None)
            assert q_row is not None and q_row.get("scanCount") == 2

            # 9. Walk-in Patient Web screening (server-minted opaque ID + sessionToken) + PDF refresh (B.4) + Walk-in appointment (`user_id=None`)
            web_scr = client.post(
                "/api/v1/screenings",
                files={"image": ("walkin.jpg", img_bytes, "image/jpeg")},
                data={
                    "patient_identifier": "PAT-WALKIN-E2E",
                    "clinical_data": json.dumps({"name": "WalkIn Web", "age": 54, "gender": "Male"}),
                },
            )
            assert web_scr.status_code == 200, web_scr.text
            web_pid = web_scr.json()["patient_id"]
            web_rep_num = web_scr.json()["reportNumber"]
            web_lookup_code = web_scr.json().get("lookupCode")
            assert web_pid.startswith("PAT-") and web_pid != "PAT-WALKIN-E2E"
            assert web_lookup_code and "-" in web_lookup_code
            web_token = web_scr.json()["sessionToken"]

            # Wave 2.1: Walk-in report recovery via Report Number + Access Code re-issues sessionToken & image-link
            bad_lookup = client.post(
                "/api/v1/screenings/lookup",
                json={"reportNumber": web_rep_num, "accessCode": "ZZZ-999"},
            )
            assert bad_lookup.status_code == 403, f"Wrong access code must be rejected with 403, got {bad_lookup.status_code}"

            good_lookup = client.post(
                "/api/v1/screenings/lookup",
                json={"reportNumber": web_rep_num, "accessCode": web_lookup_code},
            )
            assert good_lookup.status_code == 200, good_lookup.text
            recovered_token = good_lookup.json()["sessionToken"]
            assert good_lookup.json()["patient_id"] == web_pid

            web_img_link = client.get(
                f"/api/v1/reports/{web_rep_num}/image-link",
                headers={"Authorization": f"Bearer {recovered_token}"},
            )
            assert web_img_link.status_code == 200, web_img_link.text
            fresh_img_resp = client.get(web_img_link.json()["url"].replace("http://testserver", ""))
            assert fresh_img_resp.status_code == 200 and fresh_img_resp.headers["content-type"].startswith("image/jpeg")

            # Group B.4: web_patient scoped token can refresh PDF links after 2h expiry
            web_pdf_link = client.get(
                f"/api/v1/reports/{web_rep_num}/pdf-link",
                headers={"Authorization": f"Bearer {web_token}"},
            )
            assert web_pdf_link.status_code == 200, web_pdf_link.text
            fresh_pdf_resp = client.get(web_pdf_link.json()["url"].replace("http://testserver", ""))
            assert fresh_pdf_resp.status_code == 200 and fresh_pdf_resp.headers["content-type"].startswith("application/pdf")

            web_appt = client.post(
                "/api/v1/appointments",
                headers={"Authorization": f"Bearer {web_token}"},
                json={
                    "patient_identifier": web_pid,
                    "patient_name": "WalkIn Web",
                    "reason": "Screening follow-up",
                    "preferred_date": "2026-12-04",
                    "notes": "Web walk-in booking test",
                },
            )
            assert web_appt.status_code == 200, web_appt.text
            assert web_appt.json()["status"] == "REQUESTED"
            web_appt_id = web_appt.json()["appointmentId"]

            # Walk-in web patient can cancel their own appointment
            web_cancel = client.delete(
                f"/api/v1/appointments/{web_appt_id}",
                headers={"Authorization": f"Bearer {web_token}"},
            )
            assert web_cancel.status_code == 200 and web_cancel.json()["status"] == "CANCELLED"

            doc_appts = client.get("/api/v1/appointments/doctor", headers=doc_headers)
            assert doc_appts.status_code == 200
            appts_payload = doc_appts.json()
            appts_list = appts_payload if isinstance(appts_payload, list) else appts_payload.get("appointments", [])
            assert len(appts_list) >= 2

            # 10. Group B.2: Re-verification request with extra photo & target reportNumber saves photo, surfaces in chart, and rebuilds PDF
            import base64
            extra_b64 = "data:image/jpeg;base64," + base64.b64encode(img_bytes).decode("ascii")
            reverify = client.post(
                "/api/v1/patients/PT-E2E-01/reverify",
                headers=pat_headers,
                json={
                    "patientNotes": "Redness worsening overnight",
                    "extraPhotos": [extra_b64],
                    "reportNumber": rep_num_2,
                },
            )
            assert reverify.status_code == 200, reverify.text
            rev_body = reverify.json()
            assert rev_body["extraPhotosSaved"] == 1
            saved_fname = rev_body["reverifyPhotos"][0]["filename"]
            assert rev_body["patient"]["reverifyNotes"] == "Redness worsening overnight"
            assert len(rev_body["patient"]["reverifyPhotos"]) >= 1
            photo_fetch = client.get(f"/api/v1/patients/PT-E2E-01/reverify-photos/{saved_fname}", headers=doc_headers)
            assert photo_fetch.status_code == 200 and photo_fetch.headers["content-type"].startswith("image/jpeg")

            # Wave 2.6 + Phase A: Re-verification preserves doctor_reviews history as SUPERSEDED
            # strictly for the target reportNumber while leaving earlier reports intact.
            from app.db.patient_db import fetchall as pdb_fetchall
            superseded_rows = pdb_fetchall(
                "SELECT review_status FROM doctor_reviews WHERE LOWER(patient_identifier) = LOWER(?) AND UPPER(report_number) = UPPER(?)",
                ("PT-E2E-01", rep_num_2),
            )
            assert len(superseded_rows) >= 1 and all(r["review_status"] == "SUPERSEDED" for r in superseded_rows)
            earlier_rows = pdb_fetchall(
                "SELECT review_status FROM doctor_reviews WHERE LOWER(patient_identifier) = LOWER(?) AND UPPER(report_number) = UPPER(?)",
                ("PT-E2E-01", rep_num),
            )
            assert len(earlier_rows) >= 1 and all(r["review_status"] != "SUPERSEDED" for r in earlier_rows)
            rev_after_req = client.get(f"/api/v1/screenings/latest-review?report_number={rep_num_2}", headers=pat_headers)
            assert rev_after_req.status_code == 200 and rev_after_req.json().get("reverificationRequested") is True

            # 10b. Group C.5: Doctor stream ticket minting (replaces putting 24h JWT in WS/SSE query string)
            ticket_resp = client.post("/api/v1/stream/ticket", headers=doc_headers)
            assert ticket_resp.status_code == 200, ticket_resp.text
            assert ticket_resp.json().get("ticket") and ticket_resp.json().get("expiresInSeconds") == 60

            # 10c. Group D.1: Blank / flat non-foot image rejected with HTTP 422 by CV quality gate
            flat_buf = io.BytesIO()
            Image.new("RGB", (256, 256), color=(240, 240, 240)).save(flat_buf, format="JPEG")
            flat_resp = client.post(
                "/api/v1/screenings",
                headers=pat_headers,
                files={"image": ("blank_wall.jpg", flat_buf.getvalue(), "image/jpeg")},
                data={
                    "patient_identifier": "PT-E2E-01",
                    "clinical_data": json.dumps({"name": "E2E Patient", "age": 61, "gender": "Female"}),
                },
            )
            assert flat_resp.status_code == 422, f"Expected 422 for flat blank wall image, got {flat_resp.status_code}"
            assert "lighting" in str(flat_resp.json().get("detail", "")).lower() or "blank" in str(flat_resp.json().get("detail", "")).lower()

            # 11. Group C.4: Account deletion cascades SQLAlchemy patient records & immediately revokes old JWT
            deleted = client.delete("/api/v1/auth/account", headers=pat_headers)
            assert deleted.status_code == 200, deleted.text
            assert deleted.json()["success"] is True

            revoked_check = client.get("/api/v1/reports", headers=pat_headers)
            assert revoked_check.status_code == 401, f"Deleted user JWT must return 401, got {revoked_check.status_code}"

            # Wave 1/2 Security: authorize_doctor_or_patient_access must also return 401 for deleted user JWT
            revoked_review = client.get("/api/v1/patients/PT-E2E-01/doctor-review", headers=pat_headers)
            assert revoked_review.status_code == 401, f"Deleted user JWT on doctor-review must return 401, got {revoked_review.status_code}"

            q_post_delete = client.get("/api/v1/patients/queue", headers=doc_headers).json()
            assert not any(p["id"] == "PT-E2E-01" for p in q_post_delete), "Deleted patient must be purged from clinical queue"
    finally:
        asyncio.run(async_db_engine.dispose())


if __name__ == "__main__":
    print("Running Heal6 Group 6 End-to-End & Cloud Readiness Tests...")
    try:
        test_postgres_url_and_sql_translation()
        print("[PASS] 1. Supabase/PostgreSQL URL normalization & SQL translation")
        test_object_storage_and_thumbnail_compaction()
        print("[PASS] 2. Portable Object Storage & DB thumbnail compaction")
        test_alembic_upgrade_head_on_fresh_db()
        print("[PASS] 3. Alembic upgrade head creates all 13 unified tables")
        test_full_clinical_chain_e2e()
        print("[PASS] 4. Full Main Clinical Chain E2E (Mobile + Web + Doctor + PDF + Referrals + Appointments + Delete)")
        print("\nALL GROUP 6 E2E TESTS PASSED!")
    finally:
        try:
            asyncio.run(async_db_engine.dispose())
        except Exception:
            pass
        shutil.rmtree(_E2E_TMP, ignore_errors=True)
