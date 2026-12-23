import io
import json
import logging
import base64
import uuid
import threading
import cv2
import numpy as np
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any, Tuple
from fastapi import APIRouter, BackgroundTasks, UploadFile, File, Form, HTTPException, status, Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import text as sa_text
from sqlalchemy.ext.asyncio import AsyncSession
from PIL import Image, ImageOps, UnidentifiedImageError

# Import Core Clinical ML Modules
from app.ml_engine.inference import predict_wound
from app.ml_engine.segmentation_inference import predict_wound_mask
from app.ml_engine.authenticity_engine import verify_ulcer_authenticity
from app.ml_engine.calibration import (
    detect_marker_and_calculate_ratio,
    calculate_real_world_area,
    get_fallback_pixels_per_cm
)
from app.ml_engine.explainability import generate_explainability_report
from app.ml_engine.depth_metrology import compute_volumetric_depth_metrology
from app.services.report_service import build_pdf
from app.services.notification_service import (
    mask_patient_ref,
    notify_clinic_critical_alert_sync,
    notify_patient_clinical_update_sync,
)
from app.core.config import resolve_public_base_url, settings
from app.core.clinical_triage import validate_clinical_photo_quality, compute_sinbad_and_triage
from app.core.database import get_db
from app.core.event_bus import event_bus
from app.core.rate_limit import _client_ip
from app.core.security import get_current_doctor, create_media_token
from app.core.upload_safety import (
    InvalidImageUploadError,
    read_upload_bounded,
    validate_and_sanitize_image_bytes,
)
from app.db.patient_db import record_audit_event
from app.api.routes_patients import add_or_update_patient_in_db
from app.services.object_storage import (
    object_storage,
    downscale_pil_for_inference,
    make_db_thumbnail_data_url,
)

BASE_DIR = Path(__file__).resolve().parents[2]
REPORT_ROOT = BASE_DIR / 'storage' / 'reports'
UPLOAD_ROOT = BASE_DIR / 'storage' / 'uploads'
REPORT_ROOT.mkdir(parents=True, exist_ok=True)
UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)

router = APIRouter()

MAX_UPLOAD_BYTES = 20 * 1024 * 1024

# Mutex lock protecting shared PyTorch model singletons & Grad-CAM hooks across threads
_ML_PIPELINE_LOCK = threading.Lock()


def parse_form_bool(val: str | bool) -> bool:
    """Robustly coerces string booleans from multipart FormData."""
    if isinstance(val, bool):
        return val
    return str(val).strip().lower() in ("true", "1", "yes", "on")


def _execute_cv_pipeline_sync(
    image_bytes: bytes,
    is_deep_bool: bool,
    has_infection_bool: bool = False,
) -> Tuple[Image.Image, Dict[str, Any]]:
    """
    Synchronous CPU/GPU-intensive Computer Vision & Deep Learning pipeline.
    Executed inside a background OS worker thread via `run_in_threadpool` so the
    main FastAPI asyncio event loop (WebSockets, SSE, health checks) never freezes.
    """
    pil_raw, _ = validate_and_sanitize_image_bytes(image_bytes, max_dim=4096, jpeg_quality=92)
    pil_image = downscale_pil_for_inference(pil_raw, max_dim=1600)
    orig_w, orig_h = pil_image.size
    open_cv_image = np.array(pil_image)[:, :, ::-1].copy()

    # 0. Pre-inference Image Quality & Non-Photographic Graphic Gate
    validate_clinical_photo_quality(open_cv_image)

    # 1. ArUco 25mm Marker Calibration (Fiducial 42)
    pixels_per_cm, _, _ = detect_marker_and_calculate_ratio(open_cv_image)
    aruco_detected = True

    if pixels_per_cm is None or pixels_per_cm <= 0:
        aruco_detected = False
        h_img, w_img = open_cv_image.shape[:2]
        pixels_per_cm = get_fallback_pixels_per_cm(w_img, h_img)

    # 2. Thread-safe PyTorch Forward Passes (defer Grad-CAM until after Authenticity check!)
    cv_warnings = []
    with _ML_PIPELINE_LOCK:
        try:
            task1_results = predict_wound(pil_image)
        except Exception as e:
            raise RuntimeError(f"AI wound screening classifier unavailable: {e}") from e
        pred_label = task1_results.get("prediction", "Normal(Healthy skin)")
        is_classified_ulcer = bool(task1_results.get("is_ulcer", False)) or ("Abnormal" in str(pred_label))
        convnext_conf = round(float(task1_results.get("confidence", 0.0)), 1)
        ulcer_prob = float(task1_results.get("ulcer_probability", convnext_conf / 100.0))

        try:
            seg_results = predict_wound_mask(pil_image)
        except Exception as e:
            raise RuntimeError(f"AI wound segmentation engine unavailable: {e}") from e

        # Two-stage crop-aware ConvNeXt confirmation on uncropped full-foot clinic photos
        wound_roi = seg_results.get("wound_roi") or {}
        if not is_classified_ulcer and seg_results.get("is_wound_detected") and isinstance(wound_roi, dict) and wound_roi.get("has_focused_roi"):
            try:
                rx = max(0, int(wound_roi.get("x", 0)))
                ry = max(0, int(wound_roi.get("y", 0)))
                rw = int(wound_roi.get("width", 0))
                rh = int(wound_roi.get("height", 0))
                if rw >= 24 and rh >= 24:
                    roi_pil = pil_image.crop((rx, ry, min(orig_w, rx + rw), min(orig_h, ry + rh)))
                    roi_task1 = predict_wound(roi_pil)
                    roi_ulcer_prob = float(roi_task1.get("ulcer_probability", roi_task1.get("infection_probability", 0.0)))
                    if bool(roi_task1.get("is_ulcer", False)) or roi_ulcer_prob > ulcer_prob:
                        task1_results = roi_task1
                        pred_label = task1_results.get("prediction", "Normal(Healthy skin)")
                        is_classified_ulcer = bool(task1_results.get("is_ulcer", False)) or ("Abnormal" in str(pred_label))
                        convnext_conf = round(float(task1_results.get("confidence", 0.0)), 1)
                        ulcer_prob = roi_ulcer_prob
                        if is_classified_ulcer:
                            cv_warnings.append("Focused ROI ConvNeXt confirmation applied on localized ulcer bed.")
            except Exception as roi_err:
                logging.getLogger("heal6.sinbad").debug("ROI ConvNeXt refinement skipped: %s", roi_err)

    # 3. Authenticity Veto Gatekeeper & 3D Volumetric Depth Metrology
    try:
        is_authentic, auth_reason = verify_ulcer_authenticity(
            seg=seg_results,
            convnext_is_ulcer=is_classified_ulcer,
            open_cv_bgr=open_cv_image,
            mask_array=seg_results.get("raw_mask_np"),
            has_ulcer_clinical_override=is_deep_bool,
            class_map=seg_results.get("pred_classes_full_np"),
        )
    except Exception:
        is_authentic, auth_reason = is_classified_ulcer, "engine_fallback"

    real_mask_pixels = int(seg_results.get("mask_pixel_count", 0))
    if not is_authentic or real_mask_pixels == 0:
        if not is_authentic and auth_reason:
            cv_warnings.append(f"[AuthenticityEngine] {auth_reason}")
        pred_label = "Normal (Healthy skin)"
        calculated_area_cm2 = 0.0
        ai_infection_prob = 0.0
        seg_results["mask_pixel_count"] = 0
        seg_results["coverage_percentage"] = 0.0
        seg_results["is_wound_detected"] = False
        seg_results["mask_image_base64"] = ""
        seg_results["wound_roi"] = {}
        seg_results["cropped_image_base64"] = ""
        seg_results["cropped_mask_base64"] = ""
        gradcam_hotspot = {}
        gradcam_results = {
            "gradcam_heatmap_base64": "",
            "gradcam_overlay_base64": "",
            "peak_intensity": 0.0,
            "hotspot_coordinates": {},
            "clinical_focus": "Intact skin (no ulcer focus detected)"
        }
        tissue_breakdown = {
            "intact_epithelium": 100.0,
            "granulation": 0.0,
            "slough": 0.0,
            "necrotic": 0.0
        }
        volumetric_results = {
            "max_depth_mm": 0.0,
            "mean_depth_mm": 0.0,
            "wound_volume_cm3": 0.0,
            "major_axis_cm": 0.0,
            "minor_axis_cm": 0.0,
            "depth_classification": "Intact Epithelium",
            "depth_visual_alert": False,
            "sinbad_depth_points": 0,
            "cross_section_profile": [],
            "mesh_3d": {},
            "depth_map_base64": ""
        }
    else:
        calculated_area_cm2 = max(0.01, calculate_real_world_area(real_mask_pixels, pixels_per_cm))
        tissue_breakdown = seg_results.get("tissue_breakdown", {
            "granulation": 0.0,
            "slough": 0.0,
            "necrotic": 0.0
        })
        necrotic_pct = float(tissue_breakdown.get("necrotic", 0.0))
        slough_pct = float(tissue_breakdown.get("slough", 0.0))
        biofilm_signal = min(92.0, round((necrotic_pct * 0.85) + (slough_pct * 0.55), 1))
        ai_infection_prob = round(biofilm_signal / 100.0, 3)

        # Compute Grad-CAM strictly AFTER Authenticity approval using true ulcer_probability
        with _ML_PIPELINE_LOCK:
            try:
                gradcam_results = generate_explainability_report(
                    pil_image,
                    target_class_idx=0,
                    ulcer_probability=ulcer_prob,
                )
                raw_hs = gradcam_results.get("hotspot_coordinates") or {}
                hs_x = int(raw_hs.get("x", 0))
                hs_y = int(raw_hs.get("y", 0))
                gradcam_hotspot = (
                    {
                        "x": hs_x,
                        "y": hs_y,
                        "normalized_x": round(hs_x / max(1, orig_w), 3),
                        "normalized_y": round(hs_y / max(1, orig_h), 3),
                    }
                    if raw_hs
                    else {}
                )
            except Exception as g_err:
                cv_warnings.append(f"Grad-CAM note: {g_err}")
                gradcam_hotspot = {}
                gradcam_results = {
                    "gradcam_heatmap_base64": "",
                    "gradcam_overlay_base64": "",
                    "peak_intensity": 0.0,
                    "hotspot_coordinates": {}
                }

        try:
            volumetric_results = compute_volumetric_depth_metrology(
                image=pil_image,
                mask=seg_results.get("raw_mask_np"),
                pixels_per_cm=pixels_per_cm,
                is_deep=is_deep_bool,
                tissue_breakdown=tissue_breakdown
            )
        except Exception as vol_err:
            logging.getLogger("heal6.sinbad").warning("Depth metrology fallback: %s", vol_err)
            volumetric_results = {
                "max_depth_mm": 0.0,
                "mean_depth_mm": 0.0,
                "wound_volume_cm3": 0.0,
                "major_axis_cm": 0.0,
                "minor_axis_cm": 0.0,
                "depth_classification": "Depth Estimate Unavailable (Confirm Clinically)",
                "depth_is_heuristic": True,
                "depth_visual_alert": False,
                "sinbad_depth_points": 1 if is_deep_bool else 0,
                "cross_section_profile": [],
                "mesh_3d": {},
                "depth_map_base64": ""
            }

    return pil_image, {
        "pixels_per_cm": pixels_per_cm,
        "aruco_detected": aruco_detected,
        "pred_label": pred_label,
        "convnext_conf": convnext_conf,
        "ulcer_prob": ulcer_prob,
        "gradcam_results": gradcam_results,
        "gradcam_hotspot": gradcam_hotspot,
        "seg_results": seg_results,
        "is_authentic": is_authentic,
        "calculated_area_cm2": calculated_area_cm2,
        "ai_infection_prob": ai_infection_prob,
        "tissue_breakdown": tissue_breakdown,
        "volumetric_results": volumetric_results,
        "warnings": cv_warnings,
    }


def _save_image_and_build_pdf_sync(
    pil_image: Image.Image,
    image_path: Path,
    pdf_path: Path,
    pdf_payload: dict,
    rel_image_key: str,
    rel_pdf_key: str,
) -> None:
    """Saves JPEG, compiles ReportLab PDF, pushes both to portable Object Storage, and cleans local temp files in cloud mode."""
    from app.services.object_storage import object_storage

    try:
        jpeg_buf = io.BytesIO()
        pil_image.save(jpeg_buf, format='JPEG', quality=90)
        jpeg_bytes = jpeg_buf.getvalue()
        image_path.parent.mkdir(parents=True, exist_ok=True)
        image_path.write_bytes(jpeg_bytes)
        object_storage.put_bytes(rel_image_key, jpeg_bytes, "image/jpeg")

        build_pdf(str(pdf_path), pdf_payload, str(image_path))
        if pdf_path.exists():
            object_storage.put_bytes(rel_pdf_key, pdf_path.read_bytes(), "application/pdf")
    finally:
        if object_storage.backend != "local":
            image_path.unlink(missing_ok=True)
            pdf_path.unlink(missing_ok=True)


@router.post("/analyze-wound", summary="Run Full Clinical SINBAD & Multi-Tissue Analysis")
async def analyze_wound(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(..., description="High-resolution clinical wound image with ArUco marker"),
    is_hindfoot: str = Form("false", description="Ulcer location on midfoot or hindfoot"),
    has_ischemia: str = Form("false", description="Reduced pedal pulses or ABI < 0.8"),
    has_neuropathy: str = Form("false", description="Loss of 10g monofilament protective sensation"),
    is_deep: str = Form("false", description="Ulcer probing to deep tendon, fascia, or bone"),
    has_infection: str = Form("false", description="Clinical signs of infection (>=2 IWGDF inflammatory signs or purulence)"),
    patient_name: str = Form("New Patient", description="Full Legal Name"),
    patient_age: str = Form("", description="Patient Age (optional)"),
    patient_gender: str = Form("Male", description="Patient Gender"),
    diabetes_type: str = Form("Type 2 DM", description="Diabetes history"),
    hba1c: str = Form("", description="Latest HbA1c percentage (optional)"),
    patient_id: str = Form(None, description="Patient MRN / ID"),
    patient_email: str = Form("", description="Optional patient email to link clinic scan to mobile account"),
    patient_phone: str = Form("", description="Optional patient phone to link clinic scan to mobile account"),
    location_label: str = Form(None, description="Anatomical site description"),
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    try:
        if not (file.content_type or "").startswith("image/"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid file format. Upload a valid JPEG, PNG, or TIFF image."
            )

        is_hindfoot_bool = parse_form_bool(is_hindfoot)
        has_ischemia_bool = parse_form_bool(has_ischemia)
        has_neuropathy_bool = parse_form_bool(has_neuropathy)
        is_deep_bool = parse_form_bool(is_deep)
        has_infection_bool = parse_form_bool(has_infection)

        # Link to registered mobile patient account when clinician supplies MRN, email, or phone
        from app.db.patient_db import resolve_mobile_user_id, resolve_mobile_user_by_contact
        linked_mobile_uid = None
        if patient_id and patient_id.strip():
            linked_mobile_uid = await run_in_threadpool(resolve_mobile_user_id, patient_id.strip(), patient_name)
        if linked_mobile_uid is None and ((patient_email or "").strip() or (patient_phone or "").strip()):
            linked_mobile_uid = await run_in_threadpool(resolve_mobile_user_by_contact, patient_email, patient_phone)

        if not patient_id or patient_id.strip() == "":
            patient_id = f"PT-{linked_mobile_uid}" if linked_mobile_uid is not None else f"DFU-{uuid.uuid4().hex[:6].upper()}"
        patient_id = str(patient_id).strip()[:64]
        doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip()[:64] or "default-clinic"
        from app.crud.crud_patient import get_patient_by_id as _get_pat_for_clinic
        existing_pat = await _get_pat_for_clinic(db, patient_id)
        if existing_pat is not None:
            pat_clinic = str(getattr(existing_pat, "clinic_id", None) or "default-clinic").strip() or "default-clinic"
            if pat_clinic != doc_clinic:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Patient record not found in your clinic.",
                )
        patient_name = (patient_name or "New Patient").strip()[:128] or "New Patient"
        patient_gender = (patient_gender or "Unknown").strip()[:32] or "Unknown"
        diabetes_type = (diabetes_type or "Not recorded").strip()[:128] or "Not recorded"
        hba1c = (hba1c or "").strip()[:32]

        if not location_label or location_label.strip() == "":
            location_label = "Plantar Hindfoot / Midfoot" if is_hindfoot_bool else "Plantar Forefoot"
        location_label = location_label.strip()[:128]

        image_bytes = await read_upload_bounded(file, MAX_UPLOAD_BYTES)

        # Offload CPU/GPU-heavy OpenCV & PyTorch inference from the main asyncio event loop
        try:
            pil_image, cv_out = await run_in_threadpool(
                _execute_cv_pipeline_sync,
                image_bytes,
                is_deep_bool,
                has_infection_bool,
            )
        except InvalidImageUploadError as img_err:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(img_err),
            )
        except ValueError as qual_err:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(qual_err)
            )
        except RuntimeError as ml_err:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(ml_err)
            )
        except (UnidentifiedImageError, OSError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is corrupted or not a valid image."
            )

        pixels_per_cm = cv_out["pixels_per_cm"]
        aruco_detected = cv_out["aruco_detected"]
        pred_label = cv_out["pred_label"]
        convnext_conf = cv_out["convnext_conf"]
        gradcam_results = cv_out["gradcam_results"]
        gradcam_hotspot = cv_out["gradcam_hotspot"]
        seg_results = cv_out["seg_results"]
        is_authentic = cv_out["is_authentic"]
        calculated_area_cm2 = cv_out["calculated_area_cm2"]
        ai_infection_prob = cv_out["ai_infection_prob"]
        tissue_breakdown = cv_out["tissue_breakdown"]
        volumetric_results = cv_out["volumetric_results"]
        cv_warnings = list(cv_out.get("warnings") or [])

        # Authoritative IWGDF SINBAD Scoring Matrix (0 - 6) via shared clinical_triage engine
        wound_present = bool(is_authentic and calculated_area_cm2 > 0.0)
        necrotic_pct = float(tissue_breakdown.get("necrotic", 0.0))
        slough_pct = float(tissue_breakdown.get("slough", 0.0))
        triage_out = compute_sinbad_and_triage(
            wound_present=wound_present,
            is_hindfoot=is_hindfoot_bool,
            has_ischemia=has_ischemia_bool,
            has_neuropathy=has_neuropathy_bool,
            has_bacterial_override=has_infection_bool,
            is_deep_clinical=is_deep_bool,
            area_cm2=calculated_area_cm2,
            aruco_detected=aruco_detected,
            necrotic_pct=necrotic_pct,
            slough_pct=slough_pct,
        )
        site_pt = triage_out["siteScore"]
        ischemia_pt = triage_out["ischemiaScore"]
        neuropathy_pt = triage_out["neuropathyScore"]
        infection_pt = triage_out["infectionScore"]
        area_pt = triage_out["areaScore"]
        depth_pt = triage_out["depthScore"]
        sinbad_score = triage_out["totalScore"]
        biofilm_signal = triage_out["biofilmSignalPercent"]
        infection_risk_pct = triage_out["infectionRiskPercent"]
        clinical_infection_reported = triage_out["clinicalInfectionReported"]
        depth_visual_alert = bool(volumetric_results.get("depth_visual_alert", False))
        major_axis_cm = float(volumetric_results.get("major_axis_cm", 0.0) or 0.0)
        minor_axis_cm = float(volumetric_results.get("minor_axis_cm", 0.0) or 0.0)
        ulcer_prob_pct = round(float(cv_out.get("ulcer_prob", convnext_conf / 100.0)) * 100.0, 1)

        if triage_out["areaUncalibratedWarning"]:
            cv_warnings.append("No 25mm ArUco marker detected — SINBAD Area score kept at 0 pending physical caliper/ruler confirmation.")
        if triage_out["devitalizedTissueWarning"]:
            cv_warnings.append(f"High devitalized/biofilm visual signal ({biofilm_signal:.1f}%, necrotic {necrotic_pct:.1f}%) — confirm clinically per IWGDF-2023-INF-01.")
        if triage_out["intactInfectionWarning"]:
            cv_warnings.append("Clinical infection signs toggled on visually intact epithelium — examine closely in person.")

        is_high_risk = triage_out["isHighRisk"]
        is_moderate_risk = triage_out["isModerateRisk"]
        triage_label = triage_out["triageLevel"]
        triage_color = triage_out["triageColor"]
        triage_bg = triage_out["triageBg"]
        healing_time = triage_out["healingEstimateWeeks"]

        if is_high_risk:
            tier = "High Risk / Critical"
            rec = "Immediate Surgical/Vascular Specialist Escalation & Multidisciplinary Limb Salvage Protocol."
            action_deadline = "In-Person Visit Required within 24 Hours."
            doctor_feedback = "High-risk diabetic foot presentation requiring urgent specialist evaluation, safe offloading, and vascular assessment."
            medications = []
        elif is_moderate_risk:
            tier = "Moderate Risk"
            rec = (
                "Specialist Offloading Footwear, Wound Bed Management & Podiatry Surveillance."
                if wound_present
                else "Preventive Podiatric Foot Care, Vascular/Neuropathy Surveillance & Protective Footwear."
            )
            action_deadline = "Schedule Consultation within 7 Days."
            doctor_feedback = (
                "Active ulceration or moderate risk factors detected. Prompt outpatient wound clinic review within 7 days and pressure offloading advised."
                if wound_present
                else "No active ulcer detected, but elevated vascular/neuropathy risk factors warrant preventive specialist follow-up."
            )
            medications = []
        else:
            tier = "Low Risk"
            rec = "Continue Daily Preventive Foot Care & Moisturization."
            action_deadline = "Standard Follow-up in 30 Days."
            doctor_feedback = "Preliminary AI screening did not identify an open ulcerative breach. Continue daily preventive foot checks; not a standalone medical diagnosis."
            medications = []

        parsed_age = 0
        try:
            clean_age_str = str(patient_age).replace("Years", "").replace("yrs", "").strip()
            if clean_age_str:
                cand_age = int(clean_age_str)
                if 1 <= cand_age <= 120:
                    parsed_age = cand_age
        except Exception:
            parsed_age = 0

        now = datetime.now(timezone.utc)
        report_number = f"H6-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
        assessment_id = f"ASMT-{uuid.uuid4().hex[:10].upper()}"

        # Store compact 640px JPEG thumbnail in DB row to prevent multi-MB base64 DB bloat;
        # full-resolution scan JPEG is persisted to portable Object Storage below.
        original_image_data_url = await run_in_threadpool(make_db_thumbnail_data_url, pil_image, 640, 74)
        raw_image_b64 = original_image_data_url.split(",", 1)[1] if "," in original_image_data_url else ""
        mask_image_b64 = seg_results.get("mask_image_base64", "")
        mask_image_data_url = (
            f"data:image/png;base64,{mask_image_b64}"
            if mask_image_b64 and not mask_image_b64.startswith("data:")
            else mask_image_b64
        )

        clinic_id = str(doctor.get("clinic_id") or "default-clinic").strip()[:64] or "default-clinic"
        patient_record = {
            "id": patient_id,
            "clinicId": clinic_id,
            "assessmentId": assessment_id,
            "reportNumber": report_number,
            "name": patient_name,
            "age": parsed_age,
            "gender": patient_gender,
            "diabetesType": diabetes_type,
            "hba1c": (hba1c.strip() if hba1c and hba1c.strip() else "Not recorded"),
            "locationLabel": location_label,
            "siteScore": site_pt,
            "ischemiaScore": ischemia_pt,
            "neuropathyScore": neuropathy_pt,
            "bacterialScore": infection_pt,
            "areaScore": area_pt,
            "depthScore": depth_pt,
            "calculatedSinbad": sinbad_score,
            "woundAreaCm2": round(calculated_area_cm2, 2),
            "majorAxisCm": major_axis_cm,
            "minorAxisCm": minor_axis_cm,
            "arucoCalibration": round(pixels_per_cm, 1),
            "arucoDetected": aruco_detected,
            "areaIsUncalibrated": not aruco_detected,
            "depthIsHeuristic": True,
            "depthVisualAlert": depth_visual_alert,
            "ulcerProbabilityPercent": ulcer_prob_pct,
            "infectionRiskPercent": infection_risk_pct,
            "biofilmSignalPercent": biofilm_signal,
            "clinicalInfectionReported": clinical_infection_reported,
            "convnextConfidence": convnext_conf,
            "modelWarnings": cv_warnings,
            "tissueBreakdown": tissue_breakdown,
            "originalImage": original_image_data_url,
            "aiMaskImage": mask_image_data_url,
            "maskImage": mask_image_data_url,
            "gradcamHeatmap": gradcam_results.get("gradcam_heatmap_base64", ""),
            "gradcamOverlay": gradcam_results.get("gradcam_overlay_base64", ""),
            "gradcamHotspot": gradcam_hotspot,
            "gradcamPeakIntensity": gradcam_results.get("peak_intensity", 0.0),
            "maxDepthMm": volumetric_results.get("max_depth_mm", 0.0),
            "meanDepthMm": volumetric_results.get("mean_depth_mm", 0.0),
            "woundVolumeCm3": volumetric_results.get("wound_volume_cm3", 0.0),
            "depthClassification": volumetric_results.get("depth_classification", "Intact Epithelium"),
            "depthMapBase64": volumetric_results.get("depth_map_base64", ""),
            "crossSectionProfile": volumetric_results.get("cross_section_profile", []),
            "mesh3d": volumetric_results.get("mesh_3d", {}),
            "raw_image_base64": raw_image_b64,
            "mask_image_base64": mask_image_b64,
            "healingEstimateWeeks": healing_time,
            "triageLevel": triage_label,
            "triageColor": triage_color,
            "triageBg": triage_bg,
            "radarData": [
                {"axis": f"Site ({'Hindfoot' if is_hindfoot_bool else 'Forefoot'})", "value": 100 if site_pt else 20, "label": f"{'Hindfoot' if is_hindfoot_bool else 'Forefoot'} ({site_pt})"},
                {"axis": "Ischemia", "value": 100 if ischemia_pt else 10, "label": f"{'Reduced' if ischemia_pt else 'Intact'} ({ischemia_pt})"},
                {"axis": "Neuropathy", "value": 100 if neuropathy_pt else 10, "label": f"{'Present' if neuropathy_pt else 'Intact'} ({neuropathy_pt})"},
                {"axis": "Bacterial Load", "value": round(infection_risk_pct), "label": f"{infection_risk_pct}% ({infection_pt})"},
                {"axis": "Area (>=1cm²)", "value": 90 if area_pt else 20, "label": f"{round(calculated_area_cm2, 2)}cm² ({area_pt})"},
                {"axis": "Depth (Bone/Fascia)", "value": 100 if depth_pt else 20, "label": f"{'Deep' if depth_pt else 'Superficial'} ({depth_pt})"},
            ],
            "trajectoryData": (
                []
                if not wound_present
                else [
                    {"week": "W0 (Today)", "actual": round(calculated_area_cm2, 2), "projectedStandard": round(calculated_area_cm2, 2), "projectedMulti": round(calculated_area_cm2, 2)},
                    {"week": "W2", "projectedStandard": round(calculated_area_cm2 * (0.98 if sinbad_score >= 4 else 0.94), 2), "projectedMulti": round(calculated_area_cm2 * (0.90 if sinbad_score >= 4 else 0.80), 2)},
                    {"week": "W4", "projectedStandard": round(calculated_area_cm2 * (0.94 if sinbad_score >= 4 else 0.86), 2), "projectedMulti": round(calculated_area_cm2 * (0.80 if sinbad_score >= 4 else 0.57), 2)},
                    {"week": "W6", "projectedStandard": round(calculated_area_cm2 * (0.89 if sinbad_score >= 4 else 0.75), 2), "projectedMulti": round(calculated_area_cm2 * (0.70 if sinbad_score >= 4 else 0.36), 2)},
                    {"week": "W8", "projectedStandard": round(calculated_area_cm2 * (0.83 if sinbad_score >= 4 else 0.63), 2), "projectedMulti": round(calculated_area_cm2 * (0.60 if sinbad_score >= 4 else 0.18), 2)},
                    {"week": "W10", "projectedStandard": round(calculated_area_cm2 * (0.76 if sinbad_score >= 4 else 0.49), 2), "projectedMulti": round(calculated_area_cm2 * (0.50 if sinbad_score >= 4 else 0.08), 2)},
                    {"week": "W12", "projectedStandard": round(calculated_area_cm2 * (0.68 if sinbad_score >= 4 else 0.36), 2), "projectedMulti": round(calculated_area_cm2 * (0.40 if sinbad_score >= 4 else 0.04), 2)},
                ]
            ),
            "actionPlan": {
                "reportNumber": report_number,
                "headline": rec,
                "debridement": (
                    "No ulcer debridement indicated (intact epithelium); routine skin hydration & callus surveillance."
                    if not wound_present
                    else (
                        "Avoid aggressive sharp debridement until arterial perfusion (ABI/Doppler) is confirmed; consult vascular surgery."
                        if has_ischemia_bool
                        else (
                            "Evaluate for conservative/sharp mechanical debridement of non-viable tissue after confirming adequate perfusion (ABI > 0.7)."
                            if (sinbad_score >= 3 or necrotic_pct >= 10.0 or slough_pct >= 25.0)
                            else "Conservative peri-wound hyperkeratosis management as clinically indicated."
                        )
                    )
                ),
                "offloading": (
                    "Protective cushioned diabetic footwear & preventive insole fitting."
                    if not wound_present
                    else (
                        "Removable knee-high offloading walker / protective offloading (non-removable TCC contraindicated with active ischemia, uncontrolled infection, or deep tissue involvement per IWGDF-2023-OFF-02)."
                        if (has_ischemia_bool or infection_pt == 1 or is_deep_bool)
                        else (
                            "Consider non-removable knee-high offloading (TCC or walker) after confirming absence of ischemia and active infection."
                            if (is_high_risk or is_hindfoot_bool)
                            else "Custom pressure-relieving diabetic offloading footwear."
                        )
                    )
                ),
                "dressing": (
                    "No wound dressing indicated (intact skin)."
                    if not wound_present
                    else (
                        "Exudate-control moisture-retentive non-adherent dressing; consider antimicrobial dressing per physician discretion alongside systemic therapy for confirmed infection (IWGDF 2023)."
                        if infection_pt == 1
                        else "Moisture-retentive non-adherent dressing with secondary absorbent foam based on exudate volume."
                    )
                ),
                "consultation": (
                    "Urgent Vascular / Multidisciplinary Limb Salvage Consult within 24-48 hours."
                    if (is_high_risk or has_ischemia_bool or is_deep_bool)
                    else ("Routine podiatry wound review within 7 days." if is_moderate_risk else "Routine preventive podiatry follow-up.")
                ),
                "trajectoryIsIllustrative": True,
                "trajectoryDisclaimer": "Educational reference model only; not measured longitudinal history.",
                "volumetricMetrology": volumetric_results,
                "gradcamTelemetry": {
                    "overlay": gradcam_results.get("gradcam_overlay_base64", ""),
                    "heatmap": gradcam_results.get("gradcam_heatmap_base64", ""),
                    "hotspot": gradcam_hotspot,
                    "peakIntensity": gradcam_results.get("peak_intensity", 0.0)
                }
            }
        }

        image_path = UPLOAD_ROOT / f"{report_number}.jpg"
        pdf_path = REPORT_ROOT / f"{report_number}.pdf"
        rel_image_key = f"uploads/{report_number}.jpg"
        rel_pdf_key = f"reports/{report_number}.pdf"
        mobile_triage_category = (
            "URGENT_ATTENTION"
            if is_high_risk
            else ("ATTENTION_RECOMMENDED" if is_moderate_risk else "LOW_CONCERN")
        )
        base_url = resolve_public_base_url(request)
        pdf_sig = create_media_token(report_number, purpose="pdf", expires_minutes=120)
        img_sig = create_media_token(report_number, purpose="image", expires_minutes=120)
        signed_pdf_url = f"{base_url}/api/v1/reports/{report_number}/pdf?token={pdf_sig}"
        signed_img_url = f"{base_url}/api/v1/reports/{report_number}/image?token={img_sig}"
        pdf_payload = {
            'patient_id': patient_id,
            'patientIdentifier': patient_id,
            'assessmentId': assessment_id,
            'reportNumber': report_number,
            'locationLabel': location_label,
            'source': 'clinic_intake',
            'triageCategory': mobile_triage_category,
            'riskLevel': tier,
            'severityTier': tier,
            'triageColor': triage_color,
            'healingEstimateWeeks': healing_time,
            'healing_time': healing_time,
            'originalImage': signed_img_url,
            'pdfUrl': signed_pdf_url,
            'pdf_url': signed_pdf_url,
            'sinbadBreakdown': {
                'totalScore': sinbad_score,
                'maxPossibleScore': 6,
                'category': mobile_triage_category,
                'siteScore': site_pt,
                'ischemiaScore': ischemia_pt,
                'neuropathyScore': neuropathy_pt,
                'infectionScore': infection_pt,
                'areaScore': area_pt,
                'depthScore': depth_pt
            },
            'findings': [
                pred_label,
                f"SINBAD Score: {sinbad_score}/6 ({tier})",
                (
                    f"Clinical infection signs documented by clinician (SINBAD B=1); visual biofilm cue: {biofilm_signal}%"
                    if clinical_infection_reported
                    else (
                        f"Visual biofilm / devitalized bed signal: {biofilm_signal}% (confirm clinical infection criteria per IWGDF-2023-INF-01)"
                        if wound_present
                        else "No visual ulcer biofilm signal (0.0%)"
                    )
                ),
                (
                    f"Calculated wound area: {calculated_area_cm2:.2f} cm² ({major_axis_cm:.1f} x {minor_axis_cm:.1f} cm caliper; {'ArUco calibrated' if aruco_detected else 'uncalibrated estimate'})"
                    if wound_present
                    else "No active ulcerative skin breach (Intact healthy skin)"
                ),
                f"Estimated depth (2D visual heuristic): {volumetric_results.get('depth_classification', 'Intact Epithelium')}"
            ],
            'recommendedActions': [rec],
            'requiresSpecialistEscalation': is_high_risk,
            'generatedAt': now.isoformat(),
            'profile': {
                'name': patient_name,
                'age': parsed_age if parsed_age > 0 else None,
                'gender': patient_gender,
                'diabetesType': diabetes_type,
                'hba1c': (hba1c.strip() if hba1c and hba1c.strip() else "Not recorded"),
            },
            'aiDiagnostics': {
                'task1Classification': pred_label,
                'segmentationModel': seg_results.get('model_type', 'sota_unetplusplus'),
                'convnextConfidence': convnext_conf,
                'ulcerProbabilityPercent': ulcer_prob_pct,
                'infectionRiskPercent': infection_risk_pct,
                'biofilmSignalPercent': biofilm_signal,
                'clinicalInfectionReported': clinical_infection_reported,
                'calculatedAreaCm2': round(calculated_area_cm2, 2),
                'majorAxisCm': major_axis_cm,
                'minorAxisCm': minor_axis_cm,
                'arucoDetected': aruco_detected,
                'areaIsUncalibrated': not aruco_detected,
                'depthIsHeuristic': True,
                'pixelsPerCm': round(pixels_per_cm, 1),
                'coveragePercentage': float(seg_results.get('coverage_percentage', 0.0)) if wound_present else 0.0,
                'woundDetected': wound_present,
                'tissueBreakdown': tissue_breakdown,
                'maskImageBase64': mask_image_b64 if wound_present else '',
                'woundRoi': seg_results.get('wound_roi', {}),
                'croppedImageBase64': seg_results.get('cropped_image_base64', '') if wound_present else '',
                'croppedMaskBase64': seg_results.get('cropped_mask_base64', '') if wound_present else '',
                'volumetric': volumetric_results,
                'modelWarnings': cv_warnings,
            },
            'clinicalProtocol': {
                'recommendation': rec,
                'actionDeadline': action_deadline,
                'doctorFeedback': doctor_feedback,
                'medications': medications
            }
        }
        try:
            await run_in_threadpool(
                _save_image_and_build_pdf_sync,
                pil_image,
                image_path,
                pdf_path,
                pdf_payload,
                rel_image_key,
                rel_pdf_key,
            )
        except Exception as pdf_err:
            try:
                await run_in_threadpool(object_storage.delete_object, rel_image_key)
                await run_in_threadpool(object_storage.delete_object, rel_pdf_key)
            except Exception:
                pass
            if object_storage.backend != "local":
                raise HTTPException(
                    status_code=503,
                    detail="Clinical cloud media storage is temporarily unavailable. Please retry.",
                ) from pdf_err
            raise HTTPException(
                status_code=500,
                detail="Failed to generate clinical screening report PDF.",
            ) from pdf_err

        # Resolve mobile user & ensure operational tables BEFORE opening write transaction in AsyncSession
        from app.db.patient_db import init_patient_db
        await run_in_threadpool(init_patient_db)
        matched_user_id = linked_mobile_uid
        if matched_user_id is None:
            matched_user_id = await run_in_threadpool(resolve_mobile_user_id, patient_id, patient_name)

        # Flush SQLAlchemy chart + insert mobile_reports inside ONE AsyncSession transaction so
        # SQLite never deadlocks across connections and Postgres commits atomically.
        try:
            saved_record = await add_or_update_patient_in_db(db, patient_record, commit=False)
            await db.execute(
                sa_text(
                    """INSERT INTO mobile_reports(
                           user_id, report_number, assessment_id, patient_identifier, clinic_id,
                           generated_at, image_path, latitude, longitude, payload_json
                       ) VALUES(
                           :user_id, :report_number, :assessment_id, :patient_identifier, :clinic_id,
                           :generated_at, :image_path, :latitude, :longitude, :payload_json
                       )"""
                ),
                {
                    "user_id": matched_user_id,
                    "report_number": report_number,
                    "assessment_id": assessment_id,
                    "patient_identifier": patient_id,
                    "clinic_id": clinic_id,
                    "generated_at": now.isoformat(),
                    "image_path": rel_image_key,
                    "latitude": None,
                    "longitude": None,
                    "payload_json": json.dumps(pdf_payload),
                },
            )
            await db.commit()
            logging.getLogger("heal6.sinbad").info("Clinic intake %s linked to patient=%s, mobile_user_id=%s", report_number, patient_id, matched_user_id)
        except Exception as sync_err:
            await db.rollback()
            try:
                await run_in_threadpool(object_storage.delete_object, rel_image_key)
                await run_in_threadpool(object_storage.delete_object, rel_pdf_key)
            except Exception:
                pass
            raise HTTPException(
                status_code=500,
                detail="Failed to persist clinical screening intake atomically.",
            ) from sync_err

        await event_bus.broadcast_patient_intake(saved_record, clinic_id=clinic_id)

        if matched_user_id is not None:
            background_tasks.add_task(
                notify_patient_clinical_update_sync,
                patient_id,
                "New Screening Recorded",
                "Your recent clinic foot screening is now available in Heal6. Open the app to securely view your report.",
                {"type": "clinic_scan", "patientId": patient_id, "reportNumber": report_number},
                matched_user_id,
            )
        if is_high_risk:
            background_tasks.add_task(
                notify_clinic_critical_alert_sync,
                "High-Priority Triage Alert",
                f"A high-priority clinic screening (Case Ref {mask_patient_ref(patient_id)}) requires prompt clinician review in the Heal6 Doctor Portal.",
                "CRITICAL_TRIAGE_ALERT",
                patient_id,
            )

        await run_in_threadpool(
            record_audit_event,
            "doctor", doctor["email"], doctor["name"],
            "CLINIC_WOUND_ANALYZED", "patient", patient_id,
            {"reportNumber": report_number, "sinbadScore": sinbad_score},
            _client_ip(request),
            clinic_id,
        )
        return {
            "patient_id": patient_id,
            "report_number": report_number,
            "assessment_id": assessment_id,
            "pdf_url": signed_pdf_url,
            "sinbad_score": sinbad_score,
            "severity_tier": tier,
            "triage_label": triage_label,
            "triage_color": triage_color,
            "triage_bg": triage_bg,
            "healing_time": healing_time,
            "sinbad_breakdown": {
                "site": site_pt,
                "ischemia": ischemia_pt,
                "neuropathy": neuropathy_pt,
                "bacterial_infection": infection_pt,
                "area": area_pt,
                "depth": depth_pt
            },
            "ai_diagnostics": {
                "task1_classification": pred_label,
                "convnext_confidence": convnext_conf,
                "infection_risk_percent": infection_risk_pct,
                "biofilm_signal_percent": biofilm_signal,
                "clinical_infection_reported": clinical_infection_reported,
                "calculated_area_cm2": round(calculated_area_cm2, 2),
                "major_axis_cm": major_axis_cm,
                "minor_axis_cm": minor_axis_cm,
                "aruco_detected": aruco_detected,
                "area_is_uncalibrated": not aruco_detected,
                "depth_is_heuristic": True,
                "depth_visual_alert": depth_visual_alert,
                "segmentation_model": seg_results.get("model_type", "sota_unetplusplus"),
                "ulcer_probability_percent": ulcer_prob_pct,
                "pixels_per_cm": round(pixels_per_cm, 1),
                "tissue_breakdown": tissue_breakdown,
                "model_warnings": cv_warnings,
                "mask_image_base64": mask_image_data_url,
                "original_image_base64": original_image_data_url,
                "gradcam_heatmap_base64": gradcam_results.get("gradcam_heatmap_base64", ""),
                "gradcam_overlay_base64": gradcam_results.get("gradcam_overlay_base64", ""),
                "gradcam_hotspot": gradcam_hotspot,
                "gradcam_peak_intensity": gradcam_results.get("peak_intensity", 0.0),
                "max_depth_mm": volumetric_results.get("max_depth_mm", 0.0),
                "mean_depth_mm": volumetric_results.get("mean_depth_mm", 0.0),
                "wound_volume_cm3": volumetric_results.get("wound_volume_cm3", 0.0),
                "depth_classification": volumetric_results.get("depth_classification", "Intact Epithelium"),
                "depth_map_base64": volumetric_results.get("depth_map_base64", ""),
                "cross_section_profile": volumetric_results.get("cross_section_profile", []),
                "mesh_3d": volumetric_results.get("mesh_3d", {})
            },
            "clinical_protocol": {
                "recommendation": rec,
                "action_deadline": action_deadline,
                "doctor_feedback": doctor_feedback,
                "medications": medications
            },
            "patient_record": saved_record
        }

    except HTTPException:
        raise
    except Exception as e:
        from app.core.telemetry import capture_server_exception
        logging.getLogger("heal6.sinbad").error("Analyze wound failed: %s", e, exc_info=True)
        capture_server_exception(e, {"route": "/api/v1/sinbad/analyze-wound"})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Clinical wound analysis pipeline encountered an internal error. Please retry."
        )