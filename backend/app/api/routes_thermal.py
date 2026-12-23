"""
Routes for Computational Thermal Ischemia Prediction
Phase 13: GAN-Driven Cross-Spectral Infrared Synthesizer
"""

from fastapi import APIRouter, Depends, File, UploadFile, Form, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from typing import Optional, Dict, Any
import base64

from app.core.security import get_current_doctor, require_research_simulations_enabled
from app.core.upload_safety import (
    InvalidImageUploadError,
    read_upload_bounded,
    validate_and_sanitize_image_bytes,
)
from app.ml_engine.thermal_gan import thermal_ischemia_engine
from app.api.routes_sinbad import _ML_PIPELINE_LOCK

MAX_THERMAL_UPLOAD_BYTES = 20 * 1024 * 1024

router = APIRouter(
    prefix="/api/v1/thermal",
    tags=["Thermal Ischemia"],
    dependencies=[Depends(get_current_doctor), Depends(require_research_simulations_enabled)],
)


def _run_thermal_locked(image_bytes: bytes, baseline_temp_c: float):
    _, clean_bytes = validate_and_sanitize_image_bytes(image_bytes, max_dim=1600, jpeg_quality=90)
    with _ML_PIPELINE_LOCK:
        return thermal_ischemia_engine.predict_thermal_telemetry(
            image_bytes=clean_bytes,
            baseline_temp_c=baseline_temp_c,
        )


class ThermalBase64Request(BaseModel):
    image_base64: str = Field(..., description="Base64 encoded RGB foot photograph")
    baseline_temp_c: float = Field(31.8, description="Contralateral limb baseline reference in Celsius")


@router.post("/predict")
async def predict_thermal_heatmap(
    file: Optional[UploadFile] = File(None),
    baseline_temp_c: float = Form(31.8)
):
    """
    Accepts standard RGB image upload, generates synthesized FLIR Ironbow thermal infrared heatmap,
    identifies pre-ulcerative cold ischemic zones and hot acute infection zones.
    """
    if not file:
        raise HTTPException(status_code=400, detail="An RGB image file must be uploaded.")
    if not (file.content_type or "").startswith("image/"):
        raise HTTPException(status_code=400, detail="Invalid file type. Upload a JPEG or PNG image.")
    try:
        image_bytes = await read_upload_bounded(file, MAX_THERMAL_UPLOAD_BYTES)
        results = await run_in_threadpool(_run_thermal_locked, image_bytes, baseline_temp_c)
        return {
            "success": True,
            "data": results
        }
    except InvalidImageUploadError as img_err:
        raise HTTPException(status_code=400, detail=str(img_err))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Thermal analysis processing failed.")


@router.post("/predict-base64")
async def predict_thermal_base64(request: ThermalBase64Request):
    """
    Accepts Base64 RGB dataURI for direct workstation canvas synthesis.
    """
    raw_b64 = (request.image_base64 or "").strip()
    if not raw_b64:
        raise HTTPException(status_code=400, detail="image_base64 payload is required.")
    if len(raw_b64) > int(MAX_THERMAL_UPLOAD_BYTES * 1.4):
        raise HTTPException(status_code=413, detail="Encoded image payload exceeds the 20 MB size limit.")
    try:
        if "base64," in raw_b64:
            raw_b64 = raw_b64.split("base64,", 1)[1]

        image_bytes = base64.b64decode(raw_b64)
        if not image_bytes:
            raise HTTPException(status_code=400, detail="Decoded image payload is empty.")
        if len(image_bytes) > MAX_THERMAL_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Decoded image exceeds the 20 MB size limit.")
        results = await run_in_threadpool(_run_thermal_locked, image_bytes, request.baseline_temp_c)
        return {
            "success": True,
            "data": results
        }
    except InvalidImageUploadError as img_err:
        raise HTTPException(status_code=400, detail=str(img_err))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Thermal analysis processing failed.")

@router.get("/reference-scale")
async def get_reference_scale():
    """Returns the clinical thermal reference scale and color ranges"""
    return {
        "is_simulated_thermal": True,
        "simulation_mode": True,
        "modality": "optical_rgb_proxy_not_ir_camera",
        "unit": "Celsius (°C)",
        "min_temperature": 24.0,
        "max_temperature": 38.0,
        "baseline_physiologic": 31.8,
        "ischemia_threshold_delta": -2.2,
        "infection_threshold_delta": +2.2,
        "palette": "Ironbow Pseudo-Color (Optical RGB Research Proxy — Not Hardware IR)",
        "clinical_disclaimer": "Optical RGB proxy for research visualization only; not a calibrated infrared camera."
    }
