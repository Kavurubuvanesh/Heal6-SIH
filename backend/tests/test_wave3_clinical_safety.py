"""
Wave 3 Clinical AI Safety, Simulation Gating & FHIR Terminology Regression Tests
================================================================================
Covers Wave 3.1, 3.2, and 3.3 fixes without requiring external weight downloads:
1. Production gating of research simulation endpoints (federated, thermal, voice -> 503).
2. Fitzpatrick skin-tone parity in optical thermal proxy (no dark-skin false ischemia).
3. UNet++ 256x256 native inference, preservation of clean 100%-granulation wounds, and
   resolution-invariant native grid wound detection threshold.
4. Multi-ulcer diabetic foot tolerance in authenticity_engine (2-3 equal lesions pass;
   scattered dry-skin noise still vetoed).
5. Non-destructive crop_data coordinate scaling across downscaled images.
6. Clinical RAG / Scribe never promotes 2D depth>=4mm to Probe-to-Bone depth=1.
7. Verified SNOMED CT International codes in app/fhir/codes.py (zero legacy invalid codes).
"""

import io
import json
import os
import sys
import numpy as np
import torch
from PIL import Image
from fastapi.testclient import TestClient

_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from app.main import app
from app.core.config import settings
from app.core.security import create_access_token
from app.ml_engine import segmentation_inference as seg_mod
from app.ml_engine.authenticity_engine import verify_ulcer_authenticity
from app.ml_engine.thermal_gan import thermal_ischemia_engine
from app.ml_engine.clinical_rag import generate_autonomous_clinical_note
from app.api.routes_screenings import apply_crop_data_to_pil, ScreeningLookupRequest
from app.fhir import codes as fhir_codes


def _doc_headers():
    tok = create_access_token(
        data={"sub": "dr.sharma@heal6.health", "name": "Dr. Sharma", "role": "Attending Specialist"}
    )
    return {"Authorization": f"Bearer {tok}"}


def test_research_simulation_endpoints_gated_in_production():
    client = TestClient(app)
    hdrs = _doc_headers()
    prev = settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS
    try:
        settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = False
        assert client.get("/api/v1/federated/status", headers=hdrs).status_code == 503
        assert client.get("/api/v1/thermal/reference-scale", headers=hdrs).status_code == 503
        assert client.get("/api/v1/voice/logs", headers=hdrs).status_code == 503

        settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = True
        r_fed = client.get("/api/v1/federated/status", headers=hdrs)
        assert r_fed.status_code == 200
        assert r_fed.json().get("simulation_mode") is True

        r_th = client.get("/api/v1/thermal/reference-scale", headers=hdrs)
        assert r_th.status_code == 200
        assert r_th.json().get("is_simulated_thermal") is True
        assert "Medical Grade" not in r_th.json().get("palette", "")
    finally:
        settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS = prev


def test_thermal_fitzpatrick_dark_skin_parity(monkeypatch):
    """Healthy Fitzpatrick V-VI dark skin must NOT be falsely flagged as ischemic."""
    monkeypatch.setattr(
        "app.ml_engine.thermal_gan.predict_wound_mask",
        lambda img: {
            "raw_mask_np": np.zeros((img.height, img.width), dtype=np.uint8),
            "tissue_breakdown": {"granulation": 0.0, "slough": 0.0, "necrotic": 0.0},
            "is_wound_detected": False,
        },
    )

    rng = np.random.default_rng(7)
    # Uniform healthy dark Fitzpatrick V-VI skin with slight natural grain
    dark_skin = np.clip(
        np.full((256, 256, 3), [68, 46, 36], dtype=np.int16) + rng.integers(-4, 5, size=(256, 256, 3)),
        0,
        255,
    ).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(dark_skin, mode="RGB").save(buf, format="JPEG", quality=92)

    res = thermal_ischemia_engine.predict_thermal_telemetry(buf.getvalue(), baseline_temp_c=31.8)
    assert res["is_simulated_thermal"] is True
    assert res["metrics"]["ischemic_area_percent"] < 2.0
    assert res["diagnostics"]["clinical_status"] == "NORMAL_PERFUSION"


def test_unetpp_runs_at_256_preserves_pure_granulation_and_native_grid_threshold(monkeypatch):
    """
    1. UNet++ must run at 256x256 (matching train_task2_sota.py).
    2. A clean 100%-granulation prediction on dark red pixels must NOT be overwritten by CIELAB into necrotic.
    3. A single noisy pixel on a 256x256 grid upscaled to 3000x4000 must NOT trigger is_wound_detected=True.
    """
    assert seg_mod.UNETPP_IMAGE_SIZE == 256
    seen_shapes = []

    class _DummyGranulationModel:
        def __call__(self, tensor):
            seen_shapes.append(tuple(tensor.shape))
            _, _, h, w = tensor.shape
            logits = torch.full((1, 4, h, w), -6.0, dtype=torch.float32)
            logits[:, 0, :, :] = 6.0  # Background
            # 24x24 = 576 pixels of pure Class 1 (Granulation)
            logits[:, 0, 80:104, 80:104] = -6.0
            logits[:, 1, 80:104, 80:104] = 8.0
            return logits

    monkeypatch.setattr(seg_mod, "load_segmentation_model", lambda: _DummyGranulationModel())
    monkeypatch.setattr(seg_mod, "_model_type", "sota_unetplusplus")

    # Dark-red wound photo that CIELAB would misclassify as necrotic if it overwrote UNet++
    dark_red_img = Image.new("RGB", (600, 600), color=(70, 20, 20))
    out = seg_mod.predict_wound_mask(dark_red_img)
    assert seen_shapes[-1] == (1, 3, 256, 256)
    assert out["is_wound_detected"] is True
    assert out["tissue_breakdown"]["granulation"] == 100.0
    assert out["tissue_breakdown"]["necrotic"] == 0.0

    # Tiny 2-pixel noise at 256x256 upscaled onto a huge 3000x4000 image (>300 upscaled px) must be rejected!
    class _DummySpeckModel:
        def __call__(self, tensor):
            _, _, h, w = tensor.shape
            logits = torch.full((1, 4, h, w), -6.0, dtype=torch.float32)
            logits[:, 0, :, :] = 6.0
            logits[:, 0, 10:12, 10:11] = -6.0
            logits[:, 1, 10:12, 10:11] = 8.0  # Only 2 native grid pixels (<16)
            return logits

    monkeypatch.setattr(seg_mod, "load_segmentation_model", lambda: _DummySpeckModel())
    big_img = Image.new("RGB", (3000, 4000), color=(180, 140, 130))
    out_speck = seg_mod.predict_wound_mask(big_img)
    assert out_speck["is_wound_detected"] is False
    assert out_speck["mask_pixel_count"] == 0


def test_authenticity_allows_multi_ulcer_foot_but_vetoes_scattered_noise():
    # 3 distinct, equal-sized real ulcers (each 34x34 = 1156 px -> largest_frac = 33.3% < 45%)
    multi_mask = np.zeros((512, 512), dtype=np.uint8)
    multi_mask[80:114, 90:124] = 255
    multi_mask[220:254, 240:274] = 255
    multi_mask[360:394, 150:184] = 255

    bgr = np.full((512, 512, 3), (140, 160, 200), dtype=np.uint8)
    bgr[multi_mask > 0] = (50, 45, 165)  # Distinct ulcer boundary contrast

    ok, reason = verify_ulcer_authenticity(
        seg={"mask_pixel_count": int(np.sum(multi_mask > 0)), "tissue_breakdown": {"granulation": 90.0, "slough": 10.0, "necrotic": 0.0}},
        convnext_is_ulcer=True,
        open_cv_bgr=bgr,
        mask_array=multi_mask,
    )
    assert ok is True, f"Multi-ulcer foot was falsely vetoed: {reason}"

    # 12 tiny scattered dry-skin specks -> MUST still be vetoed
    noisy_mask = np.zeros((512, 512), dtype=np.uint8)
    for idx in range(12):
        y = 30 + (idx // 4) * 110
        x = 30 + (idx % 4) * 110
        noisy_mask[y:y + 10, x:x + 10] = 255
    ok_noise, _ = verify_ulcer_authenticity(
        seg={"mask_pixel_count": int(np.sum(noisy_mask > 0)), "tissue_breakdown": {"granulation": 100.0, "slough": 0.0, "necrotic": 0.0}},
        convnext_is_ulcer=True,
        open_cv_bgr=bgr,
        mask_array=noisy_mask,
    )
    assert ok_noise is False


def test_apply_crop_data_scales_from_raw_and_client_dimensions():
    # Raw camera photo was 4000x3000; backend downscaled pil_full to 1600x1200 (scale = 0.4)
    pil_full = Image.new("RGB", (1600, 1200), color=(190, 150, 140))
    crop_json = json.dumps({
        "x": 1000,
        "y": 500,
        "width": 2000,
        "height": 1500,
        "sourceWidth": 4000,
        "sourceHeight": 3000,
    })
    cropped = apply_crop_data_to_pil(pil_full, crop_json, raw_width=4000, raw_height=3000)
    assert cropped.size == (800, 600)

    # Also verify ScreeningLookupRequest accepts both camelCase and snake_case cleanly
    req_camel = ScreeningLookupRequest(reportNumber="H6-20261128-ABC123", accessCode="ABC-DEF")
    req_snake = ScreeningLookupRequest(report_number="H6-20261128-ABC123", access_code="ABC-DEF")
    assert req_camel.reportNumber == "H6-20261128-ABC123"
    assert req_snake.report_number == "H6-20261128-ABC123"


def test_clinical_rag_honest_labeling_and_no_auto_depth_escalation():
    note = generate_autonomous_clinical_note({
        "id": "DFU-CLEAN-01",
        "name": "Clean Ulcer Patient",
        "age": 55,
        "gender": "Female",
        "woundAreaCm2": 1.8,
        "calculatedSinbad": 1,
        "depthScore": 0,
        "bacterialScore": 0,
        "maxDepthMm": 5.1,  # 2D shading > 4mm, but clinical depthScore is 0
        "infectionRiskPercent": 15.0,
        "tissueBreakdown": {"granulation": 100.0, "slough": 0.0, "necrotic": 0.0},
    })
    assert note["generation_mode"] == "deterministic_template_retrieval"
    assert "Not Generative LLM" in note["ai_scribe_version"]
    assert "Probe-to-Bone" in note["soap_note"]["objective"]
    assert "osteomyelitis concern" not in note["soap_note"]["assessment"]
    assert "No systemic antibiotic" in note["recommended_orders"]["medications"][0]


def test_verified_snomed_ct_codes_zero_invalid_legacy_ids():
    assert fhir_codes.SNOMED_DFU["code"] == "371087003"
    assert fhir_codes.SNOMED_FOOT["code"] == "56459004"
    assert fhir_codes.SNOMED_HINDFOOT["code"] == "76853006"
    assert fhir_codes.SNOMED_ISCHEMIA["code"] == "840580004"
    assert fhir_codes.SNOMED_NEUROPATHY["code"] == "230572002"
    assert fhir_codes.SNOMED_PROBE_TO_BONE["system"] == fhir_codes.SYSTEM_HEAL6_METRICS

    forbidden_legacy = {"280137004", "76505004", "362846001", "18155000", "84628003", "426177001"}
    all_codes = {
        fhir_codes.SNOMED_DFU["code"],
        fhir_codes.SNOMED_FOOT["code"],
        fhir_codes.SNOMED_HINDFOOT["code"],
        fhir_codes.SNOMED_FOREFOOT["code"],
        fhir_codes.SNOMED_ISCHEMIA["code"],
        fhir_codes.SNOMED_NEUROPATHY["code"],
        fhir_codes.SNOMED_PROBE_TO_BONE["code"],
    }
    assert all_codes.isdisjoint(forbidden_legacy)
