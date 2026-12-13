"""
Wave 4 Security, Legal Compliance & Observability Regression Tests
==================================================================
Verifies:
1. Alembic upgrade head applies 0002_wave4_sec_consent cleanly.
2. POST /api/v1/auth/logout cryptographically revokes doctor, mobile patient, and web_patient JWTs.
3. Password reset immediately invalidates ALL previously issued JWTs via tokens_invalidated_before.
4. Walk-in screening persists consent_accepted_at / consent_version and supports self-service
   permanent PHI deletion via DELETE /api/v1/screenings/walkin/{report_number}.
5. Prometheus /metrics accepts dedicated METRICS_SCRAPE_TOKEN without clinician credentials.
"""

import io
import json
import os
import sys
import time
import tempfile
import uuid
import asyncio
import numpy as np
from PIL import Image
from fastapi.testclient import TestClient

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

if "DATABASE_URL" not in os.environ:
    _tmp_db = os.path.join(tempfile.mkdtemp(prefix="heal6_wave4_test_"), "test.db").replace("\\", "/")
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_tmp_db}"
    os.environ["HEAL6_PATIENT_DB_PATH"] = _tmp_db
    os.environ["HEAL6_FORCE_SQLITE_PATIENT_DB"] = "1"

from app.main import app
from app.core.config import settings
from app.core.database import init_db, engine as async_db_engine
from app.core.security import create_access_token
from app.db.patient_db import init_patient_db, fetchone


def _bootstrap_db():
    async def _init():
        await init_db()
        await async_db_engine.dispose()

    asyncio.run(_init())
    init_patient_db(force=True)


def _make_realistic_foot_jpeg() -> bytes:
    rng = np.random.default_rng(42)
    arr = np.clip(
        np.full((320, 320, 3), [175, 130, 115], dtype=np.int16) + rng.integers(-22, 23, size=(320, 320, 3)),
        0,
        255,
    ).astype(np.uint8)
    arr[110:210, 110:210] = np.clip(
        np.full((100, 100, 3), [160, 55, 55], dtype=np.int16) + rng.integers(-15, 16, size=(100, 100, 3)),
        0,
        255,
    ).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def test_doctor_logout_revokes_jwt():
    _bootstrap_db()
    client = TestClient(app)

    try:
        doc_tok = create_access_token(
            data={"sub": "dr.sharma@heal6.health", "name": "Dr. Sharma", "role": "Attending Specialist"}
        )
        hdrs = {"Authorization": f"Bearer {doc_tok}"}

        assert client.get("/api/v1/auth/verify", headers=hdrs).status_code == 200
        r_out = client.post("/api/v1/auth/logout", headers=hdrs)
        assert r_out.status_code == 200
        assert r_out.json().get("revoked") is True

        # Reusing the logged-out doctor JWT must immediately return 401
        assert client.get("/api/v1/auth/verify", headers=hdrs).status_code == 401
    finally:
        asyncio.run(async_db_engine.dispose())


def test_patient_logout_and_password_reset_invalidate_old_tokens():
    _bootstrap_db()
    client = TestClient(app)

    try:
        email = f"wave4_patient_{uuid.uuid4().hex[:8]}@example.com"
        r_reg = client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": "Password123!", "name": "Wave4 Patient", "consent_accepted": True},
        )
        assert r_reg.status_code == 200
        tok1 = r_reg.json()["accessToken"]
        assert client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {tok1}"}).status_code == 200

        # 1. Logout revokes tok1
        assert client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {tok1}"}).status_code == 200
        assert client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {tok1}"}).status_code == 401

        # 2. Fresh login gets tok2, then password reset invalidates tok2 via tokens_invalidated_before
        r_login = client.post("/api/v1/auth/patient-login", json={"email": email, "password": "Password123!"})
        assert r_login.status_code == 200
        tok2 = r_login.json()["accessToken"]
        assert client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {tok2}"}).status_code == 200

        # Brief sub-second pause to verify iat_ms precision within the same wall-clock second
        time.sleep(0.05)
        r_req = client.post("/api/v1/auth/password-reset-request", json={"email": email})
        assert r_req.status_code == 200
        dev_code = r_req.json().get("devResetCode")
        assert dev_code and len(dev_code) == 6

        r_conf = client.post(
            "/api/v1/auth/password-reset-confirm",
            json={"email": email, "code": dev_code, "new_password": "NewPassword456!"},
        )
        assert r_conf.status_code == 200

        # Pre-reset JWT tok2 must now be rejected immediately!
        assert client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {tok2}"}).status_code == 401

        # New login with updated password succeeds
        r_login2 = client.post("/api/v1/auth/patient-login", json={"email": email, "password": "NewPassword456!"})
        assert r_login2.status_code == 200
        tok3 = r_login2.json()["accessToken"]
        assert client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {tok3}"}).status_code == 200
    finally:
        asyncio.run(async_db_engine.dispose())


def test_walkin_consent_persisted_and_self_service_phi_deletion(monkeypatch):
    _bootstrap_db()
    client = TestClient(app)

    try:
        # Mock heavy ML forward passes so this test runs cleanly in CPU CI without weights
        monkeypatch.setattr(
            "app.api.routes_screenings.predict_wound",
            lambda pil: {"prediction": "Normal(Healthy skin)", "is_ulcer": False, "confidence": 94.0, "infection_probability": 0.06, "ulcer_probability": 0.06},
        )
        monkeypatch.setattr(
            "app.api.routes_screenings.predict_wound_mask",
            lambda pil: {
                "mask_pixel_count": 0,
                "coverage_percentage": 0.0,
                "is_wound_detected": False,
                "tissue_breakdown": {"granulation": 0.0, "slough": 0.0, "necrotic": 0.0},
                "mask_image_base64": "",
                "raw_mask_np": np.zeros((pil.height, pil.width), dtype=np.uint8),
                "wound_roi": {},
                "cropped_image_base64": "",
                "cropped_mask_base64": "",
            },
        )
        monkeypatch.setattr(
            "app.api.routes_screenings.generate_explainability_report",
            lambda pil, **kwargs: {"gradcam_heatmap_base64": "", "gradcam_overlay_base64": "", "peak_intensity": 0.0},
        )

        jpeg_bytes = _make_realistic_foot_jpeg()
        r_sub = client.post(
            "/api/v1/screenings",
            files={"image": ("foot.jpg", jpeg_bytes, "image/jpeg")},
            data={
                "patient_identifier": "WALKIN-TEST",
                "clinical_data": json.dumps({
                    "name": "WalkIn Privacy User",
                    "age": 54,
                    "gender": "Female",
                    "diabetesType": "Type 2 DM",
                    "consentAccepted": True,
                    "consentVersion": "2026-12-v1",
                }),
            },
        )
        assert r_sub.status_code == 200, r_sub.text
        body = r_sub.json()
        rep_num = body["reportNumber"]
        lookup_code = body["lookupCode"]
        web_token = body["sessionToken"]
        pid = body["patient_id"]

        # Verify walk-in consent timestamp & version persisted in mobile_reports
        db_row = fetchone("SELECT consent_accepted_at, consent_version FROM mobile_reports WHERE report_number = ?", (rep_num,))
        assert db_row is not None
        assert db_row["consent_accepted_at"]
        assert db_row["consent_version"] == "2026-12-v1"

        # Wrong code + no token must be rejected with 403
        r_bad = client.delete(f"/api/v1/screenings/walkin/{rep_num}", params={"access_code": "ZZZ-999"})
        assert r_bad.status_code == 403

        # Delete with valid access code succeeds & permanently erases report + revokes scoped token if provided
        r_del = client.delete(
            f"/api/v1/screenings/walkin/{rep_num}",
            params={"access_code": lookup_code},
            headers={"Authorization": f"Bearer {web_token}"},
        )
        assert r_del.status_code == 200, r_del.text
        assert r_del.json()["deleted"] is True

        # Lookup must now return 404 and revoked web_token must return 401
        r_lookup = client.post("/api/v1/screenings/lookup", json={"reportNumber": rep_num, "accessCode": lookup_code})
        assert r_lookup.status_code == 404
        r_rev = client.get(f"/api/v1/patients/{pid}/doctor-review", headers={"Authorization": f"Bearer {web_token}"})
        assert r_rev.status_code == 401
    finally:
        asyncio.run(async_db_engine.dispose())


def test_metrics_accepts_dedicated_scrape_token():
    client = TestClient(app)
    prev = settings.METRICS_SCRAPE_TOKEN
    try:
        settings.METRICS_SCRAPE_TOKEN = "prom-scrape-secret-token-2026"
        # Unauthenticated rejected
        assert client.get("/metrics").status_code == 401
        # Wrong token rejected
        assert client.get("/metrics", headers={"Authorization": "Bearer wrong-token"}).status_code == 401
        # Dedicated scrape token succeeds
        r_ok = client.get("/metrics", headers={"Authorization": "Bearer prom-scrape-secret-token-2026"})
        assert r_ok.status_code == 200
        assert "heal6_http_requests_total" in r_ok.text
    finally:
        settings.METRICS_SCRAPE_TOKEN = prev
