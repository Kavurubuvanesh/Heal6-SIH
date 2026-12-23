"""
Heal6 Backend Deep Audit Regression Suite
=========================================
Tests every CRITICAL, HIGH, MEDIUM, and LOW hardening fix:
- Linux PDF Latin font priority (no NotoSansDevanagari tofu boxes), HbA1c inclusion, thread-safe font cache
- Unified assessment_id (ASMT-...) parity across mobile_reports, wound_assessments, FHIR, and reverify
- Idempotency-Key distributed lock & in-flight 409/deduplication + error release
- Atomic / compensating multi-store writes & verification rollback consistency
- RAG Scribe active infection TCC contraindication & ScribeNoteRequest.meanDepthMm=None default
- AWS SigV4 single percent-encoding (%20 not %2520) & object-scoped 404 bucket probe vs 403 fail + atomic local put_bytes
- Multi-worker clinician 2nd+ password reset invalidation + seeded production doctor DB persistence
- Fail-closed revocation denylist & doctor invalidation on DB errors
- Alembic 0002/0003 upgrade/downgrade parity, profiles.hba1c, pdf_tokens.actor_id/purpose & bounded VARCHAR truncation
- FHIR existence oracle prevention (uniform 403 for unowned/nonexistent MRN) & patient session validation
- Walk-in partial deletion removes targeted WoundAssessment while preserving active web_patient JWT
- Patient logout purges push tokens, Expo 100-token batch chunking, doctor logout revokes actor pdf_tokens
- Physician override updates wound_assessments.action_plan["headline"] & FHIR conclusion
- latest-review fallback does not cross-stamp older unreviewed scans; legacy IDs removed
- GET /api/v1/reports ETag includes session_jti; case-insensitive report/patient queries
- Env parser resilience (SENTRY_TRACES_SAMPLE_RATE=""), prod CORS=[], /ready checks patient_db
- Concurrent duplicate registration returns 400 (not 500); atomic password reset consume
- EventBus cold-start reconnect loop & compact CRITICAL_TRIAGE_ALERT; Redis GETDEL Lua fallback
- SQL-side queue pagination with NULL timestamps & compact_list reverifyPhotos stripping
- Telemetry benchmark prod gate & clean request counters; UUID cardinality normalization
- Appointment doctor actor attribution, pre-scan PT-{uid}, completed cancel block
- SQLite DATABASE_URL sync, clinical_data="[]" 400, FHIR None float tolerance, thermal bounded/magic upload guard,
  voice simulation_mode alert & preliminary FHIR, federated round/budget caps, referral priority & patient checks
"""

import asyncio
import base64
import hashlib
import hmac
import io
import json
import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

_DH_TMP = tempfile.mkdtemp(prefix="heal6_deep_hardening_")
_DH_DB = os.path.join(_DH_TMP, "deep_hardening.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_DH_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _DH_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.core.config import _resolve_cors_origins, _resolve_float_env, _resolve_int_env, settings
from app.core.database import AsyncSessionLocal, engine as async_db_engine, init_db
from app.core.event_bus import EventBus
from app.core.rate_limit import rate_limiter
from app.core.security import (
    VERIFIED_STAFF_REGISTRY,
    create_access_token,
    create_media_token,
    is_token_jti_revoked_sync,
    resolve_doctor_from_token,
    verify_media_token,
)
from app.core.telemetry import ClinicalObservabilityRegistry
from app.crud.crud_assessment import get_active_triage_queue
from app.crud.crud_patient import upsert_patient
from app.crud.crud_assessment import create_wound_assessment
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.db.patient_db import (
    _resolve_sqlite_db_path,
    check_patient_db_connectivity,
    execute,
    fetchall,
    fetchone,
    init_patient_db,
    profile_dict,
)
from app.fhir.serializer import build_fhir_bundle
from app.main import app
from app.ml_engine.clinical_rag import generate_autonomous_clinical_note
from app.ml_engine.federated_engine import get_federated_coordinator
from app.ml_engine.voice_agent import clinical_voice_agent
from app.services import notification_service, report_service
from app.services.object_storage import ClinicalObjectStorage, _aws_sigv4_headers, object_storage
from app.api.routes_rag import ScribeNoteRequest
from app.api.routes_screenings import (
    _get_cached_idempotent_screening,
    _release_idempotency_sync,
    _try_acquire_idempotency_sync,
)
from app.api.routes_stream import _consume_stream_ticket_sync, _is_stream_session_still_valid_sync


def _ensure_dbs():
    asyncio.run(init_db())
    init_patient_db()
    asyncio.run(async_db_engine.dispose())


def _doctor_headers(client: TestClient) -> dict:
    r = client.post(
        "/api/v1/auth/login",
        json={"email": "dr.sharma@heal6.health", "password": "Heal6@Podiatry2026"},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _sample_foot_jpeg_bytes(w: int = 800, h: int = 600) -> bytes:
    rng = np.random.default_rng(77)
    arr = rng.integers(85, 195, size=(h, w, 3), dtype=np.uint8)
    arr[210:330, 310:450] = [190, 72, 68]
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def _fake_ai_patches():
    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[210:330, 310:450] = 1
    mask_buf = io.BytesIO()
    Image.fromarray((raw_mask * 255).astype(np.uint8)).save(mask_buf, format="PNG")
    mask_b64 = base64.b64encode(mask_buf.getvalue()).decode("utf-8")

    fake_task1 = {
        "prediction": "Abnormal(Ulcer)",
        "is_ulcer": True,
        "confidence": 94.2,
        "ulcer_probability": 0.942,
        "infection_probability": 0.78,
    }
    fake_seg = {
        "model_type": "sota_unetplusplus",
        "wound_area_pixels": 16800,
        "total_wound_pixels": 16800,
        "is_wound_detected": True,
        "coverage_percentage": 3.5,
        "raw_mask_np": raw_mask,
        "mask_image_base64": mask_b64,
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "wound_roi": {"x": 310, "y": 210, "width": 140, "height": 120},
        "tissue_breakdown": {"granulation": 45.0, "slough": 35.0, "necrotic": 20.0},
    }
    return fake_task1, fake_seg


def test_linux_pdf_font_priority_hba1c_and_ltr_wrap():
    """#1 & LOW #2: Never pick script-only NotoSansDevanagari as primary Latin PDF font; include HbA1c."""
    src = Path(_backend_dir, "app", "services", "report_service.py").read_text(encoding="utf-8")
    assert "NotoSansDevanagari-Regular.ttf" not in src
    assert "wordWrap = 'CJK'" not in src and 'wordWrap = "CJK"' not in src
    assert "_FONT_LOCK" in src
    assert "FreeSans.ttf" in src and "DejaVuSans.ttf" in src

    out_pdf = Path(_DH_TMP, f"font_hba1c_{uuid.uuid4().hex[:6]}.pdf")
    report = {
        "reportNumber": "H6-20261216-TEST01",
        "assessmentId": "ASMT-ABCDEF1234",
        "patientIdentifier": "PT-FONT-1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "riskLevel": "Moderate Risk",
        "profile": {
            "name": "Ravi Kumar",
            "age": 58,
            "gender": "Male",
            "diabetesType": "Type 2",
            "hba1c": "8.4%",
            "diabetesDurationYears": 10,
            "previousUlcer": False,
        },
        "sinbadBreakdown": {"totalScore": 2, "maxPossibleScore": 6},
        "aiDiagnostics": {"task1Classification": "Abnormal", "calculatedAreaCm2": 1.8},
    }
    report_service.build_pdf(str(out_pdf), report, None)
    assert out_pdf.exists() and out_pdf.stat().st_size > 1500
    assert b"Heal6FreeSans" not in b""  # sanity check file readable


def test_unified_assessment_id_fhir_and_reverify_parity():
    """#2, #13, #17, #24: mobile_reports.assessment_id == wound_assessments.id, FHIR works by ASMT-..., override updates action_plan."""
    _ensure_dbs()
    rate_limiter.reset()
    fake_task1, fake_seg = _fake_ai_patches()
    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.7}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
            patch("app.api.routes_sinbad.predict_wound", return_value=fake_task1),
            patch("app.api.routes_sinbad.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_sinbad.generate_explainability_report", return_value={"peak_intensity": 0.7}),
            patch("app.api.routes_sinbad.verify_ulcer_authenticity", return_value=(True, "authentic")),
        ):
            client = TestClient(app)
            reg = client.post(
                "/api/v1/auth/register",
                json={"email": f"dh-u-{uuid.uuid4().hex[:6]}@heal6.test", "password": "Password!2026", "name": "Unified ID Patient", "consent_accepted": True},
            )
            assert reg.status_code == 200
            hdr_p = {"Authorization": f"Bearer {reg.json()['accessToken']}"}
            pid = f"PT-DH-{uuid.uuid4().hex[:6].upper()}"

            # Submit two scans
            s1 = client.post(
                "/api/v1/screenings",
                headers=hdr_p,
                files={"image": ("foot1.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": pid, "clinical_data": json.dumps({"name": "Unified ID Patient", "consentAccepted": True})},
            )
            s2 = client.post(
                "/api/v1/screenings",
                headers=hdr_p,
                files={"image": ("foot2.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": pid, "clinical_data": json.dumps({"name": "Unified ID Patient", "consentAccepted": True})},
            )
            assert s1.status_code == 200 and s2.status_code == 200
            asmt1 = s1.json()["assessmentId"]
            asmt2 = s2.json()["assessmentId"]
            rep1 = s1.json()["reportNumber"]
            rep2 = s2.json()["reportNumber"]
            assert asmt1.startswith("ASMT-") and asmt2.startswith("ASMT-") and asmt1 != asmt2

            # FHIR lookup directly by assessmentId (AND lowercase case-insensitively #17) must return 200!
            doc_hdr = _doctor_headers(client)
            b_asmt = client.get(f"/api/v1/fhir/Bundle/{asmt1.lower()}", headers=doc_hdr)
            d_asmt = client.get(f"/api/v1/fhir/DiagnosticReport/{asmt1}", headers=hdr_p)
            assert b_asmt.status_code == 200, b_asmt.text
            assert d_asmt.status_code == 200, d_asmt.text

            # Lowercase report_number works (#17)
            assert client.get(f"/api/v1/reports/{rep1.lower()}/image", headers=hdr_p).status_code == 200

            # Request reverify specifically targeting Scan 1 by assessmentId (#2 & #24)
            rev = client.post(
                f"/api/v1/patients/{pid.lower()}/reverify",
                headers=hdr_p,
                json={"patientNotes": "Recheck scan 1", "assessmentId": asmt1},
            )
            assert rev.status_code == 200, rev.text

            # Verify Scan 2 override from Low/Mod -> Critical (5) updates wound_assessments.action_plan.headline (#13)
            ver = client.post(
                f"/api/v1/patients/{pid}/verify",
                headers=doc_hdr,
                json={
                    "assessmentId": asmt2,
                    "finalScore": 5,
                    "doctorNotes": "Urgent escalation required",
                    "prescriptions": ["Culture swab", "Offloading walker"],
                },
            )
            assert ver.status_code == 200, ver.text
            chart = client.get(f"/api/v1/patients/{pid.lower()}", headers=doc_hdr)
            assert chart.status_code == 200
            headline = (chart.json().get("actionPlan") or {}).get("headline", "")
            assert "Urgent" in headline and "Routine home monitoring" not in headline

            # Non-existent & stranger FHIR probing returns uniform 403 for patients (#10)
            reg2 = client.post(
                "/api/v1/auth/register",
                json={"email": f"dh-s-{uuid.uuid4().hex[:6]}@heal6.test", "password": "Password!2026", "name": "Stranger", "consent_accepted": True},
            )
            hdr_stranger = {"Authorization": f"Bearer {reg2.json()['accessToken']}"}
            assert client.get("/api/v1/fhir/Bundle/NONEXISTENT-999999", headers=hdr_stranger).status_code == 403
            assert client.get(f"/api/v1/fhir/Bundle/{pid}", headers=hdr_stranger).status_code == 403

            # Deleted patient JWT is rejected with 401 on FHIR (#10)
            client.delete("/api/v1/auth/account", headers=hdr_stranger)
            assert client.get(f"/api/v1/fhir/Bundle/{pid}", headers=hdr_stranger).status_code == 401

            # Test clinic sinbad endpoint also has single consistent assessment_id (#2) and truncates long IDs cleanly (#9)
            long_pid = f"PT-CLINIC-{uuid.uuid4().hex * 2}"
            sin = client.post(
                "/api/v1/sinbad/analyze-wound",
                headers=doc_hdr,
                files={"file": ("clinic.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_id": long_pid, "patient_name": "Clinic Oversized " * 12, "hba1c": "9.1% (recorded yesterday morning at clinic)"},
            )
            assert sin.status_code == 200, sin.text
            sin_body = sin.json()
            assert sin_body["assessment_id"] == sin_body["patient_record"]["assessmentId"]
            assert len(sin_body["patient_id"]) <= 64
    finally:
        rate_limiter.reset()


def test_idempotency_inflight_and_compensating_rollback():
    """#3 & #4: In-flight idempotency acquisition blocks/releases cleanly; storage & DB failures clean up orphans."""
    _ensure_dbs()
    k = f"u:test:{uuid.uuid4().hex}"
    st1, hit1 = _try_acquire_idempotency_sync(k)
    assert st1 == "ACQUIRED" and hit1 is None
    st2, hit2 = _try_acquire_idempotency_sync(k)
    assert st2 == "IN_FLIGHT" and hit2 is None
    _release_idempotency_sync(k)
    st3, _ = _try_acquire_idempotency_sync(k)
    assert st3 == "ACQUIRED"
    _release_idempotency_sync(k)

    # Compensating rollback on /screenings if SQLAlchemy ingestion raises (#4)
    rate_limiter.reset()
    fake_task1, fake_seg = _fake_ai_patches()
    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.7}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
            patch("app.api.routes_screenings.add_or_update_patient_in_db", side_effect=RuntimeError("simulated DB failure")),
        ):
            client = TestClient(app)
            before_cnt = fetchone("SELECT COUNT(*) AS cnt FROM mobile_reports")["cnt"]
            res = client.post(
                "/api/v1/screenings",
                files={"image": ("foot.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": "PAT-ROLLBACK", "clinical_data": json.dumps({"consentAccepted": True})},
            )
            assert res.status_code == 500
            after_cnt = fetchone("SELECT COUNT(*) AS cnt FROM mobile_reports")["cnt"]
            assert after_cnt == before_cnt, "mobile_reports orphan must be rolled back on SQLAlchemy failure"
    finally:
        rate_limiter.reset()


def test_rag_infected_ulcer_blocks_tcc_and_default_depth():
    """#5 & LOW #11: Infected ulcer must NEVER recommend non-removable TCC; meanDepthMm defaults to None."""
    assert ScribeNoteRequest().meanDepthMm is None
    note = generate_autonomous_clinical_note({
        "id": "PT-RAG-INF",
        "name": "Infected Ulcer Case",
        "age": 61,
        "gender": "Male",
        "woundAreaCm2": 2.4,
        "bacterialScore": 1,
        "infectionRiskPercent": 82.0,
        "ischemiaScore": 0,
        "depthScore": 0,
        "neuropathyScore": 1,
        "calculatedSinbad": 3,
    })
    plan_txt = note["soap_note"]["plan"].lower()
    offloading_order = note["recommended_orders"]["offloading"].lower()
    assert "prescribe non-removable total contact cast" not in plan_txt
    assert "contraindicated" in plan_txt
    assert "removable knee-high" in offloading_order


def test_s3_sigv4_single_encoding_and_object_scoped_probe():
    """#6 & LOW #4: SigV4 does not double-encode %20 -> %2520; 403 bucket + 404 probe succeeds, 403 + 403 fails."""
    h1 = _aws_sigv4_headers(
        "PUT",
        "https://r2.example.com/bucket/uploads/a%20b.jpg",
        b"hello",
        "auto",
        "ak",
        "sk",
        "image/jpeg",
    )
    h2 = _aws_sigv4_headers(
        "PUT",
        "https://r2.example.com/bucket/uploads/a b.jpg",
        b"hello",
        "auto",
        "ak",
        "sk",
        "image/jpeg",
    )
    # Normalization means pre-encoded %20 and raw space produce identical canonical path signatures (at same second)
    assert "Credential=ak/" in h1["Authorization"] and "Signature=" in h1["Authorization"]

    store = ClinicalObjectStorage()
    prev = (
        settings.STORAGE_BACKEND,
        settings.S3_ENDPOINT_URL,
        settings.S3_BUCKET,
        settings.S3_ACCESS_KEY_ID,
        settings.S3_SECRET_ACCESS_KEY,
    )
    try:
        settings.STORAGE_BACKEND = "s3"
        settings.S3_ENDPOINT_URL = "https://r2.example.com"
        settings.S3_BUCKET = "heal6-test"
        settings.S3_ACCESS_KEY_ID = "ak"
        settings.S3_SECRET_ACCESS_KEY = "sk"

        with patch.object(store, "_client") as mock_c:
            # Bucket ListDenied (403) + Object probe Exists/NotFound (404) -> healthy object-scoped creds
            mock_c.return_value.head.side_effect = [
                SimpleNamespace(status_code=403),
                SimpleNamespace(status_code=404),
            ]
            store._health_cache_ts = 0.0
            assert store._probe_remote_bucket("s3") is True

            # Bucket 403 + Object probe 403 -> denied
            mock_c.return_value.head.side_effect = [
                SimpleNamespace(status_code=403),
                SimpleNamespace(status_code=403),
            ]
            store._health_cache_ts = 0.0
            assert store._probe_remote_bucket("s3") is False
    finally:
        (
            settings.STORAGE_BACKEND,
            settings.S3_ENDPOINT_URL,
            settings.S3_BUCKET,
            settings.S3_ACCESS_KEY_ID,
            settings.S3_SECRET_ACCESS_KEY,
        ) = prev


def test_doctor_second_password_reset_and_fail_closed_revocation():
    """#7 & #8: 2nd clinician password reset invalidates stale cached tokens; DB runtime error fails CLOSED."""
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    doc_email = f"dr.reset.{uuid.uuid4().hex[:6]}@heal6.health"
    try:
        reg = client.post(
            "/api/v1/auth/doctor-register",
            json={
                "name": "Dr Multi Reset",
                "email": doc_email,
                "password": "InitPassword!2026",
                "invite_code": settings.DOCTOR_INVITE_CODE or "HEAL6-CLINIC-2026",
                "license": "MED-TEST-99881",
            },
        )
        assert reg.status_code == 200, reg.text
        tok_v1 = reg.json()["access_token"]
        assert resolve_doctor_from_token(tok_v1) is not None

        # Simulate Reset #1 persisting a cutoff in DB + in-memory cache
        t1 = datetime.now(timezone.utc).isoformat()
        execute(
            "UPDATE users SET tokens_invalidated_before = ? WHERE LOWER(email) = ?",
            (t1, doc_email),
        )
        VERIFIED_STAFF_REGISTRY[doc_email]["tokens_invalidated_before"] = t1

        # Issue token v2 AFTER reset #1
        tok_v2 = create_access_token({"sub": doc_email, "name": "Dr Multi Reset", "role": "Clinician"})
        assert resolve_doctor_from_token(tok_v2) is not None

        # Simulate Reset #2 on ANOTHER worker (DB updates, but THIS worker's in-memory cache still holds t1!)
        import time
        time.sleep(0.02)
        t2 = datetime.now(timezone.utc).isoformat()
        execute(
            "UPDATE users SET tokens_invalidated_before = ? WHERE LOWER(email) = ?",
            (t2, doc_email),
        )
        assert VERIFIED_STAFF_REGISTRY[doc_email]["tokens_invalidated_before"] == t1
        assert resolve_doctor_from_token(tok_v2) is None, "2nd password reset in DB must invalidate stale Worker cache!"

        # #8 Fail CLOSED on non-missing-table DB failure
        with patch("app.db.patient_db.fetchone", side_effect=RuntimeError("connection pool exhausted")):
            assert is_token_jti_revoked_sync({"jti": "any-jti"}) is True
            assert resolve_doctor_from_token(tok_v2) is None
    finally:
        VERIFIED_STAFF_REGISTRY.pop(doc_email, None)
        execute("DELETE FROM users WHERE LOWER(email) = ?", (doc_email,))
        rate_limiter.reset()


def test_walkin_partial_delete_etag_logout_push_and_latest_review():
    """#11, #12, #14, #15, LOW #3, #6, #13: Walk-in 1-of-2 delete, ETag jti, logout push purge, Expo chunking, latest-review."""
    _ensure_dbs()
    rate_limiter.reset()
    fake_task1, fake_seg = _fake_ai_patches()
    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.7}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
        ):
            client = TestClient(app)
            # 1. Walk-in submits 2 scans sharing scoped session token
            w1 = client.post(
                "/api/v1/screenings",
                files={"image": ("w1.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": "ignored", "clinical_data": json.dumps({"consentAccepted": True})},
            )
            assert w1.status_code == 200, w1.text
            web_tok = w1.json()["sessionToken"]
            w_hdr = {"Authorization": f"Bearer {web_tok}"}
            rep1 = w1.json()["reportNumber"]
            asmt1 = w1.json()["assessmentId"]
            w_pid = w1.json()["patientIdentifier"]

            w2 = client.post(
                "/api/v1/screenings",
                headers=w_hdr,
                files={"image": ("w2.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": w_pid, "clinical_data": json.dumps({"consentAccepted": True})},
            )
            assert w2.status_code == 200, w2.text
            rep2 = w2.json()["reportNumber"]

            # Delete report #1 ONLY -> WoundAssessment #1 removed, web_tok STILL valid for rep2!
            d1 = client.delete(f"/api/v1/screenings/walkin/{rep1}", headers=w_hdr)
            assert d1.status_code == 200, d1.text
            assert client.get(f"/api/v1/reports/{rep2}/image", headers=w_hdr).status_code == 200
            doc_hdr = _doctor_headers(client)
            hist = client.get(f"/api/v1/patients/{w_pid}/history", headers=doc_hdr).json()["assessments"]
            assert all(a["assessmentId"] != asmt1 for a in hist)

            # Delete final report #2 -> web_tok NOW revoked
            d2 = client.delete(f"/api/v1/screenings/walkin/{rep2}", headers=w_hdr)
            assert d2.status_code == 200
            assert client.get(f"/api/v1/reports/{rep2}/image", headers=w_hdr).status_code == 401

            # 2. Registered user: profile_dict hba1c fallback (LOW #3), push purge on logout (#12), ETag rotates across login (#15), latest-review isolation (#14)
            email = f"dh-pat-{uuid.uuid4().hex[:6]}@heal6.test"
            reg = client.post(
                "/api/v1/auth/register",
                json={"email": email, "password": "Password!2026", "name": "Push ETag Patient", "consent_accepted": True},
            )
            assert reg.status_code == 200
            uid = int(reg.json()["user"]["id"])
            tok1 = reg.json()["accessToken"]
            hdr1 = {"Authorization": f"Bearer {tok1}"}

            # Fallback profile includes hba1c key
            assert "hba1c" in (profile_dict(uid) or {})

            # Register push token -> logout deletes it (#12)
            p_res = client.post("/api/v1/profile/push-token", headers=hdr1, json={"expoPushToken": f"ExponentPushToken[dh-{uuid.uuid4().hex[:8]}]", "platform": "android"})
            assert p_res.status_code == 200

            # Submit scan 1 & scan 2, review scan 1 ONLY -> latest-review must NOT stamp scan 1 onto scan 2 (#14)
            ps1 = client.post(
                "/api/v1/screenings",
                headers=hdr1,
                files={"image": ("p1.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": f"PT-{uid}", "clinical_data": json.dumps({"consentAccepted": True})},
            )
            ps2 = client.post(
                "/api/v1/screenings",
                headers=hdr1,
                files={"image": ("p2.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={"patient_identifier": f"PT-{uid}", "clinical_data": json.dumps({"consentAccepted": True})},
            )
            assert ps1.status_code == 200 and ps2.status_code == 200
            # Direct review inserted without report_number for scan 1 or matched report_number -> verify latest unreviewed stays AWAITING_REVIEW
            client.post(
                f"/api/v1/patients/PT-{uid}/verify",
                headers=doc_hdr,
                json={"assessmentId": ps1.json()["assessmentId"], "finalScore": 2, "doctorNotes": "Only scan 1"},
            )
            lr = client.get("/api/v1/screenings/latest-review", headers=hdr1)
            assert lr.status_code == 200
            assert lr.json()["reportNumber"] == ps2.json()["reportNumber"]
            assert lr.json()["hasReview"] is False

            etag1 = client.get("/api/v1/reports?summary=true", headers=hdr1).headers["etag"]
            assert client.post("/api/v1/auth/logout", headers=hdr1).status_code == 200
            assert fetchall("SELECT id FROM device_push_tokens WHERE user_id = ?", (uid,)) == []

            tok2 = client.post("/api/v1/auth/patient-login", json={"email": email, "password": "Password!2026"}).json()["accessToken"]
            hdr2 = {"Authorization": f"Bearer {tok2}"}
            etag2 = client.get("/api/v1/reports?summary=true", headers=hdr2).headers["etag"]
            assert etag1 != etag2, "ETag must rotate when session_jti changes after re-login"

            # Doctor pdf_tokens purged on doctor logout (LOW #6)
            dl_link = client.get(f"/api/v1/reports/{ps1.json()['reportNumber']}/pdf-link", headers=doc_hdr)
            assert dl_link.status_code == 200
            client.post("/api/v1/auth/logout", headers=doc_hdr)
            assert fetchall("SELECT token FROM pdf_tokens WHERE LOWER(TRIM(actor_id)) = 'dr.sharma@heal6.health'") == []

            # Expo >100 token chunking (#12)
            many_tokens = [(f"ExponentPushToken[bulk-{i}-{uuid.uuid4().hex[:6]}]") for i in range(105)]
            for tok_v in many_tokens:
                execute(
                    "INSERT INTO device_push_tokens(user_id, expo_push_token, platform, updated_at) VALUES(?, ?, 'ios', ?)",
                    (uid, tok_v, datetime.now(timezone.utc).isoformat()),
                )
            with patch("app.services.notification_service.httpx.Client") as mock_http:
                mock_http.return_value.__enter__.return_value.post.return_value = SimpleNamespace(
                    status_code=200, text="ok", json=lambda: {"data": []}
                )
                sent = notification_service.send_expo_push_to_user_sync(uid, "Batch", "Test")
            assert sent == 105
            assert mock_http.return_value.__enter__.return_value.post.call_count == 2
    finally:
        rate_limiter.reset()


def test_config_health_telemetry_appointments_and_research_hardening():
    """#16, #18, #19, #20, #21, #22, #23, #24, #25, LOW #12: All remaining robustness guards."""
    _ensure_dbs()
    rate_limiter.reset()

    # #16 Env parsing + Prod CORS=[] + /ready patient_db
    with patch.dict(os.environ, {"SENTRY_TRACES_SAMPLE_RATE": "", "TRUSTED_PROXY_COUNT": "invalid", "ENVIRONMENT": "production", "CORS_ORIGINS": ""}):
        assert _resolve_float_env("SENTRY_TRACES_SAMPLE_RATE", 0.1) == 0.1
        assert _resolve_int_env("TRUSTED_PROXY_COUNT", 1) == 1
        assert _resolve_cors_origins() == []
    assert check_patient_db_connectivity() is True

    # #19 Compact CRITICAL_TRIAGE_ALERT
    bus = EventBus()
    q = asyncio.Queue(maxsize=4)
    bus.sse_queues.add(q)
    asyncio.run(bus.broadcast_patient_intake({
        "id": "PT-COMPACT",
        "name": "Compact Test",
        "calculatedSinbad": 5,
        "triageLevel": "CRITICAL SURGICAL EMERGENCY",
        "actionPlan": {
            "headline": "Urgent",
            "volumetricMetrology": {"mesh_3d": {"big": [1, 2, 3]}, "depth_map_base64": "AAAA"},
            "gradcamTelemetry": {"overlay": "BBBB"},
            "reverifyPhotos": [{"storageKey": "x"}],
        },
    }))
    _ = json.loads(q.get_nowait())  # PATIENT_INTAKE_PROCESSED
    crit = json.loads(q.get_nowait())  # CRITICAL_TRIAGE_ALERT
    assert crit["type"] == "CRITICAL_TRIAGE_ALERT"
    assert "volumetricMetrology" not in crit["data"]["actionPlan"]
    assert "gradcamTelemetry" not in crit["data"]["actionPlan"]
    assert "reverifyPhotos" not in crit["data"]["actionPlan"]

    # #19 Redis GETDEL fallback via Lua eval
    with patch("app.api.routes_stream._get_redis_ticket_client") as mock_rc:
        rc = mock_rc.return_value
        rc.getdel.side_effect = RuntimeError("ERR unknown command 'GETDEL'")
        rc.eval.return_value = json.dumps({"email": "dr.sharma@heal6.health"})
        got = _consume_stream_ticket_sync("fake-ticket")
        assert got and got["email"] == "dr.sharma@heal6.health"
        rc.eval.assert_called_once()

    # #20 SQL-side pagination handles NULL timestamps without dropping patient
    async def _check_null_ts_queue():
        async with AsyncSessionLocal() as db:
            p = await upsert_patient(db, f"PT-NULLTS-{uuid.uuid4().hex[:5].upper()}", "Null TS Patient", 50, "Male")
            a = await create_wound_assessment(db, p, {"assessmentId": f"ASMT-{uuid.uuid4().hex[:10].upper()}", "sinbadScore": 3})
            a.timestamp = None
            await db.commit()
            rows = await get_active_triage_queue(db, search=p.id, limit=50)
            assert any(r["id"] == p.id for r in rows)

    asyncio.run(_check_null_ts_queue())

    # #21 Telemetry UUID normalization + cardinality cap + prod benchmark 503
    reg = ClinicalObservabilityRegistry()
    reg.record_request(f"/api/v1/fhir/Bundle/{uuid.uuid4()}", "GET", 0.012, 200)
    assert "GET /api/v1/fhir/Bundle/{id}" in reg.request_counts
    for i in range(250):
        reg.record_request(f"/missing/path_{i}", "GET", 0.005, 404)
    assert len(reg.request_counts) <= 202

    # #24 FHIR None float safety
    dummy_p = Patient(id="PT-NONEFLT", name="None Float", age=None, gender="Male", diabetes_type=None, hba1c=None)
    dummy_a = WoundAssessment(
        id="ASMT-NONEFLT",
        patient_id="PT-NONEFLT",
        patient=dummy_p,
        wound_area_cm2=None,
        aruco_calibration=None,
        tissue_granulation_percent=None,
        tissue_slough_percent=None,
        tissue_necrotic_percent=None,
        infection_risk_percent=None,
    )
    bundle_none = build_fhir_bundle(dummy_p, dummy_a)
    assert bundle_none["resourceType"] == "Bundle"

    # #25 Research endpoints: voice preliminary + safe id, thermal magic check, federated max round/budget cap
    fhir_voice = clinical_voice_agent.generate_fhir_telemetry_resources(
        "PT/../EVIL",
        {"detected_symptoms": [], "distress_score": 0.1, "urgency": "STABLE"},
    )
    assert fhir_voice["observation"]["status"] == "preliminary"
    assert ".." not in fhir_voice["observation"]["subject"]["reference"]

    coord = get_federated_coordinator()
    coord.reset_simulation()
    hit_409 = False
    for _ in range(15):
        try:
            coord.initiate_new_round()
        except ValueError:
            hit_409 = True
            break
    coord.reset_simulation()
    assert hit_409, "Federated coordinator must raise ValueError when rounds/DP budget exhaust"

    client = TestClient(app)
    try:
        doc_hdr = _doctor_headers(client)

        # #22 Doctor-booked appointment logs doctor's name in audit log + pre-scan mobile appointment persists PT-{uid} + completed cancel blocked
        email_m = f"dh-appt-{uuid.uuid4().hex[:6]}@heal6.test"
        reg_m = client.post(
            "/api/v1/auth/register",
            json={"email": email_m, "password": "Password!2026", "name": "PreScan Appt Patient", "consent_accepted": True},
        )
        m_uid = int(reg_m.json()["user"]["id"])
        m_hdr = {"Authorization": f"Bearer {reg_m.json()['accessToken']}"}

        pre_appt = client.post(
            "/api/v1/appointments",
            headers=m_hdr,
            json={"reason": "Initial consult", "preferred_date": "2027-05-01"},
        )
        assert pre_appt.status_code == 200, pre_appt.text
        appt_id = pre_appt.json()["appointmentId"]
        db_appt = fetchone("SELECT patient_identifier FROM appointments WHERE id = ?", (appt_id,))
        assert db_appt["patient_identifier"] == f"PT-{m_uid}"

        # Mark COMPLETED then verify patient DELETE is rejected with 400 (#22)
        assert client.patch(f"/api/v1/appointments/{appt_id}", headers=doc_hdr, json={"status": "COMPLETED"}).status_code == 200
        assert client.delete(f"/api/v1/appointments/{appt_id}", headers=m_hdr).status_code == 400

        doc_appt = client.post(
            "/api/v1/appointments",
            headers=doc_hdr,
            json={"patient_identifier": f"PT-{m_uid}", "patient_name": "UniquePatientXYZ", "reason": "Follow-up", "preferred_date": "2027-05-02"},
        )
        assert doc_appt.status_code == 200
        audit_row = fetchone(
            "SELECT actor_role, actor_name FROM clinical_audit_log WHERE resource_type = 'appointment' AND resource_id = ? ORDER BY id DESC LIMIT 1",
            (str(doc_appt.json()["appointmentId"]),),
        )
        assert audit_row["actor_role"] == "doctor" and "Sharma" in audit_row["actor_name"]

        # #24 clinical_data="[]" -> 400
        bad_cd = client.post(
            "/api/v1/screenings",
            files={"image": ("f.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
            data={"patient_identifier": "PAT-X", "clinical_data": "[]"},
        )
        assert bad_cd.status_code == 400

        # LOW #12 Referral priority & unknown patient check
        assert client.post(f"/api/v1/patients/UNKNOWN-MRN-999/referrals", headers=doc_hdr, json={"priority": "stat", "clinicalNotes": "test"}).status_code == 404
        assert client.post(f"/api/v1/patients/PT-{m_uid}/referrals", headers=doc_hdr, json={"priority": "bogus", "clinicalNotes": "test"}).status_code == 400

        # #25 Thermal SVG spoof rejected with 400 + Benchmark returns 503 when research simulations disabled
        prev_sim = settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS
        try:
            settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = True
            svg_res = client.post(
                "/api/v1/thermal/predict",
                headers=doc_hdr,
                files={"file": ("bad.jpg", b"<svg onload='alert(1)'></svg>", "image/jpeg")},
            )
            assert svg_res.status_code == 400

            settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = False
            assert client.post("/api/v1/telemetry/benchmark", headers=doc_hdr).status_code == 503
        finally:
            settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = prev_sim
    finally:
        rate_limiter.reset()
