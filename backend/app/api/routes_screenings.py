import asyncio
import hashlib
import hmac
import io
import json
import logging
import re
import secrets
import threading
import time as _time
import uuid
import base64
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Optional, Tuple, Dict, Any

from fastapi import APIRouter, BackgroundTasks, Body, Depends, File, Form, Header, HTTPException, Query, UploadFile, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from PIL import Image, ImageOps
import cv2
import numpy as np

from app.core.config import resolve_public_base_url, settings
from app.db.patient_db import (
    delete_walkin_report_data,
    execute,
    fetchall,
    fetchone,
    get_owned_patient_identifiers,
    profile_dict,
    record_audit_event,
)
from app.services.object_storage import (
    object_storage,
    downscale_pil_for_inference,
    make_db_thumbnail_data_url,
)
from app.services.notification_service import mask_patient_ref, notify_clinic_critical_alert_sync
from app.core.patient_auth import (
    get_current_patient_id,
    get_optional_patient_id,
    get_optional_web_patient_scope,
    _patient_session_valid_sync,
)
from app.core.rate_limit import _client_ip, rate_limiter
from app.core.upload_safety import (
    InvalidImageUploadError,
    read_upload_bounded,
    validate_and_sanitize_image_bytes,
)
from app.core.security import (
    assert_patient_identifier_claimable_sync,
    create_media_token,
    verify_media_token,
    create_web_patient_token,
    resolve_doctor_from_token,
    extract_bearer_token,
    decode_access_token,
    revoke_token_sync,
    is_token_jti_revoked_sync,
)
from app.ml_engine.inference import predict_wound
from app.ml_engine.segmentation_inference import predict_wound_mask
from app.ml_engine.calibration import (
    detect_marker_and_calculate_ratio,
    calculate_real_world_area,
    get_fallback_pixels_per_cm
)
from app.ml_engine.authenticity_engine import verify_ulcer_authenticity
from app.ml_engine.depth_metrology import compute_volumetric_depth_metrology
from app.ml_engine.explainability import generate_explainability_report
from app.services.report_service import build_pdf
from app.core.clinical_triage import validate_clinical_photo_quality, compute_sinbad_and_triage
from app.core.event_bus import event_bus
from app.core.database import AsyncSessionLocal
from app.api.routes_patients import add_or_update_patient_in_db
from app.api.routes_sinbad import _ML_PIPELINE_LOCK

router = APIRouter()
BASE_DIR = Path(__file__).resolve().parents[2]
UPLOAD_ROOT = BASE_DIR / 'storage' / 'uploads'
REPORT_ROOT = BASE_DIR / 'storage' / 'reports'
UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
REPORT_ROOT.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
_REPORT_NUMBER_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_LOOKUP_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def _generate_lookup_code() -> str:
    raw = "".join(secrets.choice(_LOOKUP_ALPHABET) for _ in range(6))
    return f"{raw[:3]}-{raw[3:]}"


def _hash_lookup_code(report_number: str, code: str) -> str:
    normalized = re.sub(r"[^A-Z0-9]", "", (code or "").upper())
    return hashlib.sha256(f"{report_number.strip().upper()}:{normalized}".encode("utf-8")).hexdigest()


class ScreeningLookupRequest(BaseModel):
    reportNumber: Optional[str] = None
    accessCode: Optional[str] = None
    report_number: Optional[str] = None
    access_code: Optional[str] = None


def apply_crop_data_to_pil(
    pil_full: Image.Image,
    crop_data: Optional[str],
    raw_width: int,
    raw_height: int,
) -> Image.Image:
    """
    Applies client reticle crop_data onto the downscaled full image while accurately
    scaling coordinates from the client's source image dimensions (or raw pre-downscale
    dimensions) into pil_full's pixel space.
    """
    if not crop_data:
        return pil_full
    try:
        cd = json.loads(crop_data) if isinstance(crop_data, str) else crop_data
        if not isinstance(cd, dict):
            return pil_full
        src_w = float(cd.get("sourceWidth") or cd.get("source_width") or raw_width or pil_full.width)
        src_h = float(cd.get("sourceHeight") or cd.get("source_height") or raw_height or pil_full.height)
        scale_x = pil_full.width / max(1.0, src_w)
        scale_y = pil_full.height / max(1.0, src_h)

        cx = max(0, int(round(float(cd.get("x", 0)) * scale_x)))
        cy = max(0, int(round(float(cd.get("y", 0)) * scale_y)))
        cw = int(round(float(cd.get("width", 0)) * scale_x))
        ch = int(round(float(cd.get("height", 0)) * scale_y))
        if cw > 20 and ch > 20:
            cx2 = min(pil_full.width, cx + cw)
            cy2 = min(pil_full.height, cy + ch)
            if cx2 - cx > 20 and cy2 - cy > 20:
                return pil_full.crop((cx, cy, cx2, cy2))
    except Exception as crop_err:
        logging.getLogger("heal6.screenings").warning("Crop telemetry skipped: %s", crop_err)
    return pil_full


def risk_from_score(
    score: int,
    wound_detected: bool = False,
    necrotic_percent: float = 0.0,
    area: float = 0.0,
    aruco_detected: bool = True,
):
    if wound_detected:
        if score >= 4 or necrotic_percent >= 30.0 or (aruco_detected and area >= 5.0):
            return 'High Risk', 'URGENT_ATTENTION'
        return 'Moderate Risk', 'ATTENTION_RECOMMENDED'
    if score >= 4:
        return 'High Risk', 'URGENT_ATTENTION'
    if score >= 2:
        return 'Moderate Risk', 'ATTENTION_RECOMMENDED'
    return 'Low Risk', 'LOW_CONCERN'


def _extract_session_jti(raw_bearer: Optional[str]) -> Optional[str]:
    if not raw_bearer:
        return None
    p = decode_access_token(raw_bearer)
    return str(p.get("jti")).strip() if (p and p.get("jti")) else None


def _run_screening_cv_sync(
    raw_bytes: bytes,
    crop_data: Optional[str],
    image_path: Path,
    has_ulcer_override: bool,
    is_deep_clinical: bool
) -> Tuple[Image.Image, Dict[str, Any]]:
    """
    Synchronous worker function executing magic-header/pixel validation, EXIF stripping,
    cropping, ArUco calibration, ConvNeXt, UNet++, Authenticity Veto, 3D Depth
    Metrology, and Grad-CAM off the event loop.
    """
    pil_raw, _ = validate_and_sanitize_image_bytes(raw_bytes, max_dim=4096, jpeg_quality=92)
    raw_w, raw_h = pil_raw.size
    pil_full = downscale_pil_for_inference(pil_raw, max_dim=1600)
    full_cv = np.array(pil_full)[:, :, ::-1].copy()
    warnings = []

    # 0. Pre-inference Image Quality & Non-Photographic Graphic Gate
    validate_clinical_photo_quality(full_cv)

    # 1. ArUco 25mm Metric Spatial Calibration on FULL uncropped frame
    # (Running after cropping strips the bedside marker and shrinks fallback px/cm!)
    try:
        pixels_per_cm, _, _ = detect_marker_and_calculate_ratio(full_cv)
    except Exception as aruco_err:
        pixels_per_cm = None
        warnings.append(f"ArUco marker detection note: {aruco_err}")

    aruco_detected = bool(pixels_per_cm and pixels_per_cm > 0)
    if not aruco_detected:
        h_full, w_full = full_cv.shape[:2]
        pixels_per_cm = get_fallback_pixels_per_cm(w_full, h_full)
        warnings.append(
            f"Uncalibrated area estimate: no 25mm ArUco marker detected (estimated scale {pixels_per_cm:.1f} px/cm)."
        )

    pil = apply_crop_data_to_pil(pil_full, crop_data, raw_w, raw_h)

    pil.save(image_path, format='JPEG', quality=90)
    open_cv = np.array(pil)[:, :, ::-1].copy()

    # 2. Thread-Safe PyTorch Classification & Segmentation (defer Grad-CAM until after Authenticity check!)
    with _ML_PIPELINE_LOCK:
        try:
            task1 = predict_wound(pil)
        except Exception as e:
            raise RuntimeError(f"AI wound screening classifier unavailable: {e}") from e

        try:
            seg = predict_wound_mask(pil)
        except Exception as e:
            raise RuntimeError(f"AI wound segmentation engine unavailable: {e}") from e

        pred_label = task1.get('prediction', 'Normal (Healthy skin)')
        if pred_label == 'Normal(Healthy skin)':
            pred_label = 'Normal (Healthy skin)'
        elif pred_label == 'Abnormal(Ulcer)':
            pred_label = 'Abnormal (Ulcer)'

        is_classified_ulcer = bool(task1.get('is_ulcer', False)) or pred_label == 'Abnormal (Ulcer)'
        ulcer_prob_val = float(task1.get('ulcer_probability', task1.get('infection_probability', 0.0)))

        # Two-stage crop-aware ConvNeXt rescue: ConvNeXt was trained on tightly cropped wound beds.
        # On an uncropped full-foot image where UNet++ localizes a coherent ROI, re-run ConvNeXt on the ROI patch.
        wound_roi = seg.get('wound_roi') or {}
        if not is_classified_ulcer and seg.get('is_wound_detected') and isinstance(wound_roi, dict) and wound_roi.get('has_focused_roi'):
            try:
                rx = max(0, int(wound_roi.get('x', 0)))
                ry = max(0, int(wound_roi.get('y', 0)))
                rw = int(wound_roi.get('width', 0))
                rh = int(wound_roi.get('height', 0))
                if rw >= 24 and rh >= 24:
                    roi_pil = pil.crop((rx, ry, min(pil.width, rx + rw), min(pil.height, ry + rh)))
                    roi_task1 = predict_wound(roi_pil)
                    roi_ulcer_prob = float(roi_task1.get('ulcer_probability', roi_task1.get('infection_probability', 0.0)))
                    if bool(roi_task1.get('is_ulcer', False)) or roi_ulcer_prob > ulcer_prob_val:
                        task1 = roi_task1
                        ulcer_prob_val = roi_ulcer_prob
                        pred_label = task1.get('prediction', 'Normal (Healthy skin)')
                        if pred_label == 'Normal(Healthy skin)':
                            pred_label = 'Normal (Healthy skin)'
                        elif pred_label == 'Abnormal(Ulcer)':
                            pred_label = 'Abnormal (Ulcer)'
                        is_classified_ulcer = bool(task1.get('is_ulcer', False)) or pred_label == 'Abnormal (Ulcer)'
                        if is_classified_ulcer:
                            warnings.append("Focused ROI ConvNeXt confirmation applied on localized ulcer bed.")
            except Exception as roi_err:
                logging.getLogger("heal6.screenings").debug("ROI ConvNeXt refinement skipped: %s", roi_err)

    conf = round(float(task1.get('confidence', 90.0)), 1)

    # 3. Authenticity Engine Gatekeeper (with real raw_mask_np & class_map passed in)
    # Never let unverified patient checkboxes bypass authenticity gates!
    try:
        is_authentic, auth_reason = verify_ulcer_authenticity(
            seg=seg,
            convnext_is_ulcer=is_classified_ulcer,
            open_cv_bgr=open_cv,
            mask_array=seg.get('raw_mask_np'),
            has_ulcer_clinical_override=False,
            class_map=seg.get('pred_classes_full_np'),
        )
    except Exception as auth_err:
        logging.getLogger("heal6.screenings").warning("Authenticity engine error: %s", auth_err)
        is_authentic, auth_reason = is_classified_ulcer, "engine_fallback"

    gradcam_results = {}
    if not is_authentic:
        warnings.append(f"[AuthenticityEngine] False-positive vetoed: {auth_reason}")
        pred_label = 'Normal (Healthy skin)'
        area = 0.0
        wound_detected = False
        seg['mask_pixel_count'] = 0
        seg['coverage_percentage'] = 0.0
        seg['is_wound_detected'] = False
        seg['mask_image_base64'] = ''
        seg['wound_roi'] = {}
        seg['cropped_image_base64'] = ''
        seg['cropped_mask_base64'] = ''
        gradcam_results = {
            "gradcam_heatmap_base64": "",
            "gradcam_overlay_base64": "",
            "peak_intensity": 0.0,
            "clinical_focus": "Intact skin (no ulcer focus detected)"
        }
        tissue_breakdown = {'intact_epithelium': 100.0, 'granulation': 0.0, 'slough': 0.0, 'necrotic': 0.0}
        volumetric_results = {
            "max_depth_mm": 0.0,
            "mean_depth_mm": 0.0,
            "wound_volume_cm3": 0.0,
            "major_axis_cm": 0.0,
            "minor_axis_cm": 0.0,
            "depth_classification": "Intact Epithelium"
        }
    else:
        calib_factor = max(float(pixels_per_cm or 0.0), 1.0)
        try:
            raw_area = (
                calculate_real_world_area(int(seg.get('mask_pixel_count', 0)), calib_factor)
                if seg.get('mask_pixel_count', 0) > 0
                else 0.0
            )
            # Preserve tiny authentic ulcers (>0) instead of rounding down to 0.00
            area = max(0.01, raw_area) if raw_area > 0 else 0.0
        except Exception:
            area = 0.0

        wound_detected = bool(seg.get('is_wound_detected', False) and area > 0)
        if wound_detected:
            with _ML_PIPELINE_LOCK:
                try:
                    gradcam_results = generate_explainability_report(
                        pil,
                        target_class_idx=0,
                        ulcer_probability=ulcer_prob_val,
                    )
                except Exception as grad_err:
                    warnings.append(f"Grad-CAM note: {grad_err}")
                    gradcam_results = {}
        else:
            gradcam_results = {
                "gradcam_heatmap_base64": "",
                "gradcam_overlay_base64": "",
                "peak_intensity": 0.0,
                "clinical_focus": "Intact skin (no ulcer focus detected)"
            }
        tissue_breakdown = seg.get('tissue_breakdown', {})
        if not wound_detected:
            area = 0.0
            tissue_breakdown = {'intact_epithelium': 100.0, 'granulation': 0.0, 'slough': 0.0, 'necrotic': 0.0}
            volumetric_results = {
                "max_depth_mm": 0.0,
                "mean_depth_mm": 0.0,
                "wound_volume_cm3": 0.0,
                "depth_classification": "Intact Epithelium"
            }
        else:
            try:
                volumetric_results = compute_volumetric_depth_metrology(
                    image=pil,
                    mask=seg.get('raw_mask_np'),
                    pixels_per_cm=float(pixels_per_cm),
                    is_deep=is_deep_clinical,
                    tissue_breakdown=tissue_breakdown
                )
            except Exception as e:
                logging.getLogger("heal6.screenings").warning("Depth metrology fallback: %s", e)
                volumetric_results = {
                    "max_depth_mm": 0.0,
                    "mean_depth_mm": 0.0,
                    "wound_volume_cm3": 0.0,
                    "depth_is_heuristic": True,
                    "depth_visual_alert": False,
                    "depth_classification": "Depth Estimate Unavailable (Confirm Clinically)"
                }

    return pil, {
        "pixels_per_cm": pixels_per_cm,
        "aruco_detected": aruco_detected,
        "task1": task1,
        "pred_label": pred_label,
        "conf": conf,
        "seg": seg,
        "area": area,
        "wound_detected": wound_detected,
        "tissue_breakdown": tissue_breakdown,
        "volumetric_results": volumetric_results,
        "gradcam_results": gradcam_results,
        "warnings": warnings
    }


_SCREENING_IDEMPOTENCY_TTL_S = 600
_IN_FLIGHT_TTL_S = 120
_IN_FLIGHT_SENTINEL = "__IN_FLIGHT__"
_SCREENING_IDEMPOTENCY_CACHE: Dict[str, Tuple[float, Any]] = {}
_SCREENING_IDEMPOTENCY_LOCK = threading.Lock()
_IDEM_REDIS_CLIENT = None
_IDEM_REDIS_RETRY_AFTER = 0.0
_IDEM_REDIS_LOCK = threading.Lock()


def _get_idem_redis():
    global _IDEM_REDIS_CLIENT, _IDEM_REDIS_RETRY_AFTER
    if not settings.REDIS_URL:
        return None
    if _time.monotonic() < _IDEM_REDIS_RETRY_AFTER:
        return None
    with _IDEM_REDIS_LOCK:
        if _IDEM_REDIS_CLIENT is None:
            try:
                import redis
                client = redis.from_url(
                    settings.REDIS_URL,
                    socket_connect_timeout=0.5,
                    socket_timeout=0.5,
                    decode_responses=True,
                )
                client.ping()
                _IDEM_REDIS_CLIENT = client
            except Exception:
                _IDEM_REDIS_CLIENT = None
                _IDEM_REDIS_RETRY_AFTER = _time.monotonic() + 30.0
        return _IDEM_REDIS_CLIENT


def _try_acquire_idempotency_sync(cache_key: str) -> Tuple[str, Optional[Dict[str, Any]]]:
    """
    Returns (state, cached_payload):
      - ('HIT', dict): completed response available immediately
      - ('ACQUIRED', None): caller owns exclusive execution slot for `cache_key`
      - ('IN_FLIGHT', None): another worker/request is currently executing this key
    """
    global _IDEM_REDIS_CLIENT, _IDEM_REDIS_RETRY_AFTER
    if not cache_key:
        return ("ACQUIRED", None)

    r_client = _get_idem_redis()
    if r_client is not None:
        r_key = f"heal6:idem:{cache_key}"
        try:
            acquired = r_client.set(r_key, _IN_FLIGHT_SENTINEL, nx=True, ex=_IN_FLIGHT_TTL_S)
            if acquired:
                return ("ACQUIRED", None)
            val = r_client.get(r_key)
            if val is None:
                # Expired right between SET NX and GET; retry once
                if r_client.set(r_key, _IN_FLIGHT_SENTINEL, nx=True, ex=_IN_FLIGHT_TTL_S):
                    return ("ACQUIRED", None)
                return ("IN_FLIGHT", None)
            if val == _IN_FLIGHT_SENTINEL:
                return ("IN_FLIGHT", None)
            try:
                parsed = json.loads(val)
                if isinstance(parsed, dict):
                    return ("HIT", parsed)
            except Exception:
                pass
            return ("IN_FLIGHT", None)
        except Exception:
            with _IDEM_REDIS_LOCK:
                _IDEM_REDIS_CLIENT = None
                _IDEM_REDIS_RETRY_AFTER = _time.monotonic() + 30.0

    now_m = _time.monotonic()
    with _SCREENING_IDEMPOTENCY_LOCK:
        stale = [k for k, (exp, _) in _SCREENING_IDEMPOTENCY_CACHE.items() if exp < now_m]
        for k in stale:
            _SCREENING_IDEMPOTENCY_CACHE.pop(k, None)
        hit = _SCREENING_IDEMPOTENCY_CACHE.get(cache_key)
        if hit and hit[0] >= now_m:
            val = hit[1]
            if val == _IN_FLIGHT_SENTINEL:
                return ("IN_FLIGHT", None)
            return ("HIT", dict(val))
        if len(_SCREENING_IDEMPOTENCY_CACHE) >= 500:
            oldest = sorted(_SCREENING_IDEMPOTENCY_CACHE.items(), key=lambda kv: kv[1][0])[:100]
            for k, _ in oldest:
                _SCREENING_IDEMPOTENCY_CACHE.pop(k, None)
        _SCREENING_IDEMPOTENCY_CACHE[cache_key] = (now_m + _IN_FLIGHT_TTL_S, _IN_FLIGHT_SENTINEL)
        return ("ACQUIRED", None)


def _store_idempotent_screening_sync(cache_key: str, payload: Dict[str, Any]) -> None:
    global _IDEM_REDIS_CLIENT, _IDEM_REDIS_RETRY_AFTER
    if not cache_key:
        return
    r_client = _get_idem_redis()
    if r_client is not None:
        try:
            r_client.setex(f"heal6:idem:{cache_key}", _SCREENING_IDEMPOTENCY_TTL_S, json.dumps(payload))
            return
        except Exception:
            with _IDEM_REDIS_LOCK:
                _IDEM_REDIS_CLIENT = None
                _IDEM_REDIS_RETRY_AFTER = _time.monotonic() + 30.0

    now_m = _time.monotonic()
    with _SCREENING_IDEMPOTENCY_LOCK:
        if len(_SCREENING_IDEMPOTENCY_CACHE) >= 500:
            oldest = sorted(_SCREENING_IDEMPOTENCY_CACHE.items(), key=lambda kv: kv[1][0])[:100]
            for k, _ in oldest:
                _SCREENING_IDEMPOTENCY_CACHE.pop(k, None)
        _SCREENING_IDEMPOTENCY_CACHE[cache_key] = (now_m + _SCREENING_IDEMPOTENCY_TTL_S, dict(payload))


def _release_idempotency_sync(cache_key: str) -> None:
    global _IDEM_REDIS_CLIENT, _IDEM_REDIS_RETRY_AFTER
    if not cache_key:
        return
    r_client = _get_idem_redis()
    if r_client is not None:
        try:
            val = r_client.get(f"heal6:idem:{cache_key}")
            if val == _IN_FLIGHT_SENTINEL:
                r_client.delete(f"heal6:idem:{cache_key}")
            return
        except Exception:
            with _IDEM_REDIS_LOCK:
                _IDEM_REDIS_CLIENT = None
                _IDEM_REDIS_RETRY_AFTER = _time.monotonic() + 30.0

    with _SCREENING_IDEMPOTENCY_LOCK:
        hit = _SCREENING_IDEMPOTENCY_CACHE.get(cache_key)
        if hit and hit[1] == _IN_FLIGHT_SENTINEL:
            _SCREENING_IDEMPOTENCY_CACHE.pop(cache_key, None)


def _get_cached_idempotent_screening(cache_key: str) -> Optional[Dict[str, Any]]:
    if not cache_key:
        return None
    r_client = _get_idem_redis()
    if r_client is not None:
        try:
            val = r_client.get(f"heal6:idem:{cache_key}")
            if val and val != _IN_FLIGHT_SENTINEL:
                parsed = json.loads(val)
                if isinstance(parsed, dict):
                    return parsed
        except Exception:
            pass
    now_m = _time.monotonic()
    with _SCREENING_IDEMPOTENCY_LOCK:
        hit = _SCREENING_IDEMPOTENCY_CACHE.get(cache_key)
        if hit and hit[0] >= now_m and isinstance(hit[1], dict):
            return dict(hit[1])
    return None


def _store_idempotent_screening(cache_key: str, payload: Dict[str, Any]) -> None:
    _store_idempotent_screening_sync(cache_key, payload)


def _compact_report_for_summary(item: Dict[str, Any]) -> Dict[str, Any]:
    """Strips heavy inline base64 masks, Grad-CAMs, and 3D meshes for lightweight 4G/5G polling."""
    out = dict(item)
    if isinstance(out.get("aiDiagnostics"), dict):
        diag = dict(out["aiDiagnostics"])
        for heavy_key in ("maskImageBase64", "croppedImageBase64", "croppedMaskBase64"):
            if heavy_key in diag:
                diag[heavy_key] = ""
        if isinstance(diag.get("volumetric"), dict):
            vol = dict(diag["volumetric"])
            vol.pop("depth_map_base64", None)
            vol.pop("mesh_3d", None)
            vol.pop("cross_section_profile", None)
            diag["volumetric"] = vol
        if isinstance(diag.get("gradcam"), dict):
            gc = dict(diag["gradcam"])
            gc.pop("gradcam_heatmap_base64", None)
            gc.pop("gradcam_overlay_base64", None)
            diag["gradcam"] = gc
        out["aiDiagnostics"] = diag
    return out


@router.post('/screenings', summary="Submit Mobile Clinical Foot Screening")
async def create_screening(
    request: Request,
    background_tasks: BackgroundTasks,
    image: UploadFile = File(..., description="High-resolution clinical wound photograph"),
    patient_identifier: str = Form("", description="Patient Identifier or MRN"),
    clinical_data: str = Form(..., description="JSON-encoded clinical observation checklist"),
    latitude: Optional[float] = Form(None),
    longitude: Optional[float] = Form(None),
    crop_data: Optional[str] = Form(None, description="Optional JSON-encoded reticle crop window {x, y, width, height}"),
    authorization: Optional[str] = Header(default=None),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    user_id: Optional[int] = Depends(get_optional_patient_id),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
):
    try:
        clinical = json.loads(clinical_data)
    except Exception:
        raise HTTPException(status_code=400, detail="clinical_data must be valid JSON")
    if not isinstance(clinical, dict):
        raise HTTPException(status_code=400, detail="clinical_data must be a JSON object")

    if not (image.content_type or '').startswith('image/'):
        raise HTTPException(status_code=400, detail="Upload a valid JPEG or PNG image")

    idem_clean = (idempotency_key or "").strip()[:96]
    idem_actor = f"u:{user_id}" if user_id is not None else (f"w:{web_scope['patient_id']}" if web_scope else f"ip:{_client_ip(request)}")
    idem_cache_key = f"{idem_actor}:{idem_clean}" if idem_clean else ""
    idem_acquired = False
    if idem_cache_key:
        state, cached_resp = await run_in_threadpool(_try_acquire_idempotency_sync, idem_cache_key)
        if state == "HIT" and cached_resp is not None:
            return cached_resp
        if state == "IN_FLIGHT":
            for _ in range(40):
                await asyncio.sleep(0.25)
                state, cached_resp = await run_in_threadpool(_try_acquire_idempotency_sync, idem_cache_key)
                if state == "HIT" and cached_resp is not None:
                    return cached_resp
                if state == "ACQUIRED":
                    break
            else:
                raise HTTPException(
                    status_code=409,
                    detail="A screening with this Idempotency-Key is currently processing. Please retry shortly.",
                    headers={"Retry-After": "3"},
                )
        idem_acquired = True

    try:
        return await _execute_create_screening_inner(
            request=request,
            background_tasks=background_tasks,
            image=image,
            patient_identifier=patient_identifier,
            clinical=clinical,
            latitude=latitude,
            longitude=longitude,
            crop_data=crop_data,
            authorization=authorization,
            user_id=user_id,
            web_scope=web_scope,
            idem_cache_key=idem_cache_key,
        )
    finally:
        if idem_acquired and idem_cache_key:
            await run_in_threadpool(_release_idempotency_sync, idem_cache_key)


async def _execute_create_screening_inner(
    *,
    request: Request,
    background_tasks: BackgroundTasks,
    image: UploadFile,
    patient_identifier: str,
    clinical: Dict[str, Any],
    latitude: Optional[float],
    longitude: Optional[float],
    crop_data: Optional[str],
    authorization: Optional[str],
    user_id: Optional[int],
    web_scope: Optional[Dict[str, Any]],
    idem_cache_key: str,
) -> Dict[str, Any]:

    raw = await read_upload_bounded(image, MAX_UPLOAD_BYTES)
    now = datetime.now(timezone.utc)
    report_number = f"H6-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    assessment_id = f"ASMT-{uuid.uuid4().hex[:10].upper()}"

    # Strict cross-patient record isolation:
    # 1. Authenticated mobile user: validate patient_identifier is not owned by another patient/walk-in/clinic record.
    # 2. Existing Patient Web session: pin strictly to the JWT's scoped patient_id (cannot pivot to another ID).
    # 3. Anonymous walk-in (no valid token): NEVER trust caller-supplied patient_identifier; mint an opaque server ID.
    if user_id is not None:
        raw_pid = str(patient_identifier or "").strip()[:64]
        should_canonicalize = not raw_pid
        if not should_canonicalize and raw_pid.upper().startswith("PAT-"):
            owned_same_pat = await run_in_threadpool(
                fetchone,
                "SELECT 1 FROM mobile_reports WHERE user_id = ? AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
                (user_id, raw_pid),
            )
            if not owned_same_pat:
                should_canonicalize = True
        if should_canonicalize:
            existing_pid_row = await run_in_threadpool(
                fetchone,
                "SELECT patient_identifier FROM mobile_reports WHERE user_id = ? AND patient_identifier IS NOT NULL AND TRIM(patient_identifier) != '' ORDER BY id DESC LIMIT 1",
                (user_id,),
            )
            if existing_pid_row and existing_pid_row["patient_identifier"]:
                patient_identifier = str(existing_pid_row["patient_identifier"]).strip()[:64]
            else:
                patient_identifier = f"PT-{user_id}"
        else:
            patient_identifier = raw_pid
        await run_in_threadpool(assert_patient_identifier_claimable_sync, user_id, patient_identifier)
    elif web_scope is not None:
        patient_identifier = str(web_scope["patient_id"]).strip()[:64]
    else:
        patient_identifier = f"PAT-{secrets.token_hex(5).upper()}"

    # Keep walk-in user_id as None so anonymous web intakes never leak into registered user #1
    effective_user_id = user_id
    safe_identifier = re.sub(r'[^\w\-]', '_', str(user_id or patient_identifier or "web_intake")).strip('_') or "web_intake"
    user_dir = UPLOAD_ROOT / safe_identifier
    user_dir.mkdir(parents=True, exist_ok=True)
    image_path = user_dir / f"{report_number}.jpg"

    symptom_flags = clinical.get('symptomFlags') or clinical.get('symptom_flags') or {}
    explicit_bacterial = clinical.get('bacterialInfection')
    explicit_neuropathy = clinical.get('neuropathy')

    if explicit_bacterial is not None:
        has_bacterial_override = str(explicit_bacterial).strip().lower() in ('present', 'yes', 'true', '1')
    elif clinical.get('has_infection') is not None:
        has_bacterial_override = clinical.get('has_infection') in (True, 'true', '1', 'yes')
    else:
        if isinstance(symptom_flags, dict):
            inf_count = sum(bool(symptom_flags.get(k)) for k in ('swelling', 'warmth', 'redness', 'pus', 'drainage', 'odor', 'pain'))
            explicit_purulence = bool(symptom_flags.get('pus') or symptom_flags.get('drainage') or symptom_flags.get('purulence'))
            has_bacterial_override = (inf_count >= 2) or explicit_purulence
        else:
            has_bacterial_override = False

    if explicit_neuropathy is not None:
        has_neuropathy_override = str(explicit_neuropathy).strip().lower() in ('loss_of_sensation', 'yes', 'true', '1', 'present')
    elif clinical.get('has_neuropathy') is not None:
        has_neuropathy_override = clinical.get('has_neuropathy') in (True, 'true', '1', 'yes')
    else:
        has_neuropathy_override = bool(isinstance(symptom_flags, dict) and (symptom_flags.get('numbness') or symptom_flags.get('tingling')))
    has_ulcer_override = (
        clinical.get('area') in ('greater_or_equal_1cm', 'greater', 'large') or
        bool(isinstance(symptom_flags, dict) and symptom_flags.get('ulcer'))
    )
    is_deep_clinical = bool(
        clinical.get('depthScore', 0) == 1 or
        clinical.get('depth') in ('deep_ulcer_or_bone', 'bone_probe', 'deep', 'bone')
    )

    try:
        _, cv_out = await run_in_threadpool(
            _run_screening_cv_sync,
            raw,
            crop_data,
            image_path,
            has_ulcer_override,
            is_deep_clinical
        )
    except InvalidImageUploadError as img_err:
        raise HTTPException(status_code=400, detail=str(img_err))
    except ValueError as qual_err:
        raise HTTPException(status_code=422, detail=str(qual_err))
    except RuntimeError as ml_err:
        raise HTTPException(status_code=503, detail=str(ml_err))
    except Exception:
        raise HTTPException(status_code=400, detail="Uploaded file is not a valid image")

    pixels_per_cm = cv_out["pixels_per_cm"]
    aruco_detected = cv_out["aruco_detected"]
    task1 = cv_out["task1"]
    pred_label = cv_out["pred_label"]
    conf = cv_out["conf"]
    seg = cv_out["seg"]
    area = cv_out["area"]
    wound_detected = cv_out["wound_detected"]
    tissue_breakdown = cv_out["tissue_breakdown"]
    volumetric_results = cv_out["volumetric_results"]
    gradcam_results = cv_out["gradcam_results"]
    warnings = cv_out["warnings"]

    necrotic_pct = float(tissue_breakdown.get('necrotic', 0.0))
    slough_pct = float(tissue_breakdown.get('slough', 0.0))
    ulcer_prob_pct = round(
        float(task1.get('ulcer_probability', task1.get('infection_probability', 0.0))) * 100.0,
        1,
    )

    # 5. Unified IWGDF SINBAD Scoring Matrix (0 - 6) & Honest Triage Guardrails
    site_val = str(clinical.get('site') or 'none').strip().lower()
    is_hindfoot_flag = site_val not in ('none', 'forefoot', '')
    has_ischemia_flag = clinical.get('ischemia') in ('reduced_or_absent', 'reduced', 'yes', True)
    location_label = str(
        clinical.get('locationLabel')
        or ('Plantar Hindfoot / Midfoot' if is_hindfoot_flag else 'Plantar Forefoot')
    ).strip()[:128]

    triage_out = compute_sinbad_and_triage(
        wound_present=wound_detected,
        is_hindfoot=is_hindfoot_flag,
        has_ischemia=has_ischemia_flag,
        has_neuropathy=has_neuropathy_override,
        has_bacterial_override=has_bacterial_override,
        is_deep_clinical=is_deep_clinical,
        area_cm2=area,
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
    score = triage_out["totalScore"]
    biofilm_signal = triage_out["biofilmSignalPercent"]
    infection_risk_percent = triage_out["infectionRiskPercent"]
    clinical_infection_reported = triage_out["clinicalInfectionReported"]
    risk = triage_out["riskLevel"]
    category = triage_out["triageCategory"]
    healing_estimate = triage_out["healingEstimateWeeks"]
    is_high_risk = triage_out["isHighRisk"]
    is_moderate_risk = triage_out["isModerateRisk"]
    depth_visual_alert = bool(volumetric_results.get('depth_visual_alert', False))
    major_axis_cm = float(volumetric_results.get('major_axis_cm', 0.0) or 0.0)
    minor_axis_cm = float(volumetric_results.get('minor_axis_cm', 0.0) or 0.0)

    if triage_out["areaUncalibratedWarning"]:
        warnings.append("No 25mm ArUco marker detected — SINBAD Area score kept at 0 pending physical ruler/caliper confirmation.")
    if triage_out["devitalizedTissueWarning"]:
        warnings.append(f"High devitalized/biofilm visual signal ({biofilm_signal:.1f}%, necrotic {necrotic_pct:.1f}%) — evaluate clinically per IWGDF-2023-INF-01.")
    if triage_out["intactInfectionWarning"]:
        warnings.append("Patient reported clinical infection symptoms despite intact visual scan — urgent in-person exam required.")

    findings = [
        pred_label,
        f"AI ulcer confidence: {conf}% (Ulcer signal: {ulcer_prob_pct}%)",
        (
            f"Clinical infection signs reported by patient (SINBAD B=1); visual biofilm/devitalized cue: {biofilm_signal}%"
            if clinical_infection_reported
            else (
                f"Visual biofilm / devitalized bed signal: {biofilm_signal}% (SINBAD Bacterial requires bedside clinical confirmation)"
                if wound_detected
                else "No visual ulcer biofilm signal (0.0%)"
            )
        ),
        (
            f"Measured wound area: {area:.2f} cm² ({major_axis_cm:.1f} x {minor_axis_cm:.1f} cm caliper; {'ArUco calibrated' if aruco_detected else 'uncalibrated — confirm physically'})"
            if wound_detected
            else "No active ulcerative skin breach (Intact healthy skin)"
        ),
        f"Estimated depth (2D visual heuristic — not hardware depth): {volumetric_results.get('max_depth_mm', 0.0)} mm ({volumetric_results.get('depth_classification', 'Intact')})",
        "ArUco 25mm marker calibrated" if aruco_detected else f"Uncalibrated area estimate — no ArUco marker detected ({pixels_per_cm:.1f} px/cm)"
    ]

    recommendation = (
        'Urgent surgical/vascular specialist escalation required within 24-48 hours.' if is_high_risk else
        'Schedule a routine podiatry clinic review within 7 days.' if is_moderate_risk else
        'Routine home monitoring and protective foot-care regimen.'
    )

    protocol = {
        'recommendation': recommendation,
        'actionDeadline': 'Within 24-48 hours' if is_high_risk else 'Within 1-2 weeks' if is_moderate_risk else 'Routine monthly review',
        'doctorFeedback': (
            'Preliminary AI screening indicates active dermal ulceration with elevated non-viable tissue features. Awaiting attending physician review and clinical correlation.'
            if (wound_detected and necrotic_pct >= 30.0) else
            'Preliminary AI screening indicates possible dermal involvement. Awaiting attending physician review, pedal pulse check, and offloading evaluation.'
            if wound_detected else
            'Preliminary AI screening did not identify an open ulcerative breach. SINBAD score reflects patient-reported systemic symptoms. Not a standalone medical diagnosis.'
        ),
        'medications': []
    }

    profile = (await run_in_threadpool(profile_dict, user_id) if user_id else {}) or {}
    if not profile.get('name') and clinical.get('name'):
        profile['name'] = str(clinical.get('name')).strip()
    if not profile.get('age') and clinical.get('age') not in (None, '', 0, '0'):
        profile['age'] = clinical.get('age')
    if not profile.get('gender') and clinical.get('gender'):
        profile['gender'] = str(clinical.get('gender')).strip()
    if not profile.get('diabetesType') and clinical.get('diabetesType'):
        profile['diabetesType'] = str(clinical.get('diabetesType')).strip()
    if not profile.get('hba1c') and clinical.get('hba1c'):
        profile['hba1c'] = str(clinical.get('hba1c')).strip()
    if not profile.get('phone') and clinical.get('phone'):
        profile['phone'] = str(clinical.get('phone')).strip()

    payload = {
        'patient_id': patient_identifier,
        'patientIdentifier': patient_identifier,
        'assessmentId': assessment_id,
        'reportNumber': report_number,
        'locationLabel': location_label,
        'triageCategory': category,
        'riskLevel': risk,
        'severityTier': risk,
        'triageColor': triage_out["triageColor"],
        'healingEstimateWeeks': healing_estimate,
        'healing_time': healing_estimate,
        'sinbadBreakdown': {
            'totalScore': score,
            'maxPossibleScore': 6,
            'category': category,
            'siteScore': site_pt,
            'ischemiaScore': ischemia_pt,
            'neuropathyScore': neuropathy_pt,
            'infectionScore': infection_pt,
            'areaScore': area_pt,
            'depthScore': depth_pt
        },
        'findings': findings,
        'recommendedActions': [recommendation],
        'requiresSpecialistEscalation': is_high_risk,
        'generatedAt': now.isoformat(),
        'profile': profile,
        'aiDiagnostics': {
            'task1Classification': pred_label,
            'segmentationModel': seg.get('model_type', 'sota_unetplusplus'),
            'convnextConfidence': conf,
            'infectionRiskPercent': infection_risk_percent,
            'biofilmSignalPercent': biofilm_signal,
            'clinicalInfectionReported': clinical_infection_reported,
            'ulcerProbabilityPercent': ulcer_prob_pct,
            'calculatedAreaCm2': round(area, 2),
            'majorAxisCm': major_axis_cm,
            'minorAxisCm': minor_axis_cm,
            'arucoDetected': aruco_detected,
            'areaIsUncalibrated': not aruco_detected,
            'depthIsHeuristic': True,
            'depthVisualAlert': depth_visual_alert,
            'pixelsPerCm': round(float(pixels_per_cm), 1),
            'coveragePercentage': float(seg.get('coverage_percentage', 0.0)) if wound_detected else 0.0,
            'woundDetected': wound_detected,
            'tissueBreakdown': tissue_breakdown,
            'maskImageBase64': seg.get('mask_image_base64', '') if wound_detected else '',
            'woundRoi': seg.get('wound_roi', {}),
            'croppedImageBase64': seg.get('cropped_image_base64', '') if wound_detected else '',
            'croppedMaskBase64': seg.get('cropped_mask_base64', '') if wound_detected else '',
            'volumetric': volumetric_results,
            'gradcam': gradcam_results,
            'modelWarnings': warnings
        },
        'clinicalProtocol': protocol,
        'location': {'latitude': latitude, 'longitude': longitude}
    }

    # 6. Generate Clinical PDF Report & Persist Media to Portable Object Storage
    pdf_path = REPORT_ROOT / f"{report_number}.pdf"
    rel_image_key = f"uploads/{safe_identifier}/{report_number}.jpg"
    rel_pdf_key = f"reports/{report_number}.pdf"
    img_stored = False
    pdf_stored = False
    mobile_report_inserted = False
    try:
        try:
            img_bytes = await run_in_threadpool(image_path.read_bytes) if image_path.exists() else raw
            rel_image_key = await run_in_threadpool(object_storage.put_bytes, rel_image_key, img_bytes, "image/jpeg")
            img_stored = True
        except Exception as img_store_err:
            if object_storage.backend != "local":
                raise HTTPException(
                    status_code=503,
                    detail="Clinical cloud media storage is temporarily unavailable. Please retry.",
                ) from img_store_err
            raise HTTPException(status_code=500, detail="Failed to store wound scan image.") from img_store_err

        try:
            await run_in_threadpool(build_pdf, str(pdf_path), payload, str(image_path))
            if not pdf_path.exists():
                raise RuntimeError("PDF builder produced no output file")
            pdf_bytes = await run_in_threadpool(pdf_path.read_bytes)
            await run_in_threadpool(object_storage.put_bytes, rel_pdf_key, pdf_bytes, "application/pdf")
            pdf_stored = True
        except HTTPException:
            raise
        except Exception as pdf_err:
            try:
                await run_in_threadpool(object_storage.delete_object, rel_image_key)
            except Exception:
                pass
            if object_storage.backend != "local":
                raise HTTPException(
                    status_code=503,
                    detail="Clinical cloud report storage is temporarily unavailable. Please retry.",
                ) from pdf_err
            raise HTTPException(
                status_code=500,
                detail="Failed to generate clinical PDF screening report.",
            ) from pdf_err

        base_url = resolve_public_base_url(request)
        if effective_user_id is None:
            # Scoped session token + human-friendly 6-char recovery access code so Patient Web users
            # can close Safari/Chrome and return days later to view their report, doctor review, & appointments.
            web_tok = create_web_patient_token(patient_identifier)
            session_jti = _extract_session_jti(web_tok)
            payload['sessionToken'] = web_tok
            lookup_code = _generate_lookup_code()
            access_code_hash = _hash_lookup_code(report_number, lookup_code)
            payload['lookupCode'] = lookup_code
        else:
            session_jti = _extract_session_jti(extract_bearer_token(authorization))
            access_code_hash = None

        pdf_sig = create_media_token(
            report_number,
            purpose="pdf",
            expires_minutes=120,
            session_jti=session_jti,
            owner_user_id=effective_user_id,
        )
        img_sig = create_media_token(
            report_number,
            purpose="image",
            expires_minutes=120,
            session_jti=session_jti,
            owner_user_id=effective_user_id,
        )
        payload['patient_id'] = patient_identifier
        payload['patientIdentifier'] = patient_identifier
        payload['pdfUrl'] = f"{base_url}/api/v1/reports/{report_number}/pdf?token={pdf_sig}"
        payload['pdf_url'] = payload['pdfUrl']
        payload['originalImage'] = f"{base_url}/api/v1/reports/{report_number}/image?token={img_sig}"

        # 7. Store compact report record in unified DB (portable relative image key + persisted consent timestamp)
        consent_accepted_flag = bool(clinical.get('consentAccepted') or clinical.get('consent_accepted'))
        consent_version = str(clinical.get('consentVersion') or clinical.get('consent_version') or ('2026-12-v1' if consent_accepted_flag else '')).strip()[:64]
        consent_accepted_at = now.isoformat() if consent_accepted_flag else ''

        db_payload = json.loads(json.dumps(payload))
        db_payload.pop('sessionToken', None)
        db_payload.pop('lookupCode', None)
        if consent_accepted_at:
            db_payload['consentAcceptedAt'] = consent_accepted_at
            db_payload['consentVersion'] = consent_version

        def _resolve_patient_clinic() -> str:
            try:
                p_row = fetchone(
                    "SELECT clinic_id FROM patients WHERE LOWER(TRIM(id)) = LOWER(TRIM(?)) LIMIT 1",
                    (patient_identifier,),
                )
                if p_row and p_row["clinic_id"]:
                    return str(p_row["clinic_id"]).strip()[:64] or "default-clinic"
            except Exception:
                pass
            try:
                r_row = fetchone(
                    "SELECT clinic_id FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND clinic_id IS NOT NULL AND clinic_id != '' ORDER BY id DESC LIMIT 1",
                    (patient_identifier,),
                )
                if r_row and r_row["clinic_id"]:
                    return str(r_row["clinic_id"]).strip()[:64] or "default-clinic"
            except Exception:
                pass
            if effective_user_id is not None:
                try:
                    ru_row = fetchone(
                        "SELECT clinic_id FROM mobile_reports WHERE user_id = ? AND clinic_id IS NOT NULL AND clinic_id != '' ORDER BY id DESC LIMIT 1",
                        (effective_user_id,),
                    )
                    if ru_row and ru_row["clinic_id"]:
                        return str(ru_row["clinic_id"]).strip()[:64] or "default-clinic"
                except Exception:
                    pass
            return "default-clinic"

        patient_clinic_id = await run_in_threadpool(_resolve_patient_clinic)
        try:
            await run_in_threadpool(
                execute,
                '''INSERT INTO mobile_reports(user_id, report_number, assessment_id, patient_identifier, clinic_id,
                                             generated_at, image_path, latitude, longitude, access_code_hash,
                                             consent_accepted_at, consent_version, payload_json)
                   VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                (effective_user_id, report_number, assessment_id, patient_identifier, patient_clinic_id,
                 now.isoformat(), rel_image_key, latitude, longitude, access_code_hash,
                 consent_accepted_at, consent_version, json.dumps(db_payload))
            )
            mobile_report_inserted = True
        except Exception:
            if img_stored:
                await run_in_threadpool(object_storage.delete_object, rel_image_key)
            if pdf_stored:
                await run_in_threadpool(object_storage.delete_object, rel_pdf_key)
            raise HTTPException(
                status_code=500,
                detail="Failed to persist clinical screening report."
            )
        if consent_accepted_at and effective_user_id is None:
            await run_in_threadpool(
                record_audit_event,
                "web_patient", patient_identifier, str(clinical.get("name") or ""),
                "WALKIN_CONSENT_ACCEPTED", "consent", report_number,
                {"version": consent_version}, _client_ip(request),
                patient_clinic_id,
            )

        # 8. Real-time Hospital Doctor Queue Ingestion & Event Bus Broadcast
        try:
            # Store compact 640px JPEG thumbnail (~25-45 KB instead of 4.2 MB raw camera photo!) in DB row;
            # full-resolution scan remains accessible in Object Storage under `rel_image_key`.
            def _build_compact_thumb() -> str:
                with Image.open(image_path) as im:
                    return make_db_thumbnail_data_url(im, max_dim=640, quality=74)

            orig_img_data_url = await run_in_threadpool(_build_compact_thumb) if image_path.exists() else f"data:image/jpeg;base64,{base64.b64encode(raw).decode('utf-8')}"
            mask_b64 = seg.get('mask_image_base64', '')
            mask_data_url = f"data:image/png;base64,{mask_b64}" if mask_b64 and not mask_b64.startswith("data:") else mask_b64

            patient_name = clinical.get('name') or profile.get('name') or f"Patient {patient_identifier}"
            raw_age_val = clinical.get('age') if clinical.get('age') not in (None, '') else profile.get('age')
            try:
                parsed_age_num = int(str(raw_age_val).strip()) if raw_age_val not in (None, '') else 0
                patient_age = parsed_age_num if 1 <= parsed_age_num <= 120 else 0
            except Exception:
                patient_age = 0
            patient_gender = clinical.get('gender') or profile.get('gender') or "Unknown"
            patient_diabetes = clinical.get('diabetesType') or profile.get('diabetesType') or "Not recorded"
            patient_hba1c = clinical.get('hba1c') or profile.get('hba1c') or "Not recorded"

            gradcam_hotspot = gradcam_results.get("hotspot_coordinates") or {
                "x": gradcam_results.get("hotspot_x", 210),
                "y": gradcam_results.get("hotspot_y", 150),
                "normalized_x": gradcam_results.get("normalized_x", 0.525),
                "normalized_y": gradcam_results.get("normalized_y", 0.5)
            }

            patient_record_dict = {
                "id": patient_identifier,
                "clinicId": patient_clinic_id,
                "assessmentId": assessment_id,
                "reportNumber": report_number,
                "name": str(patient_name).strip()[:128],
                "age": patient_age,
                "gender": str(patient_gender).strip()[:32],
                "diabetesType": str(patient_diabetes).strip()[:128],
                "hba1c": str(patient_hba1c).strip()[:32],
                "locationLabel": location_label,
                "siteScore": site_pt,
                "ischemiaScore": ischemia_pt,
                "neuropathyScore": neuropathy_pt,
                "bacterialScore": infection_pt,
                "areaScore": area_pt,
                "depthScore": depth_pt,
                "calculatedSinbad": score,
                "triageCategory": category,
                "triageStatus": category,
                "triageLevel": triage_out["triageLevel"],
                "triageColor": triage_out["triageColor"],
                "triageBg": triage_out["triageBg"],
                "woundAreaCm2": round(area, 2),
                "majorAxisCm": major_axis_cm,
                "minorAxisCm": minor_axis_cm,
                "arucoCalibration": round(float(pixels_per_cm), 1),
                "arucoDetected": aruco_detected,
                "areaIsUncalibrated": not aruco_detected,
                "infectionRiskPercent": infection_risk_percent,
                "biofilmSignalPercent": biofilm_signal,
                "clinicalInfectionReported": clinical_infection_reported,
                "convnextConfidence": conf,
                "tissueBreakdown": tissue_breakdown,
                "originalImage": orig_img_data_url,
                "aiMaskImage": mask_data_url,
                "maskImage": mask_data_url,
                "croppedImage": f"data:image/jpeg;base64,{seg.get('cropped_image_base64', '')}" if seg.get('cropped_image_base64') else orig_img_data_url,
                "croppedMaskImage": f"data:image/png;base64,{seg.get('cropped_mask_base64', '')}" if seg.get('cropped_mask_base64') else mask_data_url,
                "woundRoi": seg.get('wound_roi', {}),
                "healingEstimateWeeks": healing_estimate,
                "generatedAt": now.isoformat(),
                "status": "Awaiting Doctor Review",
                "findings": findings,
                "radarData": [
                    {"axis": f"Site ({'Hindfoot' if site_pt else 'Forefoot'})", "value": 100 if site_pt else 20, "label": f"{'Hindfoot' if site_pt else 'Forefoot'} ({site_pt})"},
                    {"axis": "Ischemia", "value": 100 if ischemia_pt else 10, "label": f"{'Reduced' if ischemia_pt else 'Intact'} ({ischemia_pt})"},
                    {"axis": "Neuropathy", "value": 100 if neuropathy_pt else 10, "label": f"{'Present' if neuropathy_pt else 'Intact'} ({neuropathy_pt})"},
                    {"axis": "Bacterial Load", "value": round(infection_risk_percent), "label": f"{infection_risk_percent}% ({infection_pt})"},
                    {"axis": "Area (>=1cm²)", "value": 90 if area_pt else 20, "label": f"{round(area, 2)}cm² ({area_pt})"},
                    {"axis": "Depth (Bone/Fascia)", "value": 100 if depth_pt else 20, "label": f"{'Deep' if depth_pt else 'Superficial'} ({depth_pt})"},
                ],
                "trajectoryData": (
                    []
                    if not wound_detected
                    else [
                        {"week": "W0 (Today)", "actual": round(area, 2), "projectedStandard": round(area, 2), "projectedMulti": round(area, 2)},
                        {"week": "W2", "projectedStandard": round(area * (0.98 if is_high_risk else 0.94), 2), "projectedMulti": round(area * (0.90 if is_high_risk else 0.80), 2)},
                        {"week": "W4", "projectedStandard": round(area * (0.94 if is_high_risk else 0.86), 2), "projectedMulti": round(area * (0.80 if is_high_risk else 0.57), 2)},
                        {"week": "W6", "projectedStandard": round(area * (0.89 if is_high_risk else 0.75), 2), "projectedMulti": round(area * (0.70 if is_high_risk else 0.36), 2)},
                        {"week": "W8", "projectedStandard": round(area * (0.83 if is_high_risk else 0.63), 2), "projectedMulti": round(area * (0.60 if is_high_risk else 0.18), 2)},
                        {"week": "W10", "projectedStandard": round(area * (0.76 if is_high_risk else 0.49), 2), "projectedMulti": round(area * (0.50 if is_high_risk else 0.08), 2)},
                        {"week": "W12", "projectedStandard": round(area * (0.68 if is_high_risk else 0.36), 2), "projectedMulti": round(area * (0.40 if is_high_risk else 0.04), 2)},
                    ]
                ),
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
                "actionPlan": {
                    "reportNumber": report_number,
                    "headline": recommendation,
                    "protocol": protocol,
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
            async with AsyncSessionLocal() as session:
                saved_record = await add_or_update_patient_in_db(session, patient_record_dict)
        except Exception:
            # Compensating rollback: keep mobile_reports, object storage, and hospital triage queue strictly consistent
            if mobile_report_inserted:
                try:
                    await run_in_threadpool(execute, "DELETE FROM mobile_reports WHERE report_number = ?", (report_number,))
                except Exception:
                    pass
            if img_stored:
                try:
                    await run_in_threadpool(object_storage.delete_object, rel_image_key)
                except Exception:
                    pass
            if pdf_stored:
                try:
                    await run_in_threadpool(object_storage.delete_object, rel_pdf_key)
                except Exception:
                    pass
            raise HTTPException(
                status_code=500,
                detail="Failed to ingest screening into hospital triage queue."
            )

        try:
            await event_bus.broadcast_patient_intake(saved_record, clinic_id=patient_clinic_id)
            logging.getLogger("heal6.screenings").info(
                "Broadcasted PATIENT_INTAKE_PROCESSED for %s (clinic=%s, new=%s)",
                saved_record.get('id'), patient_clinic_id, saved_record.get('isNewPatient'),
            )
        except Exception as bus_err:
            logging.getLogger("heal6.screenings").warning("Live doctor sync notice: %s", bus_err)
            payload["liveBroadcastWarning"] = True

        if score >= 4 or is_high_risk:
            background_tasks.add_task(
                notify_clinic_critical_alert_sync,
                "High-Priority Patient Screening Alert",
                f"A high-priority patient screening (Case Ref {mask_patient_ref(patient_identifier)}) requires prompt clinician review in the Heal6 Doctor Portal.",
                "CRITICAL_TRIAGE_ALERT",
                patient_identifier,
            )

        if idem_cache_key:
            await run_in_threadpool(_store_idempotent_screening_sync, idem_cache_key, payload)
        return payload
    finally:
        # Clean up temporary local files in non-local cloud storage mode so container disks never fill up
        if object_storage.backend != "local":
            try:
                if image_path.exists():
                    image_path.unlink(missing_ok=True)
                if pdf_path.exists():
                    pdf_path.unlink(missing_ok=True)
            except Exception:
                pass


@router.post('/screenings/lookup', summary="Recover Walk-In Screening Report & Re-Issue Session via Report Number + Access Code")
async def lookup_walkin_screening(body: ScreeningLookupRequest, request: Request):
    rep_num = (body.reportNumber or body.report_number or "").strip().upper()
    code_raw = (body.accessCode or body.access_code or "").strip()
    if not _REPORT_NUMBER_RE.match(rep_num) or len(re.sub(r"[^A-Za-z0-9]", "", code_raw)) < 6:
        raise HTTPException(status_code=400, detail="Enter a valid Report Number (e.g. H6-20261128-XXXXXX) and 6-character Access Code.")

    row = await run_in_threadpool(
        fetchone,
        "SELECT report_number, patient_identifier, clinic_id, access_code_hash, payload_json FROM mobile_reports WHERE UPPER(report_number) = ? LIMIT 1",
        (rep_num,),
    )
    if not row or not row["access_code_hash"]:
        raise HTTPException(status_code=404, detail="Report not found or access code does not match.")

    is_locked, lock_retry = await rate_limiter.is_limited_async(f"lookup_rep_fail:{row['report_number']}", 8, 900)
    if is_locked:
        raise HTTPException(
            status_code=429,
            detail="Too many incorrect access code attempts for this report. Please wait 15 minutes and try again.",
            headers={"Retry-After": str(lock_retry)},
        )

    expected_hash = _hash_lookup_code(row["report_number"], code_raw)
    if not hmac.compare_digest(expected_hash, str(row["access_code_hash"])):
        rl_ok, rl_retry = await rate_limiter.check_async(f"lookup_rep_fail:{row['report_number']}", 8, 900)
        if not rl_ok:
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect access code attempts for this report. Please wait 15 minutes and try again.",
                headers={"Retry-After": str(rl_retry)},
            )
        raise HTTPException(status_code=403, detail="Invalid access code for this report.")

    pid = str(row["patient_identifier"]).strip()
    report_number = str(row["report_number"]).strip()
    item = json.loads(row["payload_json"] or "{}")

    base_url = resolve_public_base_url(request)
    new_session_tok = create_web_patient_token(pid, expires_hours=24)
    session_jti = _extract_session_jti(new_session_tok)
    pdf_sig = create_media_token(report_number, purpose="pdf", expires_minutes=120, session_jti=session_jti)
    img_sig = create_media_token(report_number, purpose="image", expires_minutes=120, session_jti=session_jti)
    item["patient_id"] = pid
    item["patientIdentifier"] = pid
    item["reportNumber"] = report_number
    item["pdfUrl"] = f"{base_url}/api/v1/reports/{report_number}/pdf?token={pdf_sig}"
    item["pdf_url"] = item["pdfUrl"]
    item["originalImage"] = f"{base_url}/api/v1/reports/{report_number}/image?token={img_sig}"
    item["sessionToken"] = new_session_tok

    rep_clinic = str(row["clinic_id"] if "clinic_id" in row.keys() else "default-clinic").strip() or "default-clinic"
    await run_in_threadpool(
        record_audit_event,
        "web_patient", pid, "",
        "WALKIN_REPORT_RECOVERED", "report", report_number, {},
        _client_ip(request),
        rep_clinic,
    )
    return item


class WalkinDeleteRequest(BaseModel):
    accessCode: Optional[str] = None
    access_code: Optional[str] = None


@router.delete('/screenings/walkin/{report_number}', summary="Permanently Delete Walk-In Patient Screening PHI")
async def delete_walkin_screening(
    report_number: str,
    request: Request,
    access_code: Optional[str] = Query(default=None),
    body: Optional[WalkinDeleteRequest] = Body(default=None),
    authorization: Optional[str] = Header(default=None),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
):
    """
    Allows walk-in Patient Web users to permanently erase their screening report, wound photo,
    generated PDF, clinician review records, and unlinked walk-in clinical chart.
    Authorized via EITHER:
      - scoped `web_patient` Bearer token for that patient_identifier, OR
      - the 6-character walk-in `accessCode` issued when the scan was submitted.
    """
    rep_clean = (report_number or "").strip().upper()
    if not _REPORT_NUMBER_RE.match(rep_clean):
        raise HTTPException(status_code=400, detail="Invalid report number format.")

    row = await run_in_threadpool(
        fetchone,
        "SELECT report_number, user_id, patient_identifier, clinic_id, access_code_hash FROM mobile_reports WHERE UPPER(report_number) = ? LIMIT 1",
        (rep_clean,),
    )
    if not row:
        raise HTTPException(status_code=404, detail="Screening report not found.")
    if row["user_id"] is not None:
        raise HTTPException(
            status_code=403,
            detail="This report belongs to a registered mobile account. Please sign in and use Delete Account.",
        )

    pid = str(row["patient_identifier"] or "").strip()
    rep_clinic = str(row["clinic_id"] if "clinic_id" in row.keys() else "default-clinic").strip() or "default-clinic"
    authorized = False
    if web_scope and str(web_scope.get("patient_id") or "").strip().lower() == pid.lower():
        authorized = True

    supplied_code = (
        access_code
        or (body.accessCode if body else None)
        or (body.access_code if body else None)
        or ""
    ).strip()
    if not authorized and supplied_code and row["access_code_hash"]:
        is_locked, lock_retry = await rate_limiter.is_limited_async(f"lookup_rep_fail:{row['report_number']}", 8, 900)
        if is_locked:
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect access code attempts for this report. Please wait 15 minutes and try again.",
                headers={"Retry-After": str(lock_retry)},
            )
        expected_hash = _hash_lookup_code(row["report_number"], supplied_code)
        if hmac.compare_digest(expected_hash, str(row["access_code_hash"])):
            authorized = True
        else:
            rl_ok, rl_retry = await rate_limiter.check_async(f"lookup_rep_fail:{row['report_number']}", 8, 900)
            if not rl_ok:
                raise HTTPException(
                    status_code=429,
                    detail="Too many incorrect access code attempts for this report. Please wait 15 minutes and try again.",
                    headers={"Retry-After": str(rl_retry)},
                )

    if not authorized:
        raise HTTPException(
            status_code=403,
            detail="Provide either your active walk-in session or the valid 6-character Access Code to delete this report.",
        )

    extra_storage_keys = []
    if pid:
        from sqlalchemy import select as sa_select, func as sa_func
        from app.db.models.assessment import WoundAssessment as OrmAssessment
        from app.db.models.reverify import ReverificationRequest
        try:
            async with AsyncSessionLocal() as session:
                asmt_res = await session.execute(
                    sa_select(OrmAssessment).where(sa_func.lower(OrmAssessment.patient_id) == pid.lower())
                )
                for asmt_row in asmt_res.scalars().all():
                    ap = asmt_row.action_plan if isinstance(asmt_row.action_plan, dict) else {}
                    for entry in (ap.get("reverifyPhotos") or []):
                        if isinstance(entry, dict) and entry.get("storageKey"):
                            extra_storage_keys.append(str(entry["storageKey"]))
                req_res = await session.execute(
                    sa_select(ReverificationRequest).where(sa_func.lower(ReverificationRequest.patient_id) == pid.lower())
                )
                for req_row in req_res.scalars().all():
                    try:
                        photos = json.loads(getattr(req_row, "extra_photos_json", "") or "[]")
                        if isinstance(photos, list):
                            for entry in photos:
                                if isinstance(entry, dict) and entry.get("storageKey"):
                                    extra_storage_keys.append(str(entry["storageKey"]))
                    except Exception:
                        pass
        except Exception:
            pass

    summary = await run_in_threadpool(delete_walkin_report_data, row["report_number"], extra_storage_keys)
    deleted_charts = 0
    if pid:
        from sqlalchemy import select as sa_select, func as sa_func
        from app.db.models.patient import Patient as OrmPatient
        from app.db.models.assessment import WoundAssessment as OrmAssessment
        try:
            async with AsyncSessionLocal() as session:
                if summary.get("deleteClinicalChart"):
                    res = await session.execute(sa_select(OrmPatient).where(sa_func.lower(sa_func.trim(OrmPatient.id)) == pid.lower()))
                    for pat_obj in res.scalars().all():
                        await session.delete(pat_obj)
                        deleted_charts += 1
                else:
                    # Multi-report walk-in deleted a single scan: remove ONLY that scan's WoundAssessment PHI row
                    del_asmt_id = str(summary.get("assessmentId") or "").strip().lower()
                    asmt_res = await session.execute(
                        sa_select(OrmAssessment).where(
                            sa_func.lower(sa_func.trim(OrmAssessment.patient_id)) == pid.lower()
                        )
                    )
                    for a_obj in asmt_res.scalars().all():
                        ap_rep = str((a_obj.action_plan or {}).get("reportNumber") or "").strip().upper() if isinstance(a_obj.action_plan, dict) else ""
                        if (del_asmt_id and str(a_obj.id or "").strip().lower() == del_asmt_id) or (ap_rep == str(row["report_number"]).strip().upper()):
                            await session.delete(a_obj)
                            deleted_charts += 1
                await session.commit()
        except Exception as sa_err:
            logging.getLogger("heal6.screenings").warning("Walk-in clinical chart cleanup notice: %s", sa_err)

    if summary.get("deleteClinicalChart"):
        try:
            await event_bus.broadcast_patient_deleted([pid], clinic_id=rep_clinic)
        except Exception:
            pass
        token = extract_bearer_token(authorization)
        if token and web_scope:
            await run_in_threadpool(revoke_token_sync, token, "web_patient", pid)

    await run_in_threadpool(
        record_audit_event,
        "web_patient", pid, "",
        "WALKIN_PHI_DELETED", "report", row["report_number"],
        {"deletedFiles": summary.get("deletedFiles", 0), "deletedClinicalCharts": deleted_charts},
        _client_ip(request),
        rep_clinic,
    )
    return {
        "success": True,
        "deleted": True,
        "reportNumber": row["report_number"],
        "deletedFiles": summary.get("deletedFiles", 0),
        "deletedAppointments": summary.get("deletedAppointments", 0),
        "deletedClinicalCharts": deleted_charts,
    }


@router.get('/reports', summary="List Screening Reports for Current Patient")
async def list_reports(
    request: Request,
    summary: bool = Query(default=False, description="When true, omits heavy inline base64 masks/meshes for lightweight 4G/5G polling"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    if_none_match: Optional[str] = Header(default=None, alias="If-None-Match"),
    authorization: Optional[str] = Header(default=None),
    user_id: int = Depends(get_current_patient_id),
):
    rows = await run_in_threadpool(
        fetchall,
        'SELECT id, report_number, payload_json FROM mobile_reports WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
        (user_id, limit, offset)
    )
    rev_row = await run_in_threadpool(
        fetchone,
        """
        SELECT COALESCE(MAX(id), 0) AS max_rev
        FROM doctor_reviews
        WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?))
           OR report_number IN (SELECT report_number FROM mobile_reports WHERE user_id = ?)
        """,
        (f"PT-{user_id}", user_id),
    )
    max_rev_id = int(rev_row["max_rev"]) if rev_row and rev_row["max_rev"] is not None else 0

    session_jti = _extract_session_jti(extract_bearer_token(authorization)) or ""
    hasher = hashlib.sha256()
    hasher.update(f"u={user_id}:s={int(summary)}:l={limit}:o={offset}:r={max_rev_id}:jti={session_jti}:t={int(_time.time() // 1800)}".encode("utf-8"))
    for r in rows:
        hasher.update(str(r["id"]).encode("utf-8"))
        hasher.update((r["report_number"] or "").encode("utf-8"))
        hasher.update(hashlib.sha1((r["payload_json"] or "").encode("utf-8")).digest())
    etag = f'W/"{hasher.hexdigest()[:24]}"'

    if if_none_match and if_none_match.strip() == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-store, private"})

    base_url = resolve_public_base_url(request)
    results = []
    for r in rows:
        item = json.loads(r['payload_json'])
        if summary:
            item = _compact_report_for_summary(item)
        rep_num = r['report_number'] or item.get('reportNumber')
        if item.get('triageCategory') == 'MODERATE_CONCERN':
            item['triageCategory'] = 'ATTENTION_RECOMMENDED'
        if rep_num:
            img_sig = create_media_token(
                rep_num, purpose="image", expires_minutes=120, session_jti=session_jti, owner_user_id=user_id
            )
            pdf_sig = create_media_token(
                rep_num, purpose="pdf", expires_minutes=120, session_jti=session_jti, owner_user_id=user_id
            )
            orig_img = item.get('originalImage') or ''
            if not orig_img or orig_img.startswith('/api/') or '/api/v1/reports/' in orig_img:
                item['originalImage'] = f"{base_url}/api/v1/reports/{rep_num}/image?token={img_sig}"
            item['pdfUrl'] = f"{base_url}/api/v1/reports/{rep_num}/pdf?token={pdf_sig}"
            item['pdf_url'] = item['pdfUrl']
        results.append(item)
    return JSONResponse(content=results, headers={"ETag": etag, "Cache-Control": "no-store, private"})


@router.get('/reports/{report_number}', summary="Fetch Full Single Screening Report Payload on Demand")
async def get_single_report(
    report_number: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    if not _REPORT_NUMBER_RE.match(report_number or ""):
        raise HTTPException(status_code=400, detail="Invalid report identifier format.")
    await _authorize_report_artifact(report_number, "image", None, authorization)
    row = await run_in_threadpool(
        fetchone,
        'SELECT user_id, report_number, payload_json FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
        (report_number,)
    )
    if not row:
        raise HTTPException(status_code=404, detail="Screening report not found.")
    item = json.loads(row['payload_json'] or '{}')
    rep_num = row['report_number'] or report_number
    if item.get('triageCategory') == 'MODERATE_CONCERN':
        item['triageCategory'] = 'ATTENTION_RECOMMENDED'
    base_url = resolve_public_base_url(request)
    session_jti = _extract_session_jti(extract_bearer_token(authorization))
    owner_uid = int(row['user_id']) if row['user_id'] is not None else None
    img_sig = create_media_token(
        rep_num, purpose="image", expires_minutes=120, session_jti=session_jti, owner_user_id=owner_uid
    )
    pdf_sig = create_media_token(
        rep_num, purpose="pdf", expires_minutes=120, session_jti=session_jti, owner_user_id=owner_uid
    )
    orig_img = item.get('originalImage') or ''
    if not orig_img or orig_img.startswith('/api/') or '/api/v1/reports/' in orig_img:
        item['originalImage'] = f"{base_url}/api/v1/reports/{rep_num}/image?token={img_sig}"
    item['pdfUrl'] = f"{base_url}/api/v1/reports/{rep_num}/pdf?token={pdf_sig}"
    item['pdf_url'] = item['pdfUrl']
    return JSONResponse(content=item, headers={"Cache-Control": "no-store, private"})


async def _authorize_report_artifact(
    report_number: str,
    purpose: str,
    token: Optional[str],
    authorization: Optional[str],
) -> Dict[str, Any]:
    """
    Strictly authorizes access to a report's PDF or scan image.
    Accepts ONLY:
      1. A valid non-expired one-time token in `pdf_tokens` matching `report_number`, OR
      2. A valid non-revoked short-lived signed media token scoped to `report_number`, OR
      3. An authenticated Doctor JWT (any report), OR
      4. An authenticated non-revoked Patient / Web Patient JWT owning this `report_number`.
    Unauthenticated or revoked requests are ALWAYS rejected (401/403).
    """
    if token:
        if await run_in_threadpool(verify_media_token, token, report_number, purpose):
            return {"actor_role": "signed_media", "actor_id": report_number}
        tok_row = await run_in_threadpool(
            fetchone,
            'SELECT report_number, expires_at, purpose FROM pdf_tokens WHERE token = ?',
            (token,)
        )
        tok_purpose = str((tok_row["purpose"] if tok_row and "purpose" in tok_row.keys() else "") or "pdf").strip().lower()
        if tok_row and str(tok_row['report_number'] or '').strip().upper() == str(report_number or '').strip().upper() and tok_purpose == purpose:
            rep_exists = await run_in_threadpool(
                fetchone,
                'SELECT 1 FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
                (report_number,),
            )
            if not rep_exists:
                raise HTTPException(status_code=403, detail="Report is no longer available.")
            try:
                exp_dt = datetime.fromisoformat(tok_row['expires_at'])
                if exp_dt.tzinfo is None:
                    exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                if datetime.now(timezone.utc) <= exp_dt:
                    return {"actor_role": "pdf_token", "actor_id": report_number}
                raise HTTPException(status_code=403, detail="Download link token has expired.")
            except HTTPException:
                raise
            except Exception:
                raise HTTPException(status_code=403, detail="Invalid download link token.")
        raise HTTPException(status_code=403, detail="Invalid or expired report access token.")

    bearer = extract_bearer_token(authorization)
    if not bearer:
        raise HTTPException(
            status_code=401,
            detail="Authentication or a signed download token is required to access clinical report files.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    doctor = await run_in_threadpool(resolve_doctor_from_token, bearer)
    if doctor:
        doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
        doc_rep = await run_in_threadpool(
            fetchone,
            'SELECT report_number, patient_identifier, clinic_id FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
            (report_number,),
        )
        if not doc_rep:
            raise HTTPException(status_code=404, detail="Report not found.")
        rep_clinic = str((doc_rep["clinic_id"] if "clinic_id" in doc_rep.keys() else "") or "").strip()
        if not rep_clinic and doc_rep["patient_identifier"]:
            try:
                p_row = await run_in_threadpool(
                    fetchone,
                    'SELECT clinic_id FROM patients WHERE LOWER(TRIM(id)) = LOWER(TRIM(?)) LIMIT 1',
                    (str(doc_rep["patient_identifier"]),),
                )
                if p_row and p_row["clinic_id"]:
                    rep_clinic = str(p_row["clinic_id"]).strip()
            except Exception:
                pass
        rep_clinic = rep_clinic or "default-clinic"
        if doc_clinic != rep_clinic:
            raise HTTPException(status_code=404, detail="Report not found.")
        return {
            "actor_role": "doctor",
            "actor_id": doctor["email"],
            "actor_name": doctor["name"],
            "clinic_id": doc_clinic,
        }

    payload = decode_access_token(bearer)
    if not payload or payload.get("typ") == "media":
        raise HTTPException(status_code=401, detail="Invalid or expired access token.")

    if await run_in_threadpool(is_token_jti_revoked_sync, payload):
        raise HTTPException(status_code=401, detail="Session has been signed out or revoked. Please sign in again.")

    rep_row = await run_in_threadpool(
        fetchone,
        'SELECT user_id, patient_identifier FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
        (report_number,)
    )
    if not rep_row:
        raise HTTPException(status_code=404, detail="Report not found.")

    if payload.get("role") == "web_patient":
        scoped_pid = str(payload.get("patient_id") or "").strip().lower()
        if scoped_pid and scoped_pid == str(rep_row["patient_identifier"] or "").strip().lower():
            return {"actor_role": "web_patient", "actor_id": scoped_pid}
        raise HTTPException(status_code=403, detail="Access denied: report belongs to another patient.")

    try:
        uid = int(payload.get("sub"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid token subject.")

    if not await run_in_threadpool(_patient_session_valid_sync, uid, payload):
        raise HTTPException(status_code=401, detail="Account session has been revoked or deleted. Please sign in again.")

    if rep_row["user_id"] is not None and int(rep_row["user_id"]) == uid:
        return {"actor_role": "patient", "actor_id": str(uid)}
    raise HTTPException(status_code=403, detail="Access denied: you do not own this screening report.")


@router.get('/reports/{report_number}/image', summary="Get Stored Clinical Scan Image for a Report")
async def get_report_image(
    report_number: str,
    token: Optional[str] = None,
    authorization: Optional[str] = Header(default=None),
):
    if not _REPORT_NUMBER_RE.match(report_number or ""):
        raise HTTPException(status_code=400, detail="Invalid report identifier format.")
    await _authorize_report_artifact(report_number, "image", token, authorization)
    row = await run_in_threadpool(
        fetchone,
        'SELECT report_number, image_path FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
        (report_number,)
    )
    if not row or not row['image_path']:
        raise HTTPException(status_code=404, detail="Scan image not found.")
    data = await run_in_threadpool(object_storage.get_bytes, row['image_path'])
    if data is None:
        raise HTTPException(status_code=404, detail="Scan image file missing from storage.")
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "no-store, private"})


@router.get('/reports/{report_number}/pdf', summary="Download Screening PDF Report")
async def download_pdf(
    report_number: str,
    request: Request,
    token: Optional[str] = None,
    authorization: Optional[str] = Header(default=None),
):
    if not _REPORT_NUMBER_RE.match(report_number or ""):
        raise HTTPException(status_code=400, detail="Invalid report identifier format.")
    actor = await _authorize_report_artifact(report_number, "pdf", token, authorization)
    rep_row = await run_in_threadpool(
        fetchone,
        'SELECT report_number FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1',
        (report_number,),
    )
    canonical_rep = rep_row["report_number"] if rep_row else report_number.upper()
    pdf_bytes = await run_in_threadpool(object_storage.get_bytes, f"reports/{canonical_rep}.pdf")
    if pdf_bytes is None and canonical_rep != report_number:
        pdf_bytes = await run_in_threadpool(object_storage.get_bytes, f"reports/{report_number}.pdf")
    if pdf_bytes is None:
        raise HTTPException(status_code=404, detail="PDF report file not found.")
    await run_in_threadpool(
        record_audit_event,
        actor.get("actor_role", "user"),
        actor.get("actor_id", ""),
        actor.get("actor_name", ""),
        "PDF_REPORT_DOWNLOADED",
        "report",
        report_number,
        {},
        _client_ip(request),
        str(actor.get("clinic_id") or "default-clinic"),
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="Heal6_Report_{report_number}.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.get('/reports/{report_number}/pdf-link', summary="Get Temporary Signed PDF Link")
async def get_pdf_link(
    report_number: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    if not _REPORT_NUMBER_RE.match(report_number or ""):
        raise HTTPException(status_code=400, detail="Invalid report identifier format.")
    actor = await _authorize_report_artifact(report_number, "pdf", None, authorization)
    token = secrets.token_urlsafe(24)
    now_utc = datetime.now(timezone.utc)
    expires = (now_utc + timedelta(minutes=60)).isoformat()
    actor_id = str(actor.get("actor_id") or "")
    await run_in_threadpool(
        execute,
        'DELETE FROM pdf_tokens WHERE expires_at < ?',
        (now_utc.isoformat(),),
    )
    await run_in_threadpool(
        execute,
        'INSERT INTO pdf_tokens(token, report_number, expires_at, actor_id, purpose) VALUES(?, ?, ?, ?, ?)',
        (token, report_number, expires, actor_id, 'pdf')
    )
    base_url = resolve_public_base_url(request)
    return {'url': f"{base_url}/api/v1/reports/{report_number}/pdf?token={token}"}


@router.get('/reports/{report_number}/image-link', summary="Get Refreshed Signed Scan Image Link")
async def get_image_link(
    report_number: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    if not _REPORT_NUMBER_RE.match(report_number or ""):
        raise HTTPException(status_code=400, detail="Invalid report identifier format.")
    await _authorize_report_artifact(report_number, "image", None, authorization)
    session_jti = _extract_session_jti(extract_bearer_token(authorization))
    img_sig = create_media_token(report_number, purpose="image", expires_minutes=120, session_jti=session_jti)
    base_url = resolve_public_base_url(request)
    return {'url': f"{base_url}/api/v1/reports/{report_number}/image?token={img_sig}"}


@router.get('/screenings/latest-review', summary="Get Physician Review for Authenticated Patient (Latest or Specific Report)")
async def get_latest_doctor_review(
    report_number: Optional[str] = None,
    user_id: int = Depends(get_current_patient_id)
):
    if report_number:
        report = await run_in_threadpool(
            fetchone,
            "SELECT patient_identifier, report_number, generated_at, payload_json FROM mobile_reports WHERE user_id = ? AND UPPER(report_number) = UPPER(?) LIMIT 1",
            (user_id, report_number)
        )
    else:
        report = await run_in_threadpool(
            fetchone,
            "SELECT patient_identifier, report_number, generated_at, payload_json FROM mobile_reports WHERE user_id = ? ORDER BY id DESC LIMIT 1",
            (user_id,)
        )

    if not report:
        return {"hasReview": False, "status": "NO_SCREENING", "message": "No active screening found."}

    pid = report["patient_identifier"]
    rep_num = report["report_number"]
    gen_at = report["generated_at"] or ""
    rep_payload = {}
    try:
        rep_payload = json.loads(report["payload_json"] or "{}")
    except Exception:
        rep_payload = {}

    if rep_payload.get("reverificationRequested") and not rep_payload.get("verifiedByDoctor"):
        return {
            "hasReview": False,
            "status": "REVERIFY_PENDING",
            "reverificationRequested": True,
            "patientIdentifier": pid,
            "reportNumber": rep_num,
        }

    # Match exact report_number first so a new unreviewed scan is never stamped with an older visit's review
    review = await run_in_threadpool(
        fetchone,
        "SELECT * FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?) AND review_status != 'SUPERSEDED' ORDER BY id DESC LIMIT 1",
        (rep_num,)
    )
    if not review and pid and not report_number:
        review = await run_in_threadpool(
            fetchone,
            """SELECT * FROM doctor_reviews
               WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?))
                 AND (report_number IS NULL OR report_number = '')
                 AND review_status != 'SUPERSEDED'
                 AND created_at >= ?
               ORDER BY id DESC LIMIT 1""",
            (pid, gen_at)
        )

    if review:
        doc_rev = rep_payload.get("doctorReview") or {}
        sinbad_bd = rep_payload.get("sinbadBreakdown") or {}
        ai_diag = rep_payload.get("aiDiagnostics") or {}
        return {
            "hasReview": True,
            "status": "REVIEWED",
            "patientIdentifier": pid,
            "reportNumber": rep_num,
            "finalScore": doc_rev.get("finalScore", sinbad_bd.get("totalScore")),
            "triageLevel": rep_payload.get("riskLevel"),
            "triageCategory": rep_payload.get("triageCategory"),
            "triageColor": rep_payload.get("triageColor"),
            "healingEstimateWeeks": rep_payload.get("healingEstimateWeeks"),
            "sinbadBreakdown": sinbad_bd,
            "clinicalProtocol": rep_payload.get("clinicalProtocol"),
            "doctorClearedUlcer": bool(ai_diag.get("doctorClearedUlcer", False)),
            "doctorConfirmedUlcerOverride": bool(ai_diag.get("doctorConfirmedUlcerOverride", False)),
            "doctorOverrideSummary": ai_diag.get("doctorOverrideSummary") or doc_rev.get("overrideSummary"),
            "woundDetected": ai_diag.get("woundDetected"),
            "woundAreaCm2": ai_diag.get("calculatedAreaCm2"),
            "task1Classification": ai_diag.get("task1Classification"),
            "physicianName": review["physician_name"],
            "doctorNotes": review["doctor_notes"],
            "reviewStatus": review["review_status"],
            "prescriptions": json.loads(review["prescriptions_json"] or "[]"),
            "precautions": json.loads(review["precautions_json"] or "[]"),
            "followUpDate": review["follow_up_date"],
            "callBackDays": review["call_back_days"],
            "verifiedAt": review["created_at"]
        }

    return {
        "hasReview": False,
        "status": "AWAITING_REVIEW",
        "patientIdentifier": pid,
        "reportNumber": rep_num,
        "generatedAt": report["generated_at"],
        "message": "AI Screening submitted. In clinical triage queue awaiting attending physician review."
    }


def _fetch_user_referrals_sync(user_id: int, active_only: bool = True) -> Tuple[list, list]:
    """
    Collects all patient_identifiers (MRNs) owned by this authenticated mobile user
    and returns specialist/vascular referrals dispatched to them by clinicians.
    When `active_only=True`, hides referrals that have been scheduled, completed,
    acknowledged, or superseded by a later non-cancelled clinic appointment request.
    """
    pid_list = get_owned_patient_identifiers(user_id)
    lower_pids = sorted({p.lower() for p in pid_list if p})
    if not lower_pids:
        return [], []

    placeholders = ",".join("?" for _ in lower_pids)
    rows = fetchall(
        f"""
        SELECT id, referral_code, patient_id, patient_name, department, department_label,
               priority, clinical_notes, physician_name, sinbad_score, wound_area_cm2,
               infection_risk_percent, location_label, status, created_at
        FROM vascular_referrals
        WHERE LOWER(TRIM(patient_id)) IN ({placeholders})
        ORDER BY id DESC
        LIMIT 25
        """,
        tuple(lower_pids),
    )

    latest_appt_at = ""
    if active_only:
        appt_row = fetchone(
            f"""
            SELECT MAX(created_at) AS latest_at
            FROM appointments
            WHERE (user_id = ? OR LOWER(TRIM(patient_identifier)) IN ({placeholders}))
              AND UPPER(COALESCE(status, 'REQUESTED')) != 'CANCELLED'
            """,
            (user_id, *lower_pids),
        )
        if appt_row and appt_row["latest_at"]:
            latest_appt_at = str(appt_row["latest_at"]).strip()

    referrals = []
    for row in rows:
        status_upper = str(row["status"] or "DISPATCHED").strip().upper()
        created_at = str(row["created_at"] or "").strip()
        if active_only:
            if status_upper != "DISPATCHED":
                continue
            if latest_appt_at and created_at and created_at <= latest_appt_at:
                continue
        referrals.append(
            {
                "id": row["id"],
                "referralCode": row["referral_code"],
                "patientId": row["patient_id"],
                "patientName": row["patient_name"] or row["patient_id"],
                "department": row["department"],
                "departmentLabel": row["department_label"] or row["department"],
                "priority": row["priority"] or "expedited",
                "clinicalNotes": row["clinical_notes"] or "",
                "physicianName": row["physician_name"] or "Attending Physician",
                "sinbadScore": int(row["sinbad_score"] or 0),
                "woundAreaCm2": float(row["wound_area_cm2"] or 0.0),
                "infectionRiskPercent": float(row["infection_risk_percent"] or 0.0),
                "locationLabel": row["location_label"] or "Plantar Foot",
                "status": row["status"] or "DISPATCHED",
                "createdAt": row["created_at"],
            }
        )
    return pid_list, referrals


@router.get('/screenings/referrals', summary="Get Specialist / Vascular Directives for Authenticated Patient")
async def get_my_vascular_referrals(
    active_only: bool = True,
    user_id: int = Depends(get_current_patient_id),
):
    patient_ids, referrals = await run_in_threadpool(_fetch_user_referrals_sync, user_id, active_only)
    return {
        "success": True,
        "patientIds": patient_ids,
        "referrals": referrals,
    }


def _acknowledge_referral_sync(user_id: int, referral_code: str) -> Optional[dict]:
    code = (referral_code or "").strip().upper()
    if not code:
        return None
    pid_list = get_owned_patient_identifiers(user_id)
    lower_pids = sorted({p.lower() for p in pid_list if p})
    if not lower_pids:
        return None
    placeholders = ",".join("?" for _ in lower_pids)
    row = fetchone(
        f"""
        SELECT id, referral_code, patient_id, patient_name, clinic_id
        FROM vascular_referrals
        WHERE UPPER(TRIM(referral_code)) = ?
          AND LOWER(TRIM(patient_id)) IN ({placeholders})
        LIMIT 1
        """,
        (code, *lower_pids),
    )
    if not row:
        return None
    execute("UPDATE vascular_referrals SET status = 'ACKNOWLEDGED' WHERE id = ?", (row["id"],))
    return dict(row)


@router.post('/screenings/referrals/{referral_code}/acknowledge', summary="Mark Specialist / Vascular Directive Handled")
async def acknowledge_vascular_referral(
    referral_code: str,
    request: Request,
    user_id: int = Depends(get_current_patient_id),
):
    row = await run_in_threadpool(_acknowledge_referral_sync, user_id, referral_code)
    if not row:
        raise HTTPException(status_code=404, detail="Referral directive not found.")
    try:
        await run_in_threadpool(
            record_audit_event,
            "patient",
            str(user_id),
            row.get("patient_name") or str(row.get("patient_id") or ""),
            "REFERRAL_ACKNOWLEDGED",
            "vascular_referral",
            row.get("referral_code") or referral_code,
            {"patientId": row.get("patient_id")},
            _client_ip(request),
            str(row.get("clinic_id") or "default-clinic"),
        )
    except Exception:
        pass
    return {
        "success": True,
        "referralCode": row.get("referral_code") or referral_code.strip().upper(),
        "status": "ACKNOWLEDGED",
    }