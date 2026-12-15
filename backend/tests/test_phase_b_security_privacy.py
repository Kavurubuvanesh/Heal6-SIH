"""
Phase B Security, Privacy & Store Compliance Regression Tests
==============================================================
Covers all Category 4 fixes:
1. B.1 Rate-limit hardening:
   - Rotating fake Authorization headers cannot bypass IP-keyed auth/lookup limits.
   - Malformed X-Forwarded-For values are rejected instead of used as rate-limit keys.
   - Password reset request and walk-in lookup enforce per-email / per-report caps.
2. B.2 Revoked & invalidated media/PDF tokens:
   - /api/v1/auth/logout and account deletion invalidate JWT + media tokens + pdf_tokens.
   - Revoked sessions reject previously minted signed PDF & image URLs.
   - PHI responses carry Cache-Control: no-store and X-Content-Type-Options: nosniff.
3. B.3 Phone mis-linking prevention:
   - Short 7-digit overlap, country-prefix mismatch (+1 vs +91), and ambiguous multi-account
     phone matches return None instead of linking to the wrong patient.
4. B.4 Full PHI deletion:
   - Account deletion purges user row, screenings, re-verification photos in object storage,
     revoked_tokens, and scrubs PII (email/phone/name/details_json) from clinical_audit_log.
5. B.5 Upload safety:
   - Spoofed SVG/PDF payloads with image/jpeg content-type fail magic-byte validation (HTTP 400).
   - Pixel-bomb > MAX_SAFE_IMAGE_PIXELS raises InvalidImageUploadError.
   - EXIF metadata is stripped during sanitization.
6. B.7 Legal & store compliance:
   - Registration and Google OAuth reject missing consent_accepted (HTTP 400).
   - GET /api/v1/auth/legal-info returns public privacy/terms/disclaimer/deletion URLs.
"""

import asyncio
import io
import json
import os
import sys
import tempfile
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

_PB_TMP = tempfile.mkdtemp(prefix="heal6_phase_b_")
_PB_DB = os.path.join(_PB_TMP, "phase_b_security.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_PB_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _PB_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.core.database import init_db
from app.core.rate_limit import _validate_ip, rate_limiter
from app.core.security import create_media_token, decode_access_token, verify_media_token
from app.core.upload_safety import InvalidImageUploadError, validate_and_sanitize_image_bytes
from app.db.patient_db import (
    execute,
    fetchall,
    fetchone,
    init_patient_db,
    record_audit_event,
    resolve_mobile_user_by_contact,
)
from app.main import app
from app.services.object_storage import object_storage


def _ensure_dbs():
    asyncio.run(init_db())
    init_patient_db()


def _make_skin_jpeg_bytes(with_exif: bool = False) -> bytes:
    arr = np.zeros((240, 240, 3), dtype=np.uint8)
    arr[:, :, 0] = 205
    arr[:, :, 1] = 152
    arr[:, :, 2] = 135
    arr[90:150, 90:150] = [145, 58, 52]
    img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    if with_exif:
        exif = Image.Exif()
        exif[0x010F] = "PhaseBCameraMake"  # Make
        exif[0x0110] = "PhaseBModelX"      # Model
        img.save(buf, format="JPEG", quality=92, exif=exif.tobytes())
    else:
        img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def test_rate_limit_forged_headers_and_lockouts():
    """B.1: Fake Bearer headers cannot bypass IP rate limits; XFF validates IPs."""
    _ensure_dbs()
    assert _validate_ip("203.0.113.10") == "203.0.113.10"
    assert _validate_ip("bad' OR 1=1; --") is None

    rate_limiter.reset()
    client = TestClient(app)
    try:
        # 32 attempts with rotating bogus Bearer tokens must still trigger IP cap on auth bucket (30/60s)
        statuses = []
        for idx in range(32):
            res = client.post(
                "/api/v1/auth/patient-login",
                json={"email": f"nobody-{idx}@example.com", "password": "wrong-password-123"},
                headers={"Authorization": f"Bearer fake-token-{idx}"},
            )
            statuses.append(res.status_code)
        assert 429 in statuses, f"Expected HTTP 429 after exceeding auth bucket despite rotating Bearer headers, got {statuses}"
    finally:
        rate_limiter.reset()


def test_password_reset_and_walkin_lookup_lockout():
    """B.1: Per-email password reset cap & per-report walk-in lookup cap."""
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    try:
        email = f"rl-reset-{uuid.uuid4().hex[:8]}@example.com"
        for i in range(6):
            res = client.post("/api/v1/auth/password-reset-request", json={"email": email})
            if i < 5:
                assert res.status_code == 200, res.text
            else:
                assert res.status_code == 429, res.text

        # Walk-in report lookup wrong access code lockout (8/900s)
        rep_no = f"H6-RL-{uuid.uuid4().hex[:6].upper()}"
        assess_id = f"ASM-RL-{uuid.uuid4().hex[:6].upper()}"
        pat_id = f"PAT-RL-{uuid.uuid4().hex[:6].upper()}"
        execute(
            """
            INSERT INTO mobile_reports (
                user_id, report_number, assessment_id, patient_identifier,
                generated_at, image_path, access_code_hash, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                None,
                rep_no,
                assess_id,
                pat_id,
                "2026-12-01T00:00:00Z",
                f"uploads/{pat_id}/{rep_no}.jpg",
                "deadbeef" * 8,
                json.dumps({"reportNumber": rep_no, "patientId": pat_id}),
            ),
        )
        lock_statuses = []
        for _ in range(10):
            r = client.post(
                "/api/v1/screenings/lookup",
                json={"reportNumber": rep_no, "accessCode": "ZZZZZZ"},
            )
            lock_statuses.append(r.status_code)
        assert 429 in lock_statuses, f"Expected HTTP 429 lockout on wrong access codes, got {lock_statuses}"
    finally:
        rate_limiter.reset()


def test_revoked_media_tokens_and_phi_cache_headers():
    """B.2 & B.7: Logout invalidates media/pdf tokens; PHI responses carry no-store + nosniff."""
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    try:
        email = f"media-{uuid.uuid4().hex[:8]}@example.com"
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "name": "Media Revoke Patient",
                "email": email,
                "password": "StrongPassword!2026",
                "consent_accepted": True,
            },
        )
        assert reg.status_code == 200, reg.text
        reg_body = reg.json()
        access_token = reg_body["accessToken"]
        user_id = int(reg_body["user"]["id"])
        decoded = decode_access_token(access_token)
        assert decoded is not None and decoded.get("jti")
        session_jti = str(decoded["jti"])

        pat_id = f"PT-{user_id}"
        rep_no = f"H6-PB-{uuid.uuid4().hex[:6].upper()}"
        assess_id = f"ASM-PB-{uuid.uuid4().hex[:6].upper()}"
        img_bytes = _make_skin_jpeg_bytes()
        image_key = object_storage.put_bytes(
            f"uploads/{pat_id}/{rep_no}.jpg",
            img_bytes,
            content_type="image/jpeg",
        )

        payload = {
            "reportNumber": rep_no,
            "assessmentId": assess_id,
            "patientId": pat_id,
            "patientIdentifier": pat_id,
            "patient_record": {"id": pat_id, "name": "Media Revoke Patient"},
            "woundAreaCm2": 1.2,
            "calculatedSinbad": 1,
            "riskCategory": "LOW_CONCERN",
            "triageColor": "Green",
        }
        execute(
            """
            INSERT INTO mobile_reports (
                user_id, report_number, assessment_id, patient_identifier,
                generated_at, image_path, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                rep_no,
                assess_id,
                pat_id,
                "2026-12-01T00:00:00Z",
                image_key,
                json.dumps(payload),
            ),
        )
        execute(
            "INSERT INTO pdf_tokens (token, report_number, expires_at) VALUES (?, ?, ?)",
            (f"legacy-pdf-tok-{uuid.uuid4().hex[:8]}", rep_no, "2099-12-31T23:59:59Z"),
        )

        # Before logout: media link works and sets Cache-Control: no-store
        media_tok = create_media_token(
            rep_no,
            purpose="image",
            expires_minutes=10,
            session_jti=session_jti,
            owner_user_id=user_id,
        )
        assert verify_media_token(media_tok, rep_no, "image") is True

        res_ok = client.get(f"/api/v1/reports/{rep_no}/image?token={media_tok}")
        assert res_ok.status_code == 200, res_ok.text
        assert "no-store" in (res_ok.headers.get("cache-control") or "").lower()
        assert (res_ok.headers.get("x-content-type-options") or "").lower() == "nosniff"

        # Logout revokes session JTI + deletes pdf_tokens for this patient's reports
        logout_res = client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        assert logout_res.status_code == 200, logout_res.text

        # Previously signed image token MUST now fail verification & HTTP endpoint
        assert verify_media_token(media_tok, rep_no, "image") is False
        res_revoked = client.get(f"/api/v1/reports/{rep_no}/image?token={media_tok}")
        assert res_revoked.status_code in (401, 403), res_revoked.text

        # Legacy pdf_tokens row must also be purged on logout
        tok_rows = fetchall("SELECT token FROM pdf_tokens WHERE report_number = ?", (rep_no,))
        assert len(tok_rows) == 0
    finally:
        rate_limiter.reset()


def test_phone_mislinking_guards():
    """B.3: Exact country/10-digit matching and ambiguity guard."""
    _ensure_dbs()
    suf = uuid.uuid4().hex[:4]
    p1_digits = f"9876{int(suf, 16) % 1000000:06d}"

    u1_id = execute(
        "INSERT INTO users(email, name, password_hash, auth_provider, consent_accepted_at, created_at) VALUES(?, ?, ?, ?, ?, ?)",
        (f"ph1-{suf}@example.com", "Phone One", "x", "email", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
    )
    execute(
        "INSERT INTO profiles(user_id, name, phone, updated_at) VALUES(?, ?, ?, ?)",
        (u1_id, "Phone One", f"+91{p1_digits}", "2026-12-01T00:00:00Z"),
    )

    # Exact local 10 digits or matching +91 resolves uniquely
    matched = resolve_mobile_user_by_contact(phone=f"0{p1_digits}")
    assert matched == u1_id

    # Different country prefix (+1 vs +91) must NOT match
    assert resolve_mobile_user_by_contact(phone=f"+1{p1_digits}") is None

    # Short 7-digit suffix must NOT fuzzy-match a 10-digit account
    assert resolve_mobile_user_by_contact(phone=p1_digits[-7:]) is None

    # Ambiguous phone shared by two accounts must return None
    u2_id = execute(
        "INSERT INTO users(email, name, password_hash, auth_provider, consent_accepted_at, created_at) VALUES(?, ?, ?, ?, ?, ?)",
        (f"ph2-{suf}@example.com", "Phone Two", "x", "email", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
    )
    execute(
        "INSERT INTO profiles(user_id, name, phone, updated_at) VALUES(?, ?, ?, ?)",
        (u2_id, "Phone Two", f"+91{p1_digits}", "2026-12-01T00:00:00Z"),
    )
    assert resolve_mobile_user_by_contact(phone=f"+91{p1_digits}") is None


def test_full_phi_deletion_and_audit_scrub():
    """B.4: Deleting account purges reverify photos, tokens, reports, and scrubs audit PII."""
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    try:
        email = f"del-{uuid.uuid4().hex[:8]}@example.com"
        phone = f"+9199{uuid.uuid4().int % 100000000:08d}"
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "name": "Deletion Target Patient",
                "email": email,
                "password": "StrongPassword!2026",
                "consent_accepted": True,
            },
        )
        assert reg.status_code == 200, reg.text
        data = reg.json()
        token = data["accessToken"]
        user_id = int(data["user"]["id"])
        patient_id = f"PT-{user_id}"

        prof_res = client.put(
            "/api/v1/profile/me",
            headers={"Authorization": f"Bearer {token}"},
            json={"name": "Deletion Target Patient", "phone": phone},
        )
        assert prof_res.status_code == 200, prof_res.text

        rep_no = f"H6-DEL-{uuid.uuid4().hex[:6].upper()}"
        assess_id = f"ASM-DEL-{uuid.uuid4().hex[:6].upper()}"
        reverify_key = object_storage.put_bytes(
            f"uploads/{patient_id}/reverify_{uuid.uuid4().hex[:8]}.jpg",
            _make_skin_jpeg_bytes(),
            content_type="image/jpeg",
        )
        assert object_storage.get_bytes(reverify_key) is not None

        execute(
            """
            INSERT INTO mobile_reports (
                user_id, report_number, assessment_id, patient_identifier,
                generated_at, image_path, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                rep_no,
                assess_id,
                patient_id,
                "2026-12-01T00:00:00Z",
                reverify_key,
                json.dumps({"reportNumber": rep_no, "patientId": patient_id}),
            ),
        )
        record_audit_event(
            "patient",
            str(user_id),
            "Deletion Target Patient",
            "SCREENING_SUBMITTED",
            "patient",
            patient_id,
            {"email": email, "phone": phone, "patient_name": "Deletion Target Patient"},
            "203.0.113.55",
        )

        del_res = client.delete(
            "/api/v1/auth/account",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert del_res.status_code == 200, del_res.text
        assert object_storage.get_bytes(reverify_key) is None, "Reverification photo must be deleted from object storage"
        assert fetchone("SELECT id FROM users WHERE id = ?", (user_id,)) is None
        assert fetchone("SELECT report_number FROM mobile_reports WHERE report_number = ?", (rep_no,)) is None

        # Audit log retains event skeleton but removes name/email/phone/IP/details_json
        rows = fetchall(
            "SELECT actor_id, actor_name, ip_address, details_json FROM clinical_audit_log WHERE resource_id = ?",
            (patient_id,),
        )
        assert rows, "Compliance audit record row should still exist in anonymized form"
        for row in rows:
            assert row["actor_id"] == f"deleted-user-{user_id}"
            assert row["actor_name"] == ""
            assert row["ip_address"] == ""
            assert email not in (row["details_json"] or "")
            assert phone not in (row["details_json"] or "")
            assert "Deletion Target Patient" not in (row["details_json"] or "")

        # Token is rejected after deletion
        me_res = client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {token}"})
        assert me_res.status_code in (401, 403, 404)
    finally:
        rate_limiter.reset()


def test_upload_safety_magic_bytes_exif_and_bomb_guard():
    """B.5: Reject spoofed SVG/PDF, guard against >40MP decompression bombs, and strip EXIF."""
    _ensure_dbs()
    # 1. Spoofed SVG & PDF rejected at upload_safety
    svg_payload = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'
    try:
        validate_and_sanitize_image_bytes(svg_payload)
        raise AssertionError("Expected InvalidImageUploadError for SVG payload")
    except InvalidImageUploadError:
        pass

    pdf_payload = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"
    try:
        validate_and_sanitize_image_bytes(pdf_payload)
        raise AssertionError("Expected InvalidImageUploadError for PDF payload")
    except InvalidImageUploadError:
        pass

    # 2. Pixel-bomb guard rejects oversized pixel dimensions (always restore PIL global limit)
    jpeg_clean = _make_skin_jpeg_bytes(with_exif=False)
    prev_max_pixels = Image.MAX_IMAGE_PIXELS
    try:
        with patch("app.core.upload_safety.MAX_SAFE_IMAGE_PIXELS", 1000):
            try:
                validate_and_sanitize_image_bytes(jpeg_clean)
                raise AssertionError("Expected InvalidImageUploadError for oversized image pixel dimensions")
            except InvalidImageUploadError:
                pass
    finally:
        Image.MAX_IMAGE_PIXELS = prev_max_pixels

    # 3. EXIF tags stripped on valid JPEG sanitization
    jpeg_with_exif = _make_skin_jpeg_bytes(with_exif=True)
    with Image.open(io.BytesIO(jpeg_with_exif)) as before:
        assert 0x010F in before.getexif()

    _clean_pil, clean_bytes = validate_and_sanitize_image_bytes(jpeg_with_exif)
    with Image.open(io.BytesIO(clean_bytes)) as after:
        assert len(after.getexif()) == 0, "Sanitized upload must strip all EXIF/GPS metadata"

    # 4. Screening endpoint rejects spoofed SVG with HTTP 400 (never 500)
    rate_limiter.reset()
    client = TestClient(app)
    try:
        res = client.post(
            "/api/v1/screenings",
            files={"image": ("wound.jpg", svg_payload, "image/jpeg")},
            data={
                "patient_identifier": "PAT-SVG-TEST",
                "clinical_data": json.dumps({"consentAccepted": True}),
            },
        )
        assert res.status_code == 400, f"Expected 400 for spoofed SVG upload, got {res.status_code}: {res.text}"
    finally:
        rate_limiter.reset()


def test_legal_info_and_mandatory_consent():
    """B.7: Public legal endpoints exist & registration/Google require consent_accepted."""
    _ensure_dbs()
    rate_limiter.reset()
    client = TestClient(app)
    prev_google_ids = os.environ.get("HEAL6_GOOGLE_CLIENT_IDS")
    try:
        legal = client.get("/api/v1/auth/legal-info")
        assert legal.status_code == 200, legal.text
        body = legal.json()
        assert body["privacyUrl"].endswith("/privacy")
        assert body["termsUrl"].endswith("/terms")
        assert body["disclaimerUrl"].endswith("/disclaimer")
        assert body["accountDeletionUrl"].endswith("/account-deletion")

        reg_no_consent = client.post(
            "/api/v1/auth/register",
            json={
                "name": "No Consent",
                "email": f"nc-{uuid.uuid4().hex[:8]}@example.com",
                "password": "StrongPassword!2026",
                "consent_accepted": False,
            },
        )
        assert reg_no_consent.status_code == 400, reg_no_consent.text

        os.environ["HEAL6_GOOGLE_CLIENT_IDS"] = "test-google-client-id"

        async def _fake_tokeninfo_get(*args, **kwargs):
            return SimpleNamespace(
                status_code=200,
                json=lambda: {
                    "iss": "https://accounts.google.com",
                    "aud": "test-google-client-id",
                    "email_verified": "true",
                    "email": f"google-nc-{uuid.uuid4().hex[:8]}@example.com",
                    "sub": f"gsub-{uuid.uuid4().hex[:8]}",
                    "name": "Google No Consent",
                },
            )

        with patch("httpx.AsyncClient.get", side_effect=_fake_tokeninfo_get):
            g_no_consent = client.post(
                "/api/v1/auth/google",
                json={"id_token": "dummy-google-token", "consent_accepted": False},
            )
            assert g_no_consent.status_code == 400, g_no_consent.text
    finally:
        if prev_google_ids is None:
            os.environ.pop("HEAL6_GOOGLE_CLIENT_IDS", None)
        else:
            os.environ["HEAL6_GOOGLE_CLIENT_IDS"] = prev_google_ids
        rate_limiter.reset()
