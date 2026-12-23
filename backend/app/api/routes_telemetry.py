"""
Routes for Zero-Trust Clinical Observability & Prometheus Metrics
Phase 14: Enterprise APM
"""

import hmac
import time
from typing import Dict, Any, Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from fastapi.concurrency import run_in_threadpool
from PIL import Image
import numpy as np

from app.core.config import settings
from app.core.security import (
    get_current_doctor,
    extract_bearer_token,
    resolve_doctor_from_token,
    require_research_simulations_enabled,
)
from app.core.telemetry import clinical_telemetry
from app.ml_engine.inference import predict_wound
from app.ml_engine.segmentation_inference import predict_wound_mask
from app.ml_engine.depth_metrology import compute_volumetric_depth_metrology
from app.api.routes_sinbad import _ML_PIPELINE_LOCK
from app.db.patient_db import fetchone

router = APIRouter(tags=["Enterprise Observability"])


async def _authorize_metrics_scraper(authorization: Optional[str] = Header(default=None)) -> str:
    """
    Allows Prometheus/Grafana monitoring scrapers to authenticate with a dedicated
    `METRICS_SCRAPE_TOKEN` Bearer token without needing clinician credentials,
    while still allowing authenticated clinicians to inspect `/metrics`.
    """
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Metrics authentication required (Bearer METRICS_SCRAPE_TOKEN or clinician JWT).",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if settings.METRICS_SCRAPE_TOKEN and hmac.compare_digest(token, settings.METRICS_SCRAPE_TOKEN):
        return "metrics_scraper"
    doctor = await run_in_threadpool(resolve_doctor_from_token, token)
    if doctor is not None:
        return f"doctor:{doctor['email']}"
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid metrics scraper token or clinician session.",
        headers={"WWW-Authenticate": "Bearer"},
    )


@router.get("/metrics")
async def prometheus_metrics(_actor: str = Depends(_authorize_metrics_scraper)):
    """
    Authenticated Prometheus scraper endpoint providing OpenMetrics text format.
    """
    text_payload = clinical_telemetry.export_prometheus_text()
    return Response(content=text_payload, media_type="text/plain; version=0.0.4")


@router.get("/api/v1/telemetry/apm")
async def get_apm_stats(doctor: Dict[str, Any] = Depends(get_current_doctor)):
    """
    Authenticated JSON telemetry endpoint feeding the doctor_web System Health Command Center.
    """
    summary = clinical_telemetry.get_apm_telemetry_summary()
    return {
        "success": True,
        "apm": summary
    }


def _run_benchmark_sync(iterations: int = 5):
    sample_rgb = np.zeros((224, 224, 3), dtype=np.uint8)
    sample_rgb[60:160, 60:160] = [180, 50, 50]
    sample_pil = Image.fromarray(sample_rgb)

    benchmark_results = []
    for i in range(iterations):
        with _ML_PIPELINE_LOCK:
            t_c0 = time.perf_counter()
            predict_wound(sample_pil)
            convnext_t = time.perf_counter() - t_c0

        with _ML_PIPELINE_LOCK:
            t_u0 = time.perf_counter()
            seg = predict_wound_mask(sample_pil)
            unet_t = time.perf_counter() - t_u0

        if i + 1 < iterations:
            time.sleep(0.01)

        t_d0 = time.perf_counter()
        compute_volumetric_depth_metrology(sample_pil, mask=seg.get("raw_mask_np"), pixels_per_cm=42.0)
        depth_t = time.perf_counter() - t_d0

        t_db0 = time.perf_counter()
        fetchone("SELECT 1")
        db_t = time.perf_counter() - t_db0

        total_t = convnext_t + unet_t + depth_t + db_t

        clinical_telemetry.record_tensor_latency("convnext_gatekeeper", convnext_t)
        clinical_telemetry.record_tensor_latency("unet_tissue_segmentation", unet_t)
        clinical_telemetry.record_tensor_latency("photometric_depth", depth_t)
        clinical_telemetry.record_tensor_latency("database_query", db_t)

        benchmark_results.append(round(total_t * 1000.0, 1))
    return benchmark_results


@router.post("/api/v1/telemetry/benchmark")
async def run_live_benchmark(
    doctor: Dict[str, Any] = Depends(get_current_doctor),
    _sim_guard: None = Depends(require_research_simulations_enabled),
):
    """
    Executes a genuine hardware forward-pass benchmark across ConvNeXt, UNet++,
    3D depth metrology, and SQLite WAL in a worker thread to avoid blocking the event loop.
    """
    iterations = 5
    benchmark_results = await run_in_threadpool(_run_benchmark_sync, iterations)
    return {
        "success": True,
        "iterations": iterations,
        "sample_latencies_ms": benchmark_results,
        "updated_apm": clinical_telemetry.get_apm_telemetry_summary()
    }