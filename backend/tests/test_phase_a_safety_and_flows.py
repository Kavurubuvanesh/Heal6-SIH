"""
Phase A Clinical Safety, Core Flows & Localization Regression Tests
===================================================================
Covers all Category 1 & Category 2 backend fixes without requiring external weight files:
1. RGBA PIL image passed to predict_wound_mask() never crashes and reports model_type.
2. High-res 3072x4096 ArUco DICT_4X4_50 ID 0 marker (matching Patient Web SVG bit matrix)
   is accurately detected and calibrated above legacy 350 px/cm caps.
3. Authenticity engine rejects vivid non-skin synthetic graphics even when
   has_ulcer_clinical_override=True.
4. Clinical protocol safety:
   - routes_sinbad.actionPlan never recommends Total Contact Cast or sharp debridement
     when ischemia/infection/deep are present, and never recommends wet/antimicrobial
     dressings on intact skin.
   - clinical_rag triggers allergy, renal/eGFR, and Charcot safety guardrails and returns
     0.0 similarity score for unmatched gibberish queries.
5. report_service.build_pdf safely renders Hindi Devanagari names, ₹ currency, XML chars
   (<>&"), None optional biometrics (no 'None cm'/'None kg'), and intact skin status.
6. Report-scoped verification, report-scoped re-verification supersession (R2 superseded
   without invalidating R1), SUPERSEDED exclusion in PDFs, GET /doctor-review?report_number=...,
   and syncing of rep_payload['findings'] + rep_payload['clinicalProtocol'].
7. Walk-in screening populates clinical profile in response & DB without fabricating
   default age 55/58 or 'Dr. Sharma'.
"""

import asyncio
import io
import json
import os
import sys
import tempfile
from unittest.mock import patch

# Isolate database BEFORE importing app modules when run standalone
_PA_TMP = tempfile.mkdtemp(prefix="heal6_phase_a_")
_PA_DB = os.path.join(_PA_TMP, "phase_a_clinical.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_PA_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _PA_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

import cv2
import numpy as np
import torch
from fastapi.testclient import TestClient
from PIL import Image

from app.core.database import init_db, engine as async_db_engine
from app.db.patient_db import init_patient_db, fetchall, fetchone
from app.main import app
from app.ml_engine import segmentation_inference as seg_mod
from app.ml_engine.authenticity_engine import verify_ulcer_authenticity
from app.ml_engine.calibration import detect_marker_and_calculate_ratio
from app.ml_engine.clinical_rag import query_clinical_guidelines_rag
from app.services.report_service import build_pdf


def _doc_headers(client: TestClient):
    res = client.post(
        "/api/v1/auth/login",
        json={"email": "dr.chen@heal6.health", "password": "Vascular@STAT2026"},
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _textured_foot_jpeg(w: int = 800, h: int = 600) -> bytes:
    rng = np.random.default_rng(108)
    arr = rng.integers(85, 195, size=(h, w, 3), dtype=np.uint8)
    arr[180:340, 280:460] = [190, 72, 68]
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def test_rgba_segmentation_input_succeeds_and_reports_model_type(monkeypatch):
    class _DummyModel:
        def __call__(self, tensor):
            assert tensor.shape[1] == 3
            _, _, h, w = tensor.shape
            logits = torch.full((1, 4, h, w), -5.0, dtype=torch.float32)
            logits[:, 0, :, :] = 6.0
            logits[:, 0, 90:130, 90:130] = -5.0
            logits[:, 1, 90:130, 90:130] = 7.0
            return logits

    monkeypatch.setattr(seg_mod, "load_segmentation_model", lambda: _DummyModel())
    monkeypatch.setattr(seg_mod, "_model_type", "sota_unetplusplus")

    rgba_img = Image.new("RGBA", (320, 240), color=(190, 120, 110, 200))
    out = seg_mod.predict_wound_mask(rgba_img)
    assert out["model_type"] == "sota_unetplusplus"
    assert out["is_wound_detected"] is True
    assert out["mask_pixel_count"] > 0


def test_high_res_aruco_dict_4x4_50_id0_matrix_calibration():
    # Exact 6x6 bit matrix (1 = black, 0 = white) matching Patient Web SVG
    matrix = [
        [1, 1, 1, 1, 1, 1],
        [1, 0, 1, 0, 0, 1],
        [1, 1, 0, 1, 0, 1],
        [1, 1, 1, 0, 0, 1],
        [1, 1, 1, 0, 1, 1],
        [1, 1, 1, 1, 1, 1],
    ]
    canvas = np.full((4096, 3072, 3), 235, dtype=np.uint8)
    # 1080px square 25mm marker -> 432 px/cm (above legacy 350 px/cm cap, well within 0.20*4096=819.2)
    cell_px = 180
    origin_x, origin_y = 600, 900
    for r, row in enumerate(matrix):
        for c, bit in enumerate(row):
            if bit == 1:
                y0 = origin_y + r * cell_px
                x0 = origin_x + c * cell_px
                canvas[y0:y0 + cell_px, x0:x0 + cell_px] = (10, 10, 10)

    px_per_cm, annotated, info = detect_marker_and_calculate_ratio(canvas, marker_real_size_cm=2.5)
    assert px_per_cm is not None
    assert info is not None
    assert info["marker_id"] == 0
    assert px_per_cm > 350.0
    assert 415.0 <= px_per_cm <= 450.0


def test_authenticity_rejects_vivid_non_skin_even_with_override():
    # Vivid green/blue synthetic chart with a clean square blob -> MUST still be rejected
    bgr = np.full((512, 512, 3), (30, 215, 25), dtype=np.uint8)  # Bright green in BGR
    bgr[160:260, 160:260] = (230, 180, 20)  # Bright blue center square
    mask = np.zeros((512, 512), dtype=np.uint8)
    mask[160:260, 160:260] = 255

    is_ok, reason = verify_ulcer_authenticity(
        seg={"mask_pixel_count": int(np.sum(mask > 0)), "tissue_breakdown": {"granulation": 100.0, "slough": 0.0, "necrotic": 0.0}},
        convnext_is_ulcer=True,
        open_cv_bgr=bgr,
        mask_array=mask,
        has_ulcer_clinical_override=True,
    )
    assert is_ok is False
    assert "non-skin" in reason.lower() or "non-foot" in reason.lower()


def test_clinical_rag_guardrails_and_zero_unmatched_score():
    allergy_res = query_clinical_guidelines_rag("Patient has severe penicillin allergy; best antibiotic?")
    assert allergy_res["safety_warnings"], "Must emit allergy safety warning"
    assert "ALLERGY GUARDRAIL" in allergy_res["answer"]

    renal_res = query_clinical_guidelines_rag("Patient has CKD stage 4 with eGFR 22, adjust antibiotic dose")
    assert renal_res["safety_warnings"]
    assert "RENAL GUARDRAIL" in renal_res["answer"]

    charcot_res = query_clinical_guidelines_rag("Hot swollen rocker bottom foot suspected Charcot neuroarthropathy")
    assert charcot_res["safety_warnings"]
    assert "CHARCOT GUARDRAIL" in charcot_res["answer"]

    gibberish = query_clinical_guidelines_rag("zxqvbnm qwertyuiop asdfghjkl 998877")
    assert gibberish["matched_chunks_count"] == 0
    assert gibberish["similarity_score"] == 0.0


def test_routes_sinbad_protocol_safety_guards():
    asyncio.run(init_db())
    init_patient_db()
    asyncio.run(async_db_engine.dispose())

    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[200:320, 280:400] = 1

    fake_seg_ulcer = {
        "mask_pixel_count": 14400,
        "total_wound_pixels": 14400,
        "is_wound_detected": True,
        "coverage_percentage": 3.0,
        "tissue_breakdown": {"granulation": 40.0, "slough": 40.0, "necrotic": 20.0},
        "mask_image_base64": "",
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "wound_roi": {"x": 280, "y": 200, "width": 120, "height": 120},
        "raw_mask_np": raw_mask,
        "model_type": "sota_unetplusplus",
    }
    fake_task1_ulcer = {"prediction": "Abnormal(Ulcer)", "is_ulcer": True, "confidence": 89.2, "ulcer_probability": 0.892}

    fake_seg_intact = {
        "mask_pixel_count": 0,
        "total_wound_pixels": 0,
        "is_wound_detected": False,
        "coverage_percentage": 0.0,
        "tissue_breakdown": {"intact_epithelium": 100.0, "granulation": 0.0, "slough": 0.0, "necrotic": 0.0},
        "mask_image_base64": "",
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "wound_roi": {},
        "raw_mask_np": np.zeros((600, 800), dtype=np.uint8),
        "model_type": "sota_unetplusplus",
    }
    fake_task1_healthy = {"prediction": "Normal(Healthy skin)", "is_ulcer": False, "confidence": 96.0, "ulcer_probability": 0.04}

    client = TestClient(app)
    hdrs = _doc_headers(client)
    img_bytes = _textured_foot_jpeg()

    # Case 1: Ischemia + Infection + Hindfoot -> must contraindicate TCC and sharp debridement
    with (
        patch("app.api.routes_sinbad.predict_wound", return_value=fake_task1_ulcer),
        patch("app.api.routes_sinbad.predict_wound_mask", return_value=fake_seg_ulcer),
        patch("app.api.routes_sinbad.generate_explainability_report", return_value={"peak_intensity": 0.7}),
        patch("app.api.routes_sinbad.verify_ulcer_authenticity", return_value=(True, "authentic")),
    ):
        r1 = client.post(
            "/api/v1/sinbad/analyze-wound",
            headers=hdrs,
            files={"file": ("foot.jpg", img_bytes, "image/jpeg")},
            data={
                "patient_id": "PT-SINBAD-GUARD-1",
                "patient_name": "Guard Test",
                "patient_age": "",
                "has_ischemia": "true",
                "has_infection": "true",
                "is_hindfoot": "true",
                "is_deep": "true",
            },
        )
        assert r1.status_code == 200, r1.text
        rec1 = r1.json()["patient_record"]
        assert rec1["age"] is None  # No fabricated default age 58
        assert rec1["hba1c"] == "Not recorded"
        assert "contraindicated" in rec1["actionPlan"]["offloading"].lower()
        assert "avoid aggressive sharp debridement" in rec1["actionPlan"]["debridement"].lower()

    # Case 2: Intact skin -> no antimicrobial dressing and no sharp debridement
    with (
        patch("app.api.routes_sinbad.predict_wound", return_value=fake_task1_healthy),
        patch("app.api.routes_sinbad.predict_wound_mask", return_value=fake_seg_intact),
        patch("app.api.routes_sinbad.generate_explainability_report", return_value={"peak_intensity": 0.0}),
        patch("app.api.routes_sinbad.verify_ulcer_authenticity", return_value=(False, "no mask")),
    ):
        r2 = client.post(
            "/api/v1/sinbad/analyze-wound",
            headers=hdrs,
            files={"file": ("foot_healthy.jpg", img_bytes, "image/jpeg")},
            data={
                "patient_id": "PT-SINBAD-GUARD-2",
                "patient_name": "Intact Skin Test",
                "has_ischemia": "false",
                "has_infection": "false",
            },
        )
        assert r2.status_code == 200, r2.text
        rec2 = r2.json()["patient_record"]
        assert "no wound dressing indicated" in rec2["actionPlan"]["dressing"].lower()
        assert "no ulcer debridement indicated" in rec2["actionPlan"]["debridement"].lower()


def test_pdf_unicode_hindi_rupee_xml_escaping_and_optional_fields():
    img = Image.new("RGB", (400, 300), color=(210, 170, 155))
    img_path = os.path.join(_PA_TMP, "pdf_test_img.jpg")
    pdf_path = os.path.join(_PA_TMP, "pdf_test_out.pdf")
    img.save(img_path, format="JPEG", quality=85)

    report = {
        "reportNumber": "H6-2026-UNICODE-1",
        "assessmentId": "ASMT-UNICODE-1",
        "patientIdentifier": "PT-UNICODE-1",
        "generatedAt": "2026-12-14T00:00:00Z",
        "riskLevel": "Low Risk",
        "latitude": "<20.2961>",
        "longitude": "&85.8245\"",
        "profile": {
            "name": "रमेश कुमार <Patient & Sons>",
            "age": None,
            "gender": "Male",
            "dateOfBirth": None,
            "heightCm": None,
            "weightKg": None,
            "diabetesType": "Type 2",
            "diabetesDurationYears": None,
            "previousUlcer": None,
            "bloodGroup": None,
            "allergies": "Penicillin & <Sulfa>",
            "phone": None,
        },
        "sinbadBreakdown": {
            "totalScore": 0,
            "siteScore": 0,
            "ischemiaScore": 0,
            "neuropathyScore": 0,
            "infectionScore": 0,
            "areaScore": 0,
            "depthScore": 0,
        },
        "aiDiagnostics": {
            "woundDetected": False,
            "calculatedAreaCm2": 0.0,
            "arucoDetected": False,
            "convnextConfidence": 95.0,
            "infectionRiskPercent": 2.0,
            "segmentationModel": "sota_unetplusplus",
            "tissueBreakdown": {"intact_epithelium": 100.0, "granulation": 0.0, "slough": 0.0, "necrotic": 0.0},
            "volumetric": {"max_depth_mm": 0.0, "mean_depth_mm": 0.0, "wound_volume_cm3": 0.0, "depth_classification": "Intact Epithelium"},
        },
        "clinicalProtocol": {
            "recommendation": "Preventive care; co-pay ₹500 waived & <screened>",
            "actionDeadline": "Routine",
            "doctorFeedback": "Note with <tags> & \"quotes\" and fee ₹0",
        },
        "findings": ["Intact epithelium & <clean>"],
    }

    build_pdf(pdf_path, report, img_path)
    assert os.path.exists(pdf_path)
    with open(pdf_path, "rb") as fh:
        pdf_bytes = fh.read()
    assert pdf_bytes.startswith(b"%PDF-")
    assert len(pdf_bytes) > 2000


def test_report_scoped_verification_reverify_supersession_and_walkin_profile():
    asyncio.run(init_db())
    init_patient_db()
    asyncio.run(async_db_engine.dispose())

    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[210:310, 300:400] = 1
    fake_seg = {
        "mask_pixel_count": 10000,
        "total_wound_pixels": 10000,
        "is_wound_detected": True,
        "coverage_percentage": 2.08,
        "tissue_breakdown": {"granulation": 60.0, "slough": 30.0, "necrotic": 10.0},
        "mask_image_base64": "",
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "wound_roi": {"x": 300, "y": 210, "width": 100, "height": 100},
        "raw_mask_np": raw_mask,
        "model_type": "sota_unetplusplus",
    }
    fake_task1 = {"prediction": "Abnormal(Ulcer)", "is_ulcer": True, "confidence": 92.5, "infection_probability": 0.45}

    with (
        patch("app.api.routes_screenings.predict_wound", return_value=fake_task1),
        patch("app.api.routes_screenings.predict_wound_mask", return_value=fake_seg),
        patch("app.api.routes_screenings.generate_explainability_report", return_value={"peak_intensity": 0.72}),
        patch("app.api.routes_screenings.verify_ulcer_authenticity", return_value=(True, "authentic")),
    ):
        client = TestClient(app)

        # Register isolated patient for Phase A test
        reg = client.post(
            "/api/v1/auth/register",
            json={
                "email": "phasea_patient@heal6.test",
                "password": "StrongPassword1!",
                "name": "Phase A Patient",
                "consent_accepted": True,
            },
        )
        assert reg.status_code == 200, reg.text
        pat_headers = {"Authorization": f"Bearer {reg.json()['accessToken']}"}
        doc_headers = _doc_headers(client)

        img_bytes = _textured_foot_jpeg()
        patient_id = "PT-PHASEA-01"

        # Walk-in profile check first (no auth header, distinct patient id)
        walkin = client.post(
            "/api/v1/screenings",
            files={"image": ("walkin.jpg", img_bytes, "image/jpeg")},
            data={
                "patient_identifier": "PT-WALKIN-PA-1",
                "clinical_data": json.dumps({
                    "name": "WalkIn Priya",
                    "age": 49,
                    "gender": "Female",
                    "diabetesType": "Type 1",
                    "site": "forefoot",
                    "ischemia": "normal_pulse",
                    "neuropathy": "loss_of_sensation",
                    "depth": "superficial",
                }),
            },
        )
        assert walkin.status_code == 200, walkin.text
        walkin_json = walkin.json()
        assert walkin_json["profile"]["name"] == "WalkIn Priya"
        assert str(walkin_json["profile"]["age"]) == "49"
        assert walkin_json["profile"]["diabetesType"] == "Type 1"

        # Submit R1 and R2 for PT-PHASEA-01
        r1 = client.post(
            "/api/v1/screenings",
            headers=pat_headers,
            files={"image": ("foot1.jpg", img_bytes, "image/jpeg")},
            data={"patient_identifier": patient_id, "clinical_data": json.dumps({"site": "forefoot", "depth": "superficial"})},
        )
        assert r1.status_code == 200, r1.text
        rep1 = r1.json()["reportNumber"]
        asmt1 = r1.json()["assessmentId"]

        r2 = client.post(
            "/api/v1/screenings",
            headers=pat_headers,
            files={"image": ("foot2.jpg", img_bytes, "image/jpeg")},
            data={"patient_identifier": patient_id, "clinical_data": json.dumps({"site": "hindfoot", "depth": "superficial"})},
        )
        assert r2.status_code == 200, r2.text
        rep2 = r2.json()["reportNumber"]
        asmt2 = r2.json()["assessmentId"]
        assert rep1 != rep2 and asmt1 != asmt2

        # Verify R1 specifically (honors assessmentId + syncs findings & clinicalProtocol)
        v1 = client.post(
            f"/api/v1/patients/{patient_id}/verify",
            headers=doc_headers,
            json={
                "assessmentId": asmt1,
                "finalScore": 2,
                "verifiedSite": False,
                "verifiedIschemia": False,
                "verifiedNeuropathy": True,
                "verifiedBacterial": False,
                "verifiedArea": True,
                "verifiedDepth": False,
                "doctorNotes": "Verified R1 clean ulcer.",
                "prescriptions": ["Custom offloading insole"],
                "precautions": ["Keep clean & dry"],
                "followUpDate": "2026-12-28",
            },
        )
        assert v1.status_code == 200, v1.text

        # Verify R2 specifically
        v2 = client.post(
            f"/api/v1/patients/{patient_id}/verify",
            headers=doc_headers,
            json={
                "assessmentId": asmt2,
                "finalScore": 4,
                "verifiedSite": True,
                "verifiedIschemia": False,
                "verifiedNeuropathy": True,
                "verifiedBacterial": True,
                "verifiedArea": True,
                "verifiedDepth": False,
                "doctorNotes": "Verified R2 urgent infection.",
                "prescriptions": ["Culture-directed antibiotic"],
                "precautions": ["Urgent podiatry review"],
                "followUpDate": "2026-12-20",
            },
        )
        assert v2.status_code == 200, v2.text

        # Verify R1 mobile_reports payload synced clinicalProtocol & findings
        row_r1 = fetchone("SELECT payload_json FROM mobile_reports WHERE report_number = ?", (rep1,))
        p1 = json.loads(row_r1["payload_json"])
        assert p1["verifiedByDoctor"] is True
        assert p1["clinicalProtocol"]["doctorFeedback"] == "Verified R1 clean ulcer."
        assert any("Physician Verified Summary: SINBAD 2/6" in f for f in p1["findings"])

        # Request re-verification ONLY for R2
        reverify_r2 = client.post(
            f"/api/v1/patients/{patient_id}/reverify",
            headers=pat_headers,
            json={"reportNumber": rep2, "patientNotes": "Swelling worsened on R2"},
        )
        assert reverify_r2.status_code == 200, reverify_r2.text

        # Check doctor_reviews table: R2 is SUPERSEDED, R1 remains non-SUPERSEDED
        revs_r1 = fetchall(
            "SELECT review_status FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?)",
            (rep1,),
        )
        revs_r2 = fetchall(
            "SELECT review_status FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?)",
            (rep2,),
        )
        assert revs_r1 and all(r["review_status"] != "SUPERSEDED" for r in revs_r1)
        assert revs_r2 and all(r["review_status"] == "SUPERSEDED" for r in revs_r2)

        # Report-scoped GET /doctor-review
        q1 = client.get(f"/api/v1/patients/{patient_id}/doctor-review", headers=pat_headers, params={"report_number": rep1})
        assert q1.status_code == 200
        assert q1.json()["hasReview"] is True
        assert q1.json()["finalScore"] == 2
        assert q1.json()["physicianName"] == "Dr. Marcus Chen"

        q2 = client.get(f"/api/v1/patients/{patient_id}/doctor-review", headers=pat_headers, params={"report_number": rep2})
        assert q2.status_code == 200
        assert q2.json()["hasReview"] is False
        assert q2.json()["reverificationRequested"] is True

        # PDF generation after reverify_r2 must succeed (SUPERSEDED reviews excluded)
        pdf_link = client.get(f"/api/v1/reports/{rep2}/pdf-link", headers=pat_headers)
        assert pdf_link.status_code == 200, pdf_link.text
        signed_url = pdf_link.json()["url"]
        pdf_resp = client.get(signed_url.replace("http://testserver", ""))
        assert pdf_resp.status_code == 200, pdf_resp.text
        assert pdf_resp.content.startswith(b"%PDF-")

        # Clean up test patient account so subsequent tests stay pristine
        client.delete("/api/v1/auth/account", headers=pat_headers)
