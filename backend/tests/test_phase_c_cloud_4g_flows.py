"""
Phase C Public Cloud & 4G/5G Readiness Regression Tests
=========================================================
Covers Category 3 + Category 5 fixes:
1. Reverse-proxy aware public URL resolution (`PUBLIC_BASE_URL`, `X-Forwarded-Proto/Host`, `TRUST_PROXY_HEADERS` guard).
2. Cloud object storage S3/R2 HTTP 403 fail-closed probe + unknown `STORAGE_BACKEND` misconfiguration guard in prod.
3. Non-blocking async rate limiter (`check_async`) + EventBus local SSE fallback when Redis is unavailable.
4. Lightweight 4G/5G polling (`GET /api/v1/reports?summary=true&limit=...&offset=...`, `ETag`/`304 Not Modified`,
   `GET /api/v1/reports/{report_number}` ownership enforcement) + `POST /api/v1/screenings` `Idempotency-Key` deduplication.
5. Transactional notifications (`is_email_configured` with `RESEND_API_KEY`, Expo push `DeviceNotRegistered` token pruning,
   `notify_clinic_critical_alert_sync`).
6. Clinical profile `hba1c` persistence + case-insensitive `Patient` & `appointments.patient_name` sync + audit log.
7. Appointment date/state validation, cancellation guards, audit logging, and `/doctor?limit=...` pagination.
8. Cloud re-verification photo `storageKey` cleanup from `WoundAssessment.action_plan["reverifyPhotos"]` on account delete.
9. Patient-authorized HL7 FHIR R4 Bundle export + `/download` (`application/fhir+json`) + bundled `ServiceRequest` + audit logs.
"""

import asyncio
import base64
import io
import json
import os
import sys
import tempfile
import uuid
from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

_PC_TMP = tempfile.mkdtemp(prefix="heal6_phase_c_")
_PC_DB = os.path.join(_PC_TMP, "phase_c_cloud.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_PC_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _PC_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.core.config import resolve_public_base_url, settings
from app.core.database import engine as async_db_engine, init_db
from app.core.event_bus import EventBus
from app.core.rate_limit import rate_limiter
from app.db.patient_db import execute, fetchall, fetchone, init_patient_db
from app.main import app
from app.services import notification_service
from app.services.object_storage import ClinicalObjectStorage, object_storage


def _ensure_dbs():
    asyncio.run(init_db())
    init_patient_db()
    asyncio.run(async_db_engine.dispose())


def _sample_foot_jpeg_bytes(w: int = 800, h: int = 600) -> bytes:
    rng = np.random.default_rng(77)
    arr = rng.integers(85, 195, size=(h, w, 3), dtype=np.uint8)
    arr[210:330, 310:450] = [190, 72, 68]
    img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def _fake_ai_patches():
    fake_task1 = {
        "prediction": "Abnormal(Ulcer)",
        "is_ulcer": True,
        "confidence": 89.2,
        "infection_probability": 0.78,
    }
    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[210:330, 310:450] = 1
    fake_seg = {
        "mask_pixel_count": 16800,
        "total_wound_pixels": 16800,
        "is_wound_detected": True,
        "coverage_percentage": 3.5,
        "tissue_breakdown": {"granulation": 50.0, "slough": 35.0, "necrotic": 15.0},
        "mask_image_base64": "A" * 2048,
        "cropped_image_base64": "B" * 2048,
        "cropped_mask_base64": "C" * 2048,
        "wound_roi": {"x": 310, "y": 210, "width": 140, "height": 120},
        "raw_mask_np": raw_mask,
    }
    return fake_task1, fake_seg


def _doctor_headers(client: TestClient) -> dict:
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "dr.chen@heal6.health", "password": "Vascular@STAT2026"},
    )
    if login_res.status_code == 200:
        return {"Authorization": f"Bearer {login_res.json()['access_token']}"}
    reg_res = client.post(
        "/api/v1/auth/doctor-register",
        json={
            "name": "Dr. Phase C Clinician",
            "email": f"doc-pc-{uuid.uuid4().hex[:6]}@heal6.health",
            "password": "ClinicDoc!2026Strong",
            "department": "Podiatry & Limb Salvage",
            "license": "MD-PC-9901",
            "invite_code": settings.DOCTOR_INVITE_CODE,
        },
    )
    assert reg_res.status_code == 200, reg_res.text
    return {"Authorization": f"Bearer {reg_res.json()['access_token']}"}


def test_resolve_public_base_url_proxy_and_explicit():
    prev_public = settings.PUBLIC_BASE_URL
    prev_trust = settings.TRUST_PROXY_HEADERS
    prev_prod = settings.IS_PRODUCTION
    prev_allowed = settings.ALLOWED_PUBLIC_HOSTS
    try:
        req = SimpleNamespace(
            base_url="http://internal-backend:8000/",
            client=SimpleNamespace(host="10.0.0.5"),
            headers={
                "x-forwarded-proto": "https",
                "x-forwarded-host": "api.heal6.example",
            },
        )
        settings.PUBLIC_BASE_URL = "https://cdn-api.heal6.health"
        assert resolve_public_base_url(req) == "https://cdn-api.heal6.health"

        settings.PUBLIC_BASE_URL = ""
        settings.TRUST_PROXY_HEADERS = True
        settings.ALLOWED_PUBLIC_HOSTS = "api.heal6.example"
        assert resolve_public_base_url(req) == "https://api.heal6.example"

        # When untrusted proxy in production, spoofed forwarded headers are ignored
        settings.IS_PRODUCTION = True
        settings.TRUST_PROXY_HEADERS = False
        assert resolve_public_base_url(req) == "http://internal-backend:8000"
    finally:
        settings.PUBLIC_BASE_URL = prev_public
        settings.TRUST_PROXY_HEADERS = prev_trust
        settings.IS_PRODUCTION = prev_prod
        settings.ALLOWED_PUBLIC_HOSTS = prev_allowed


def test_object_storage_s3_403_fails_closed_and_unknown_backend():
    prev_backend = settings.STORAGE_BACKEND
    prev_ep = settings.S3_ENDPOINT_URL
    prev_bkt = settings.S3_BUCKET
    prev_ak = settings.S3_ACCESS_KEY_ID
    prev_sk = settings.S3_SECRET_ACCESS_KEY
    prev_prod = settings.IS_PRODUCTION
    prev_env = settings.ENVIRONMENT
    store = ClinicalObjectStorage()
    try:
        settings.STORAGE_BACKEND = "s3"
        settings.S3_ENDPOINT_URL = "https://s3.example.com"
        settings.S3_BUCKET = "heal6-clinical"
        settings.S3_ACCESS_KEY_ID = "AKIA_TEST"
        settings.S3_SECRET_ACCESS_KEY = "SECRET_TEST"

        mock_client = MagicMock()
        mock_client.head.return_value = SimpleNamespace(status_code=403)
        with patch.object(store, "_client", return_value=mock_client):
            store._health_cache_ts = 0.0
            assert store._probe_remote_bucket("s3") is False

        mock_client.head.return_value = SimpleNamespace(status_code=200)
        with patch.object(store, "_client", return_value=mock_client):
            store._health_cache_ts = 0.0
            assert store._probe_remote_bucket("s3") is True

        settings.IS_PRODUCTION = True
        settings.ENVIRONMENT = "production"
        settings.STORAGE_BACKEND = "unknown_cloud"
        info = store.health_info()
        assert info["backend"] == "misconfigured"
        assert info["writable"] is False
    finally:
        settings.STORAGE_BACKEND = prev_backend
        settings.S3_ENDPOINT_URL = prev_ep
        settings.S3_BUCKET = prev_bkt
        settings.S3_ACCESS_KEY_ID = prev_ak
        settings.S3_SECRET_ACCESS_KEY = prev_sk
        settings.IS_PRODUCTION = prev_prod
        settings.ENVIRONMENT = prev_env


def test_rate_limiter_check_async_and_event_bus_local_fallback():
    rate_limiter.reset()

    async def _run():
        k = f"phasec-rl-{uuid.uuid4().hex[:8]}"
        ok1, r1 = await rate_limiter.check_async(k, limit=2, window_seconds=60)
        ok2, r2 = await rate_limiter.check_async(k, limit=2, window_seconds=60)
        ok3, r3 = await rate_limiter.check_async(k, limit=2, window_seconds=60)
        assert (ok1, r1) == (True, 0)
        assert (ok2, r2) == (True, 0)
        assert ok3 is False and r3 >= 1

        bus = EventBus()
        q = asyncio.Queue(maxsize=4)
        bus.sse_queues.add(q)
        await bus.broadcast("TEST_PHASE_C", {"ok": True})
        msg = json.loads(q.get_nowait())
        assert msg["type"] == "TEST_PHASE_C"
        assert msg["data"]["ok"] is True

    try:
        asyncio.run(_run())
    finally:
        rate_limiter.reset()


def test_reports_summary_etag_304_detail_and_idempotency():
    _ensure_dbs()
    rate_limiter.reset()
    fake_task1, fake_seg = _fake_ai_patches()
    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.75}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
        ):
            client = TestClient(app)
            email1 = f"pc-pat1-{uuid.uuid4().hex[:6]}@heal6.test"
            email2 = f"pc-pat2-{uuid.uuid4().hex[:6]}@heal6.test"
            r1 = client.post(
                "/api/v1/auth/register",
                json={"email": email1, "password": "Password!2026", "name": "Summary Patient", "consent_accepted": True},
            )
            r2 = client.post(
                "/api/v1/auth/register",
                json={"email": email2, "password": "Password!2026", "name": "Other Patient", "consent_accepted": True},
            )
            assert r1.status_code == 200 and r2.status_code == 200
            h1 = {"Authorization": f"Bearer {r1.json()['accessToken']}"}
            h2 = {"Authorization": f"Bearer {r2.json()['accessToken']}"}

            img_bytes = _sample_foot_jpeg_bytes()
            idem_key = f"idem-{uuid.uuid4().hex}"
            pid = f"PT-PC-{uuid.uuid4().hex[:6].upper()}"
            payload_data = {
                "patient_identifier": pid,
                "clinical_data": json.dumps({
                    "name": "Summary Patient",
                    "age": 55,
                    "gender": "Male",
                    "diabetesType": "Type 2",
                    "site": "hindfoot",
                    "ischemia": "intact",
                    "neuropathy": "intact",
                    "bacterialInfection": "present",
                    "depth": "superficial",
                    "consentAccepted": True,
                }),
            }

            s1 = client.post(
                "/api/v1/screenings",
                headers={**h1, "Idempotency-Key": idem_key},
                files={"image": ("foot.jpg", img_bytes, "image/jpeg")},
                data=payload_data,
            )
            assert s1.status_code == 200, s1.text
            rep_no = s1.json()["reportNumber"]

            # Retrying with identical Idempotency-Key deduplicates the upload
            s2 = client.post(
                "/api/v1/screenings",
                headers={**h1, "Idempotency-Key": idem_key},
                files={"image": ("foot.jpg", img_bytes, "image/jpeg")},
                data=payload_data,
            )
            assert s2.status_code == 200, s2.text
            assert s2.json()["reportNumber"] == rep_no

            # Lightweight summary endpoint strips heavy base64 payloads & emits ETag
            sum_res = client.get("/api/v1/reports?summary=true&limit=10&offset=0", headers=h1)
            assert sum_res.status_code == 200, sum_res.text
            etag = sum_res.headers.get("etag")
            assert etag, "Expected ETag header on summary reports endpoint"
            rows = sum_res.json()
            assert len(rows) == 1
            diag = rows[0].get("aiDiagnostics", {})
            assert diag.get("maskImageBase64") == ""
            assert diag.get("croppedImageBase64") == ""
            assert diag.get("croppedMaskBase64") == ""
            assert "gradcam_heatmap_base64" not in diag.get("gradcam", {})
            assert "gradcam_overlay_base64" not in diag.get("gradcam", {})
            assert "depth_map_base64" not in diag.get("volumetric", {})
            assert "mesh_3d" not in diag.get("volumetric", {})

            # Conditional request with matching ETag short-circuits with 304
            not_mod = client.get(
                "/api/v1/reports?summary=true&limit=10&offset=0",
                headers={**h1, "If-None-Match": etag},
            )
            assert not_mod.status_code == 304

            # On-demand detail endpoint returns full masks + enforces ownership
            det_ok = client.get(f"/api/v1/reports/{rep_no}", headers=h1)
            assert det_ok.status_code == 200, det_ok.text
            assert len(det_ok.json()["aiDiagnostics"]["maskImageBase64"]) > 100

            det_forbidden = client.get(f"/api/v1/reports/{rep_no}", headers=h2)
            assert det_forbidden.status_code == 403
    finally:
        rate_limiter.reset()


def test_notification_service_resend_pruning_and_clinic_alerts():
    _ensure_dbs()
    rate_limiter.reset()
    prev_resend = settings.RESEND_API_KEY
    prev_smtp_host = settings.SMTP_HOST
    prev_smtp_user = settings.SMTP_USER
    prev_smtp_pass = settings.SMTP_PASS
    prev_alerts = list(settings.CLINIC_ALERT_EMAILS)
    try:
        settings.SMTP_HOST = ""
        settings.SMTP_USER = ""
        settings.SMTP_PASS = ""
        settings.RESEND_API_KEY = "re_test_key_phase_c"
        assert notification_service.is_email_configured() is True

        client = TestClient(app)
        email = f"pc-push-{uuid.uuid4().hex[:6]}@heal6.test"
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "Password!2026", "name": "Push Patient", "consent_accepted": True},
        )
        assert reg.status_code == 200
        uid = int(reg.json()["user"]["id"])
        dead_tok = f"ExponentPushToken[dead-{uuid.uuid4().hex[:8]}]"
        assert notification_service.register_push_token_sync(uid, dead_tok, "android") is True

        mock_resp = SimpleNamespace(
            status_code=200,
            text="ok",
            json=lambda: {"data": [{"status": "error", "details": {"error": "DeviceNotRegistered"}}]},
        )
        with patch("app.services.notification_service.httpx.Client") as mock_http_cls:
            mock_http_cls.return_value.__enter__.return_value.post.return_value = mock_resp
            sent = notification_service.send_expo_push_to_user_sync(uid, "Review Ready", "Tap to view")
        assert sent == 0
        rem = fetchone(
            "SELECT expo_push_token FROM device_push_tokens WHERE expo_push_token = ?",
            (dead_tok,),
        )
        assert rem is None, "Dead Expo push token should be pruned on DeviceNotRegistered"

        settings.CLINIC_ALERT_EMAILS = ["oncall1@clinic.test", "oncall2@clinic.test"]
        with patch("app.services.notification_service.send_transactional_email", return_value=True) as spy_mail:
            count = notification_service.notify_clinic_critical_alert_sync(
                "Critical SINBAD 5/6",
                "Immediate escalation required",
                event_type="CRITICAL_SCREENING",
                patient_id="PT-ALERT-1",
            )
        assert count == 2
        assert spy_mail.call_count == 2
    finally:
        settings.RESEND_API_KEY = prev_resend
        settings.SMTP_HOST = prev_smtp_host
        settings.SMTP_USER = prev_smtp_user
        settings.SMTP_PASS = prev_smtp_pass
        settings.CLINIC_ALERT_EMAILS = prev_alerts
        rate_limiter.reset()


def test_profile_hba1c_sync_and_audit_log():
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
            email = f"pc-prof-{uuid.uuid4().hex[:6]}@heal6.test"
            reg = client.post(
                "/api/v1/auth/register",
                json={"email": email, "password": "Password!2026", "name": "Old Name", "consent_accepted": True},
            )
            assert reg.status_code == 200
            uid = int(reg.json()["user"]["id"])
            headers = {"Authorization": f"Bearer {reg.json()['accessToken']}"}

            pid = f"PT-PROF-{uuid.uuid4().hex[:6].upper()}"
            scr = client.post(
                "/api/v1/screenings",
                headers=headers,
                files={"image": ("foot.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={
                    "patient_identifier": pid,
                    "clinical_data": json.dumps({"name": "Old Name", "age": 50, "gender": "Male", "consentAccepted": True}),
                },
            )
            assert scr.status_code == 200

            future_day = (date.today() + timedelta(days=3)).isoformat()
            appt = client.post(
                "/api/v1/appointments",
                headers=headers,
                json={"patient_identifier": pid, "reason": "Follow-up", "preferred_date": future_day},
            )
            assert appt.status_code == 200

            upd = client.put(
                "/api/v1/profile/me",
                headers=headers,
                json={
                    "name": "Updated Patient Name",
                    "age": "52",
                    "gender": "Female",
                    "diabetesType": "type2",
                    "hba1c": "8.1%",
                },
            )
            assert upd.status_code == 200, upd.text
            assert upd.json()["hba1c"] == "8.1%"
            assert upd.json()["name"] == "Updated Patient Name"

            me = client.get("/api/v1/profile/me", headers=headers)
            assert me.status_code == 200 and me.json()["hba1c"] == "8.1%"

            # Patient clinical chart synced (case-insensitive MRN)
            doc_headers = _doctor_headers(client)
            chart = client.get(f"/api/v1/patients/{pid}", headers=doc_headers)
            assert chart.status_code == 200
            assert chart.json()["name"] == "Updated Patient Name"
            assert chart.json()["hba1c"] == "8.1%"

            # Appointments synced patient_name
            appt_row = fetchone("SELECT patient_name FROM appointments WHERE user_id = ? ORDER BY id DESC LIMIT 1", (uid,))
            assert appt_row is not None and appt_row["patient_name"] == "Updated Patient Name"

            audit = fetchone(
                "SELECT action FROM clinical_audit_log WHERE resource_type = 'profile' AND resource_id = ? AND action = 'PATIENT_PROFILE_UPDATED'",
                (str(uid),),
            )
            assert audit is not None
    finally:
        rate_limiter.reset()


def test_appointment_validation_state_guard_and_audit():
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    try:
        email = f"pc-appt-{uuid.uuid4().hex[:6]}@heal6.test"
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "Password!2026", "name": "Appt Patient", "consent_accepted": True},
        )
        assert reg.status_code == 200
        headers = {"Authorization": f"Bearer {reg.json()['accessToken']}"}

        # Blank preferred_date and blank reason rejected
        blank_date = client.post(
            "/api/v1/appointments",
            headers=headers,
            json={"reason": "Routine care", "preferred_date": "   "},
        )
        assert blank_date.status_code == 400

        future_day = (date.today() + timedelta(days=5)).isoformat()
        created = client.post(
            "/api/v1/appointments",
            headers=headers,
            json={"reason": "Ulcer check", "preferred_date": future_day, "preferred_time": "10:00 AM"},
        )
        assert created.status_code == 200, created.text
        appt_id = created.json()["appointment"]["id"]

        # Patient cannot self-confirm or set invalid status
        bad_status = client.patch(
            f"/api/v1/appointments/{appt_id}",
            headers=headers,
            json={"status": "INVALID_STATE"},
        )
        assert bad_status.status_code == 400
        self_confirm = client.patch(
            f"/api/v1/appointments/{appt_id}",
            headers=headers,
            json={"status": "CONFIRMED"},
        )
        assert self_confirm.status_code == 403

        cancelled = client.delete(f"/api/v1/appointments/{appt_id}", headers=headers)
        assert cancelled.status_code == 200

        # Patient cannot reschedule/modify a CANCELLED appointment
        patch_cancelled = client.patch(
            f"/api/v1/appointments/{appt_id}",
            headers=headers,
            json={"preferred_date": (date.today() + timedelta(days=6)).isoformat(), "status": "RESCHEDULED"},
        )
        assert patch_cancelled.status_code == 400

        audit = fetchone(
            "SELECT action FROM clinical_audit_log WHERE resource_type = 'appointment' AND resource_id = ? AND action = 'APPOINTMENT_CANCELLED'",
            (str(appt_id),),
        )
        assert audit is not None

        doc_headers = _doctor_headers(client)
        doc_list = client.get("/api/v1/appointments/doctor?limit=5", headers=doc_headers)
        assert doc_list.status_code == 200 and len(doc_list.json()) <= 5
    finally:
        rate_limiter.reset()


def test_reverify_photo_cloud_cleanup_on_account_delete():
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
            email = f"pc-revdel-{uuid.uuid4().hex[:6]}@heal6.test"
            reg = client.post(
                "/api/v1/auth/register",
                json={"email": email, "password": "Password!2026", "name": "Reverify Del Patient", "consent_accepted": True},
            )
            assert reg.status_code == 200
            headers = {"Authorization": f"Bearer {reg.json()['accessToken']}"}

            pid = f"PT-REV-{uuid.uuid4().hex[:6].upper()}"
            scr = client.post(
                "/api/v1/screenings",
                headers=headers,
                files={"image": ("foot.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={
                    "patient_identifier": pid,
                    "clinical_data": json.dumps({"name": "Reverify Del Patient", "age": 58, "gender": "Male", "consentAccepted": True}),
                },
            )
            assert scr.status_code == 200
            rep_no = scr.json()["reportNumber"]

            b64_img = base64.b64encode(_sample_foot_jpeg_bytes(320, 240)).decode("utf-8")
            rev = client.post(
                f"/api/v1/patients/{pid}/reverify",
                headers=headers,
                json={
                    "patientNotes": "Updated plantar angle",
                    "reportNumber": rep_no,
                    "extraPhotos": [f"data:image/jpeg;base64,{b64_img}"],
                },
            )
            assert rev.status_code == 200, rev.text

            doc_headers = _doctor_headers(client)
            chart = client.get(f"/api/v1/patients/{pid}", headers=doc_headers)
            assert chart.status_code == 200
            photos = chart.json().get("actionPlan", {}).get("reverifyPhotos", [])
            assert len(photos) == 1 and photos[0].get("storageKey")
            reverify_key = photos[0]["storageKey"]

            deleted_keys = []
            orig_delete = object_storage.delete_object

            def _spy_delete(k: str):
                deleted_keys.append(k)
                return orig_delete(k)

            with patch.object(object_storage, "delete_object", side_effect=_spy_delete):
                del_res = client.delete("/api/v1/auth/account", headers=headers)
            assert del_res.status_code == 200, del_res.text
            assert reverify_key in deleted_keys, f"Expected {reverify_key} to be cleaned up, saw {deleted_keys}"
    finally:
        rate_limiter.reset()


def test_patient_authorized_fhir_r4_bundle_and_invariants():
    _ensure_dbs()
    rate_limiter.reset()
    fake_task1, fake_seg = _fake_ai_patches()
    try:
        with (
            patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
            patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
            patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.8}),
            patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
        ):
            client = TestClient(app)
            reg_a = client.post(
                "/api/v1/auth/register",
                json={"email": f"pc-fa-{uuid.uuid4().hex[:6]}@heal6.test", "password": "Password!2026", "name": "FHIR Owner", "consent_accepted": True},
            )
            reg_b = client.post(
                "/api/v1/auth/register",
                json={"email": f"pc-fb-{uuid.uuid4().hex[:6]}@heal6.test", "password": "Password!2026", "name": "FHIR Stranger", "consent_accepted": True},
            )
            assert reg_a.status_code == 200 and reg_b.status_code == 200
            hdr_a = {"Authorization": f"Bearer {reg_a.json()['accessToken']}"}
            hdr_b = {"Authorization": f"Bearer {reg_b.json()['accessToken']}"}

            pid = f"PT-FHIR-{uuid.uuid4().hex[:6].upper()}"
            scr = client.post(
                "/api/v1/screenings",
                headers=hdr_a,
                files={"image": ("foot.jpg", _sample_foot_jpeg_bytes(), "image/jpeg")},
                data={
                    "patient_identifier": pid,
                    "clinical_data": json.dumps({
                        "name": "FHIR Owner",
                        "age": 60,
                        "gender": "Female",
                        "diabetesType": "Type 2",
                        "hba1c": "7.8%",
                        "site": "hindfoot",
                        "consentAccepted": True,
                    }),
                },
            )
            assert scr.status_code == 200, scr.text

            doc_headers = _doctor_headers(client)
            ref = client.post(
                f"/api/v1/patients/{pid}/referrals",
                headers=doc_headers,
                json={"department": "vascular_surgery", "priority": "stat", "clinicalNotes": "Urgent duplex."},
            )
            assert ref.status_code == 200, ref.text

            # Unauthenticated rejected 401; wrong patient rejected 403
            assert client.get(f"/api/v1/fhir/Bundle/{pid}").status_code == 401
            assert client.get(f"/api/v1/fhir/Bundle/{pid}", headers=hdr_b).status_code == 403

            bundle_res = client.get(f"/api/v1/fhir/Bundle/{pid}", headers=hdr_a)
            assert bundle_res.status_code == 200, bundle_res.text
            bundle = bundle_res.json()
            assert bundle["resourceType"] == "Bundle"

            resources = [e["resource"] for e in bundle.get("entry", []) if isinstance(e, dict) and e.get("resource")]
            rtypes = [r.get("resourceType") for r in resources]
            assert "Patient" in rtypes
            assert "DiagnosticReport" in rtypes
            assert "ServiceRequest" in rtypes

            pat_res = next(r for r in resources if r["resourceType"] == "Patient")
            ext_urls = [ext.get("url", "") for ext in pat_res.get("extension", [])]
            assert any("hba1c" in u.lower() for u in ext_urls)

            diag_res = next(r for r in resources if r["resourceType"] == "DiagnosticReport")
            assert "presentedForm" not in diag_res or len(diag_res["presentedForm"]) > 0

            sinbad_obs = next(
                r for r in resources
                if r["resourceType"] == "Observation"
                and any(c.get("code") == "39135-9" for c in (r.get("code") or {}).get("coding", []))
                and r.get("component")
            )
            assert len(sinbad_obs["component"]) >= 6

            dl_res = client.get(f"/api/v1/fhir/Bundle/{pid}/download", headers=hdr_a)
            assert dl_res.status_code == 200
            assert dl_res.headers["content-type"].startswith("application/fhir+json")

            audit_exp = fetchone(
                "SELECT action FROM clinical_audit_log WHERE action = 'FHIR_BUNDLE_VIEWED' AND resource_id = ?",
                (pid,),
            )
            audit_dl = fetchone(
                "SELECT action FROM clinical_audit_log WHERE action = 'FHIR_BUNDLE_DOWNLOADED' AND resource_id = ?",
                (pid,),
            )
            assert audit_exp is not None and audit_dl is not None
    finally:
        rate_limiter.reset()
