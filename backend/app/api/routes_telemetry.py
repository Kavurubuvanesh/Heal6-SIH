"""
Routes for Zero-Trust Clinical Observability & Prometheus Metrics
Phase 14: Enterprise APM
"""

import time
from typing import Dict, Any
from fastapi import APIRouter, Depends, Response
from fastapi.concurrency import run_in_threadpool
from PIL import Image
import numpy as np

from app.core.security import get_current_doctor
from app.core.telemetry import clinical_telemetry
from app.ml_engine.inference import predict_wound
from app.ml_engine.segmentation_inference import predict_wound_mask
from app.ml_engine.depth_metrology import compute_volumetric_depth_metrology
from app.api.routes_sinbad import _ML_PIPELINE_LOCK
from app.db.patient_db import fetchone

router = APIRouter(tags=["Enterprise Observability"])


@router.get("/metrics")
async def prometheus_metrics(doctor: Dict[str, Any] = Depends(get_current_doctor)):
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
    for _ in range(iterations):
        with _ML_PIPELINE_LOCK:
            t_c0 = time.perf_counter()
            predict_wound(sample_pil)
            convnext_t = time.perf_counter() - t_c0

            t_u0 = time.perf_counter()
            seg = predict_wound_mask(sample_pil)
            unet_t = time.perf_counter() - t_u0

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
        clinical_telemetry.record_request("/api/v1/sinbad/analyze-wound", "POST", total_t, 200)

        benchmark_results.append(round(total_t * 1000.0, 1))
    return benchmark_results


@router.post("/api/v1/telemetry/benchmark")
async def run_live_benchmark(doctor: Dict[str, Any] = Depends(get_current_doctor)):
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