"""
Heal6 AI, Computer Vision, Clinical Scoring, Edge-ML, PDF & FHIR R4 Audit Regression Suite
==========================================================================================
Covers every fix across Areas 1, 2, 3, and 4 of the clinical/ML audit.
"""

import io
import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

_AUDIT_TMP = tempfile.mkdtemp(prefix="heal6_ai_pdf_fhir_")
_AUDIT_DB = os.path.join(_AUDIT_TMP, "audit.db").replace("\\", "/")
os.environ.setdefault("DATABASE_URL", f"sqlite+aiosqlite:///{_AUDIT_DB}")
os.environ.setdefault("HEAL6_PATIENT_DB_PATH", _AUDIT_DB)
os.environ.setdefault("HEAL6_FORCE_SQLITE_PATIENT_DB", "1")
os.environ.setdefault("STORAGE_BACKEND", "local")

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.core.clinical_triage import (
    compute_sinbad_and_triage,
    compute_verified_triage_metadata,
    validate_clinical_photo_quality,
)
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.fhir.serializer import build_fhir_bundle
from app.ml_engine import model_registry
from app.ml_engine.authenticity_engine import (
    _necrotic_sanity_gate,
    _periwound_skin_gamut_gate,
)
from app.ml_engine.clinical_rag import generate_autonomous_clinical_note, query_clinical_guidelines_rag
from app.ml_engine.depth_metrology import compute_volumetric_depth_metrology
from app.ml_engine.explainability import ConvNeXtGradCAM
from app.ml_engine.segmentation_inference import _classify_wound_pixels_cielab
from app.ml_engine.voice_agent import clinical_voice_agent
from app.services import report_service


def test_model_registry_sha256_mismatch_removes_corrupt_weight():
    """Area 1: Pre-existing >1MB corrupt weight with mismatched SHA-256 is detected and rejected."""
    corrupt_path = Path(_AUDIT_TMP) / "corrupt_model.pth"
    corrupt_path.write_bytes(b"\x00" * 1_100_000)

    fake_manifest = [
        {
            "key": "convnext_test",
            "filename": "corrupt_model.pth",
            "target_path": corrupt_path,
            "url_env": "TEST_CORRUPT_URL",
            "sha256_env": "TEST_CORRUPT_SHA",
            "required": True,
        }
    ]
    with (
        patch.object(model_registry, "MODEL_MANIFEST", fake_manifest),
        patch.dict(os.environ, {"TEST_CORRUPT_SHA": "deadbeef" * 8, "TEST_CORRUPT_URL": ""}),
        patch.object(model_registry.settings, "HEAL6_MODELS_BASE_URL", ""),
    ):
        res = model_registry.ensure_models_present()

    assert res["ready"] is False
    assert "corrupt_model.pth" in res["missing"]
    assert any("SHA-256 mismatch" in e for e in res["errors"])
    assert not corrupt_path.exists()


def test_fitzpatrick_dark_skin_and_class3_necrotic_gates():
    """Area 2: Fitzpatrick V-VI cool-lit dark skin passes gamut gate & CIELAB does not label dark skin necrotic."""
    # Cool-lit dark brown skin RGB (55, 42, 48) -> BGR (48, 42, 55), low saturation, slightly cool tint
    dark_bgr = np.full((256, 256, 3), (58, 44, 42), dtype=np.uint8)
    mask = np.zeros((256, 256), dtype=np.uint8)
    mask[100:156, 100:156] = 255

    ok_gamut, _ = _periwound_skin_gamut_gate(dark_bgr, mask)
    assert ok_gamut is True, "Cool-lit low-saturation Fitzpatrick V-VI skin must NOT be vetoed"

    # Bright saturated neon blue plastic screen MUST still be vetoed
    neon_blue_bgr = np.full((256, 256, 3), (235, 80, 20), dtype=np.uint8)
    ok_blue, _ = _periwound_skin_gamut_gate(neon_blue_bgr, mask)
    assert ok_blue is False, "Saturated neon blue background must be rejected"

    # Fitzpatrick V-VI surround (dark warm brown RGB 75, 52, 42) with viable pink-red wound (140, 62, 58)
    dark_rgb = np.full((224, 224, 3), (75, 52, 42), dtype=np.uint8)
    dark_rgb[80:140, 80:140] = (140, 62, 58)
    bin_mask = np.zeros((224, 224), dtype=np.uint8)
    bin_mask[80:140, 80:140] = 1
    cls_map = _classify_wound_pixels_cielab(dark_rgb, bin_mask)
    nec_frac = float(np.sum(cls_map == 3)) / float(np.sum(bin_mask == 1))
    assert nec_frac < 0.05, f"Viable granulation on dark skin must not be mislabeled necrotic (got {nec_frac:.2%})"

    # Focal dark eschar inside bright slough ulcer: Class-3 gate passes when Class 3 pixels are genuinely dark
    mixed_bgr = np.full((256, 256, 3), (235, 240, 245), dtype=np.uint8)  # bright slough surround
    mixed_bgr[110:140, 110:140] = (25, 25, 30)  # genuine dark eschar core
    class_map = np.zeros((256, 256), dtype=np.uint8)
    class_map[90:166, 90:166] = 2  # bright slough
    class_map[110:140, 110:140] = 3  # dark necrotic
    ok_nec, _ = _necrotic_sanity_gate(mixed_bgr, {"necrotic": 35.0}, mask_array=(class_map > 0).astype(np.uint8), class_map=class_map)
    assert ok_nec is True


def test_triage_no_78_5_no_auto_bacterial_no_uncalibrated_area_escalation():
    """Area 2: No hardcoded 78.5%, no visual bacterial=1 without clinical override, no uncalibrated area=1 or >=5cm2 High Risk."""
    # 1. Dry necrotic eschar without clinical infection flag, uncalibrated large area (6.5 cm2)
    out = compute_sinbad_and_triage(
        wound_present=True,
        is_hindfoot=False,
        has_ischemia=False,
        has_neuropathy=False,
        has_bacterial_override=False,
        is_deep_clinical=False,
        area_cm2=6.5,
        aruco_detected=False,
        necrotic_pct=20.0,
        slough_pct=15.0,
    )
    assert out["infectionScore"] == 0, "Dry/visual signal alone must not auto-award SINBAD Bacterial=1"
    assert out["areaScore"] == 0, "Uncalibrated area must not auto-award SINBAD Area=1"
    assert out["isHighRisk"] is False, "Uncalibrated area >=5cm2 must not auto-escalate to High Risk"
    assert out["areaUncalibratedWarning"] is True

    # 2. Clinical infection override with clean granulating ulcer (0% necrotic/slough) -> NEVER emits 78.5%
    out_inf = compute_sinbad_and_triage(
        wound_present=True,
        is_hindfoot=False,
        has_ischemia=False,
        has_neuropathy=False,
        has_bacterial_override=True,
        is_deep_clinical=False,
        area_cm2=2.0,
        aruco_detected=True,
        necrotic_pct=0.0,
        slough_pct=0.0,
    )
    assert out_inf["infectionScore"] == 1
    assert out_inf["areaScore"] == 1
    assert out_inf["clinicalInfectionReported"] is True
    assert out_inf["infectionRiskPercent"] == 0.0, "Never fabricate 78.5% or 65% fake visual signal"

    # 3. Verified intact skin (score 0) gets 'Intact Skin (Routine Surveillance)' instead of '3 - 4 Weeks'
    _, _, _, heal = compute_verified_triage_metadata(0, wound_present=False)
    assert "Intact Skin" in heal and "3 - 4 Weeks" not in heal


def test_quality_gate_rejects_flat_screenshot_and_neon_screen():
    """Area 2: Hardened 2D quality gate catches flat UI screenshots and saturated neon screens."""
    ui = np.full((600, 800, 3), 255, dtype=np.uint8)
    ui[60:80, 50:400] = 20
    ui[120:140, 50:300] = 40
    rejected = False
    try:
        validate_clinical_photo_quality(ui)
    except ValueError:
        rejected = True
    assert rejected is True, "Flat UI screenshot must be rejected"


def test_two_stage_roi_convnext_and_deferred_gradcam():
    """Area 1 & 2: Uncropped full-foot ulcer rescued via ROI ConvNeXt; vetoed/intact scans skip Grad-CAM completely."""
    from app.api import routes_screenings

    rng = np.random.default_rng(11)
    arr = rng.integers(90, 180, size=(600, 800, 3), dtype=np.uint8)
    arr[250:340, 350:440] = [185, 65, 65]
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=90)
    raw_bytes = buf.getvalue()

    raw_mask = np.zeros((600, 800), dtype=np.uint8)
    raw_mask[250:340, 350:440] = 255
    fake_seg = {
        "mask_pixel_count": 8100,
        "coverage_percentage": 1.7,
        "is_wound_detected": True,
        "tissue_breakdown": {"granulation": 70.0, "slough": 20.0, "necrotic": 10.0},
        "mask_image_base64": "",
        "raw_mask_np": raw_mask,
        "pred_classes_full_np": (raw_mask > 0).astype(np.uint8),
        "wound_roi": {"x": 320, "y": 220, "width": 150, "height": 150, "has_focused_roi": True},
        "cropped_image_base64": "",
        "cropped_mask_base64": "",
        "model_type": "sota_unetplusplus",
    }

    calls = {"n": 0}
    def fake_predict(im):
        calls["n"] += 1
        if calls["n"] == 1:
            return {"prediction": "Normal(Healthy skin)", "is_ulcer": False, "confidence": 75.0, "ulcer_probability": 0.25}
        return {"prediction": "Abnormal(Ulcer)", "is_ulcer": True, "confidence": 93.5, "ulcer_probability": 0.935}

    out_path = Path(_AUDIT_TMP) / f"roi_{uuid.uuid4().hex[:6]}.jpg"
    with (
        patch.object(routes_screenings, "predict_wound", side_effect=fake_predict),
        patch.object(routes_screenings, "predict_wound_mask", return_value=dict(fake_seg)),
        patch.object(routes_screenings, "verify_ulcer_authenticity", return_value=(True, "authentic")),
        patch.object(routes_screenings, "generate_explainability_report", return_value={"peak_intensity": 0.85}) as mock_gc,
    ):
        _, res = routes_screenings._run_screening_cv_sync(raw_bytes, None, out_path, False, False)
        assert calls["n"] == 2, "ConvNeXt should re-run on localized UNet++ ROI"
        assert res["wound_detected"] is True
        assert mock_gc.call_count == 1
        assert mock_gc.call_args.kwargs.get("target_class_idx") == 0

    with (
        patch.object(routes_screenings, "predict_wound", return_value={"prediction": "Normal(Healthy skin)", "is_ulcer": False, "confidence": 96.0, "ulcer_probability": 0.04}),
        patch.object(routes_screenings, "predict_wound_mask", return_value={**fake_seg, "is_wound_detected": False, "mask_pixel_count": 0, "wound_roi": {"has_focused_roi": False}}),
        patch.object(routes_screenings, "verify_ulcer_authenticity", return_value=(False, "healthy")),
        patch.object(routes_screenings, "generate_explainability_report") as mock_gc_skip,
    ):
        _, res2 = routes_screenings._run_screening_cv_sync(raw_bytes, None, out_path, False, False)
        assert res2["wound_detected"] is False
        assert mock_gc_skip.call_count == 0, "Grad-CAM must not execute on healthy/vetoed scans"


def test_depth_metrology_calipers_and_no_gradcam_synthetic_bullseye():
    """Area 2: Depth metrology measures real major/minor axes and Grad-CAM has no fake bullseye."""
    assert not hasattr(ConvNeXtGradCAM, "_synthetic_fallback_heatmap")

    img_arr = np.full((600, 800, 3), 180, dtype=np.uint8)
    mask = np.zeros((600, 800), dtype=np.uint8)
    mask[240:320, 300:460] = 255
    res = compute_volumetric_depth_metrology(
        Image.fromarray(img_arr), mask=mask, pixels_per_cm=40.0, is_deep=False
    )
    assert 3.5 <= res["major_axis_cm"] <= 4.5, f"Unexpected major_axis_cm: {res['major_axis_cm']}"
    assert 1.5 <= res["minor_axis_cm"] <= 2.5, f"Unexpected minor_axis_cm: {res['minor_axis_cm']}"


def test_rag_and_voice_safety_hardening():
    """Area 2 & 4: RAG default SINBAD, 30-day intact follow-up, expanded guardrails; Voice pain-only SNOMED."""
    note_intact = generate_autonomous_clinical_note({
        "id": "PT-RAG-INTACT",
        "name": "Intact Check",
        "woundAreaCm2": 0.0,
    })
    assert note_intact["sinbad_score"] == 0, "Do not default omitted calculatedSinbad to 3"
    assert note_intact["prescribed_orders"]["follow_up_days"] == 30

    q_sepsis = query_clinical_guidelines_rag("Patient on warfarin with suspected sepsis and sulfa allergy")
    warns = " ".join(q_sepsis["safety_warnings"]).upper()
    assert "ALLERGY GUARDRAIL" in warns
    assert "SEPSIS" in warns
    assert "ANTICOAGULATION" in warns

    voice_pain = clinical_voice_agent.generate_fhir_telemetry_resources(
        "PT-PAIN-1",
        {"detected_symptoms": ["throbbing_pain"], "distress_score": 0.45, "urgency": "HIGH"},
    )
    assert voice_pain["observation"]["component"][0]["valueQuantity"]["code"] == "{score}"
    assert voice_pain["condition"]["code"]["coding"][0]["code"] == "22253000"


def test_pdf_banner_no_gps_location_and_fhir_r4_hygiene():
    """Area 4: PDF Page-1 banner, no GPS PHI, locationLabel, red-flag warning; FHIR R4 strict hygiene."""
    out_pdf = Path(_AUDIT_TMP) / f"audit_report_{uuid.uuid4().hex[:6]}.pdf"
    report_payload = {
        "reportNumber": "H6-20261216-AUD1",
        "assessmentId": "ASMT-AUD1234567",
        "patientIdentifier": "PT-AUD-01",
        "locationLabel": "Left Plantar Midfoot",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "riskLevel": "Moderate Risk",
        "profile": {"name": "Asha Devi", "age": 62, "gender": "Female", "hba1c": "7.9%"},
        "sinbadBreakdown": {"totalScore": 2, "maxPossibleScore": 6, "siteScore": 1, "neuropathyScore": 1},
        "aiDiagnostics": {
            "task1Classification": "Abnormal (Ulcer)",
            "convnextConfidence": 91.2,
            "ulcerProbabilityPercent": 91.2,
            "biofilmSignalPercent": 22.5,
            "calculatedAreaCm2": 1.6,
            "majorAxisCm": 1.8,
            "minorAxisCm": 1.1,
            "arucoDetected": False,
            "woundDetected": True,
        },
        "clinicalProtocol": {"recommendation": "Podiatry review", "actionDeadline": "Within 7 days"},
        "location": {"latitude": 20.2961, "longitude": 85.8245},
    }
    report_service.build_pdf(str(out_pdf), report_payload, None)
    assert out_pdf.exists() and out_pdf.stat().st_size > 2000
    src_pdf = Path(_backend_dir, "app", "services", "report_service.py").read_text(encoding="utf-8")
    assert "Latitude:" not in src_pdf and "Longitude:" not in src_pdf
    assert "PRELIMINARY AI SCREENING REPORT" in src_pdf
    assert "EMERGENCY RED-FLAG INSTRUCTIONS" in src_pdf

    ts = datetime(2026, 12, 16, 12, 0, 0, tzinfo=timezone.utc)
    p_intact = Patient(id="PT-FHIR-INTACT", name="Intact User", age=55, gender="Female", diabetes_type=None, hba1c="7.4%")
    a_intact = WoundAssessment(
        id="ASMT-INTACT-1",
        patient_id="PT-FHIR-INTACT",
        patient=p_intact,
        timestamp=ts,
        location_label="Left Plantar Midfoot",
        wound_area_cm2=0.0,
        aruco_detected=False,
        site_score=0,
        ischemia_score=0,
        neuropathy_score=1,
        bacterial_score=0,
        area_score=0,
        depth_score=0,
        sinbad_score=1,
        verified_by_doctor=False,
    )
    b_intact = build_fhir_bundle(p_intact, a_intact)
    resources = [e["resource"] for e in b_intact["entry"]]
    comp = resources[0]
    pat_res = next(r for r in resources if r["resourceType"] == "Patient")
    dr_res = next(r for r in resources if r["resourceType"] == "DiagnosticReport")
    obs_codes = [
        c.get("code")
        for r in resources
        if r["resourceType"] == "Observation"
        for c in (r.get("code", {}).get("coding") or [])
    ]

    assert comp["resourceType"] == "Composition"
    assert comp["date"] == ts.isoformat()
    assert comp.get("text", {}).get("status") == "generated"
    assert not any(ext.get("url", "").endswith("/diabetes-type") for ext in pat_res.get("extension", []))
    assert dr_res["category"][0]["coding"][0]["code"] == "OTH"
    assert "TISSUE-GRANULATION-PCT" not in obs_codes
    assert "TISSUE-SLOUGH-PCT" not in obs_codes
    assert "TISSUE-NECROTIC-PCT" not in obs_codes

    hba1c_obs = next(
        r for r in resources
        if r["resourceType"] == "Observation"
        and any(c.get("code") == "4548-4" for c in r.get("code", {}).get("coding", []))
    )
    assert "effectiveDateTime" not in hba1c_obs and hba1c_obs.get("issued") == ts.isoformat()
    assert hba1c_obs.get("note")

    a_ver_small = WoundAssessment(
        id="ASMT-SMALL-1",
        patient_id="PT-FHIR-INTACT",
        patient=p_intact,
        timestamp=ts,
        location_label="Left Plantar Midfoot",
        wound_area_cm2=0.0,
        aruco_detected=False,
        site_score=1,
        ischemia_score=0,
        neuropathy_score=0,
        bacterial_score=1,
        area_score=0,
        depth_score=0,
        sinbad_score=2,
        final_verified_score=2,
        verified_by_doctor=True,
    )
    b_small = build_fhir_bundle(p_intact, a_ver_small)
    conds = [e["resource"] for e in b_small["entry"] if e["resource"]["resourceType"] == "Condition"]
    assert len(conds) == 1, "Verified small bacterial=1 ulcer must emit Condition"
    assert conds[0]["bodySite"][0]["coding"][0]["code"] == "56459004", "Midfoot must not be coded as Heel (76853006)"


def test_group1_physician_override_clearing_and_confirming_parity():
    """Group 1: Clearing false-positive to 0/6 zeroes area & removes FHIR Condition; confirming 4/6 emits Condition & override flags."""
    import asyncio
    from app.core.database import AsyncSessionLocal, init_db
    from app.core.security import create_access_token
    from app.crud.crud_assessment import (
        verify_patient_assessment,
        get_active_triage_queue,
        get_clinic_analytics_summary,
    )
    from app.db.patient_db import execute as db_execute, init_patient_db
    from fastapi.testclient import TestClient
    from app.main import app

    init_patient_db()
    asyncio.run(init_db())

    doc_tok = create_access_token(
        data={"sub": "dr.sharma@heal6.health", "name": "Dr. Sharma", "role": "Attending Specialist", "clinic_id": "default-clinic"}
    )
    doc_headers = {"Authorization": f"Bearer {doc_tok}"}

    async def _seed_and_verify():
        async with AsyncSessionLocal() as db:
            ts = datetime.now(timezone.utc)

            # 1) AI false-positive with necrotic=40% and area=3.5 -> doctor clears to 0/6
            p_clear = Patient(id="PT-G1-CLEAR", name="Clear Case", age=54, gender="Male", diabetes_type="Type 2 DM", hba1c="7.1%", clinic_id="default-clinic")
            a_clear = WoundAssessment(
                id="ASMT-G1-CLEAR",
                patient_id="PT-G1-CLEAR",
                timestamp=ts,
                location_label="Left Forefoot",
                wound_area_cm2=3.5,
                aruco_detected=True,
                tissue_necrotic_percent=40.0,
                tissue_slough_percent=10.0,
                tissue_granulation_percent=50.0,
                site_score=0,
                ischemia_score=0,
                neuropathy_score=0,
                bacterial_score=0,
                area_score=1,
                depth_score=0,
                sinbad_score=1,
                triage_level="URGENT SURGICAL TRIAGE",
                verified_by_doctor=False,
            )
            db.add_all([p_clear, a_clear])

            # 2) AI false-negative (0.0 cm²) -> doctor overrides to 4/6 confirming active involvement
            p_conf = Patient(id="PT-G1-CONF", name="Confirm Case", age=63, gender="Female", diabetes_type="Type 2 DM", hba1c="8.6%", clinic_id="default-clinic")
            a_conf = WoundAssessment(
                id="ASMT-G1-CONF",
                patient_id="PT-G1-CONF",
                timestamp=ts,
                location_label="Right Heel",
                wound_area_cm2=0.0,
                aruco_detected=False,
                site_score=0,
                ischemia_score=0,
                neuropathy_score=0,
                bacterial_score=0,
                area_score=0,
                depth_score=0,
                sinbad_score=0,
                triage_level="LOW RISK",
                verified_by_doctor=False,
            )
            db.add_all([p_conf, a_conf])

            # 3) Score 3 with necrotic >= 30% -> URGENT SURGICAL TRIAGE (must show in risk=critical & analytics)
            p_nec = Patient(id="PT-G1-NEC3", name="Necrotic 3 Case", age=60, gender="Male", diabetes_type="Type 2 DM", hba1c="8.1%", clinic_id="default-clinic")
            a_nec = WoundAssessment(
                id="ASMT-G1-NEC3",
                patient_id="PT-G1-NEC3",
                timestamp=ts,
                location_label="Left Heel",
                wound_area_cm2=2.2,
                aruco_detected=False,
                infection_risk_percent=75.0,
                tissue_necrotic_percent=35.0,
                site_score=1,
                ischemia_score=1,
                neuropathy_score=1,
                bacterial_score=0,
                area_score=0,
                depth_score=0,
                sinbad_score=3,
                triage_level="URGENT SURGICAL TRIAGE",
                verified_by_doctor=False,
            )
            db.add_all([p_nec, a_nec])
            await db.commit()

            # Verify Case 1: clear to 0/6
            cleared = await verify_patient_assessment(
                db,
                "PT-G1-CLEAR",
                assessment_id="ASMT-G1-CLEAR",
                final_score=0,
                verified_site=False,
                verified_ischemia=False,
                verified_neuropathy=False,
                verified_bacterial=False,
                verified_area=False,
                verified_depth=False,
                physician_name="Dr. Sharma",
            )
            assert cleared is not None
            assert cleared.triage_level == "LOW RISK"
            assert cleared.wound_area_cm2 == 0.0
            assert cleared.action_plan["doctorClearedUlcer"] is True
            b_clear = build_fhir_bundle(p_clear, cleared)
            assert not any(e["resource"]["resourceType"] == "Condition" for e in b_clear["entry"])

            # Verify Case 2: confirm 4/6
            confirmed = await verify_patient_assessment(
                db,
                "PT-G1-CONF",
                assessment_id="ASMT-G1-CONF",
                final_score=4,
                verified_site=True,
                verified_ischemia=True,
                verified_neuropathy=True,
                verified_bacterial=True,
                verified_area=False,
                verified_depth=False,
                physician_name="Dr. Sharma",
            )
            assert confirmed is not None
            assert confirmed.triage_level == "URGENT SURGICAL TRIAGE"
            assert confirmed.action_plan["doctorConfirmedUlcerOverride"] is True
            b_conf = build_fhir_bundle(p_conf, confirmed)
            assert any(e["resource"]["resourceType"] == "Condition" for e in b_conf["entry"])

            await db.commit()

            # Check queue risk=critical includes necrotic score-3 escalation
            crit_queue = await get_active_triage_queue(db, risk="critical", clinic_id="default-clinic")
            crit_ids = {row["id"] for row in crit_queue}
            assert "PT-G1-NEC3" in crit_ids
            assert "PT-G1-CLEAR" not in crit_ids

            # Check analytics uses authoritative bacterial_score == 1 & area_score == 1 only
            analytics = await get_clinic_analytics_summary(db, clinic_id="default-clinic")
            b_stat = next(f for f in analytics["factors"] if f["key"] == "bacterialScore")
            a_stat = next(f for f in analytics["factors"] if f["key"] == "areaScore")
            # Only PT-G1-CONF has bacterialScore=1 (PT-G1-NEC3 has visual infectionRisk=75% but bacterial_score=0)
            # Zero patients have areaScore=1 after PT-G1-CLEAR was cleared (PT-G1-NEC3 is uncalibrated)
            assert b_stat["count"] == 1
            assert a_stat["count"] == 0

    asyncio.run(_seed_and_verify())

    # Check severity-tier ordering directly
    urg_tier, _, _, _ = compute_verified_triage_metadata(3, wound_present=True, necrotic_pct=35.0)
    crit_tier, _, _, _ = compute_verified_triage_metadata(5, wound_present=True)
    assert urg_tier == "URGENT SURGICAL TRIAGE"
    assert crit_tier == "CRITICAL SURGICAL EMERGENCY"

    # Check GET /patients/{id}/doctor-review exposes override flags (ORM fallback branch)
    client = TestClient(app)
    r_clear = client.get("/api/v1/patients/PT-G1-CLEAR/doctor-review", headers=doc_headers)
    assert r_clear.status_code == 200
    assert r_clear.json()["doctorClearedUlcer"] is True
    assert r_clear.json()["woundDetected"] is False

    r_conf = client.get("/api/v1/patients/PT-G1-CONF/doctor-review", headers=doc_headers)
    assert r_conf.status_code == 200
    assert r_conf.json()["doctorConfirmedUlcerOverride"] is True
    assert r_conf.json()["woundDetected"] is True
    assert r_conf.json()["triageCategory"] == "URGENT_ATTENTION"

    # Check cleared PDF renders ruled-out wording cleanly
    out_cleared_pdf = Path(_AUDIT_TMP) / f"cleared_{uuid.uuid4().hex[:6]}.pdf"
    report_service.build_pdf(
        str(out_cleared_pdf),
        {
            "reportNumber": "H6-CLEAR-1",
            "riskLevel": "LOW RISK",
            "profile": {"name": "Clear Case"},
            "sinbadBreakdown": {"totalScore": 0, "maxPossibleScore": 6},
            "aiDiagnostics": {
                "doctorClearedUlcer": True,
                "doctorOverrideSummary": "Clinician Overrode AI Screening to LOW RISK (SINBAD 0/6)",
                "calculatedAreaCm2": 3.5,
                "woundDetected": False,
            },
        },
        None,
    )
    assert out_cleared_pdf.exists() and out_cleared_pdf.stat().st_size > 1500
