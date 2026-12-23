import logging
import os
import sys
import time
import traceback
import uuid
from contextlib import asynccontextmanager
from datetime import datetime

# Ensure UTF-8 output encoding on Windows console
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

# Ensure backend root is on sys.path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.core.logging_config import configure_logging
configure_logging()
logger = logging.getLogger("heal6.main")

# Pre-load greenlet before PyTorch/OpenMP on Windows so SQLAlchemy async TLS slots never exhaust
try:
    import greenlet as _greenlet  # noqa: F401
except ImportError:
    pass

import torch
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.concurrency import run_in_threadpool

# Pre-warm ML Models at Application Startup
from app.ml_engine.segmentation_inference import load_segmentation_model
from app.ml_engine.inference import load_model as load_convnext_model
from app.ml_engine.model_registry import ensure_models_present, get_models_status
from app.core.config import settings
from app.core.database import init_db, check_db_connectivity
from app.core.rate_limit import RateLimitMiddleware
from app.services.object_storage import object_storage

# Optional Sentry Error & Performance Monitoring (activates automatically when SENTRY_DSN is configured)
if settings.SENTRY_DSN:
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration

        sentry_sdk.init(
            dsn=settings.SENTRY_DSN,
            environment=settings.ENVIRONMENT,
            release=f"heal6-backend@{settings.VERSION}",
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            send_default_pii=False,
            integrations=[FastApiIntegration()],
        )
        logger.info("Sentry monitoring enabled (send_default_pii=False).")
    except Exception as sentry_err:
        logger.warning(f"Sentry DSN provided but SDK initialization skipped: {sentry_err}")

# STRICT IMPORTS: fail fast if a router module is broken
from app.api.routes_sinbad import router as sinbad_router
from app.api.routes_patients import router as patients_router
from app.api.routes_auth import router as auth_router
from app.api.routes_stream import router as stream_router
from app.api.routes_fhir import router as fhir_router
from app.api.routes_rag import router as rag_router
from app.api.routes_federated import router as federated_router
from app.api.routes_screenings import router as screenings_router
from app.api.routes_profile import router as profile_router
from app.api.routes_appointments import router as appointments_router
from app.api.routes_voice import router as voice_router
from app.api.routes_thermal import router as thermal_router
from app.api.routes_telemetry import router as telemetry_router
from app.core.telemetry import clinical_telemetry, capture_server_exception
from app.core.event_bus import event_bus
from app.db.patient_db import check_patient_db_connectivity, init_patient_db

# Container-aware PyTorch thread budget (avoids oversubscription on 1-2 vCPU cloud hosts)
_default_threads = min(4, max(1, (os.cpu_count() or 2)))
try:
    _torch_threads = max(1, int(os.getenv("TORCH_NUM_THREADS", str(_default_threads))))
except ValueError:
    _torch_threads = _default_threads
torch.set_num_threads(_torch_threads)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Lifespan context manager initializes unified relational DB, fetches any
    missing cloud-hosted weights, and loads ML models ONCE into memory.
    """
    logger.info(
        f"Initializing Heal6 API v{settings.VERSION} "
        f"(env={settings.ENVIRONMENT}, db={'postgres' if settings.is_postgres else 'sqlite'}, "
        f"storage={object_storage.backend}, torch_threads={_torch_threads})"
    )
    app.state.patient_db_init_ok = False
    try:
        await init_db()
        await run_in_threadpool(init_patient_db)
        app.state.patient_db_init_ok = True
        logger.info("Unified relational database initialized.")
    except Exception as db_err:
        logger.error(f"Database initialization failed: {db_err}", exc_info=True)

    try:
        workers_env = max(
            int(os.getenv("UVICORN_WORKERS", "1") or "1"),
            int(os.getenv("WEB_CONCURRENCY", "1") or "1"),
        )
    except ValueError:
        workers_env = 1
    if workers_env > 1 and not settings.REDIS_URL:
        logger.warning(
            f"Multi-worker mode ({workers_env} workers) without REDIS_URL: real-time WS/SSE fanout, "
            "stream tickets, and rate limits will be worker-local. Configure REDIS_URL for multi-worker deployments."
        )
    if workers_env > 2 and not torch.cuda.is_available():
        logger.warning(
            f"UVICORN_WORKERS={workers_env} spawns {workers_env} independent PyTorch processes (~1 GB RSS each). "
            "In CPU containers, prefer UVICORN_WORKERS=1 per container and scale horizontally across replicas with REDIS_URL."
        )
    await event_bus.start_redis_subscriber()

    try:
        provision = await run_in_threadpool(ensure_models_present)
        if provision["downloaded"]:
            logger.info(f"Provisioned remote ML weights: {provision['downloaded']}")
        if provision["missing"]:
            logger.warning(f"Missing required ML weights: {provision['missing']}")
        if provision["errors"]:
            logger.error(f"Model provisioning errors: {provision['errors']}")
    except Exception as prov_err:
        logger.error(f"Model provisioning check failed: {prov_err}")

    seg_ok = False
    conv_ok = False
    try:
        await run_in_threadpool(load_segmentation_model)
        seg_ok = True
    except Exception as seg_err:
        logger.error(f"Segmentation model pre-warming failed (/ready will report DEGRADED): {seg_err}")

    try:
        await run_in_threadpool(load_convnext_model)
        conv_ok = True
    except Exception as conv_err:
        logger.error(f"ConvNeXt model pre-warming failed (/ready will report DEGRADED): {conv_err}")

    if seg_ok and conv_ok:
        logger.info("PyTorch UNet++ & ConvNeXt diagnostic models loaded into memory.")
    yield
    await event_bus.stop_redis_subscriber()
    try:
        from app.core.database import engine as async_engine
        from app.db.patient_db import dispose_pg_engine
        await async_engine.dispose()
        dispose_pg_engine()
    except Exception:
        pass
    object_storage.close()
    logger.info("Shutting down Heal6 diagnostic pipeline...")


# Gate interactive Swagger / OpenAPI docs in production
app = FastAPI(
    title="Heal6 Industrial Clinical Intelligence API",
    description="Edge-to-Cloud Diabetic Foot Ulcer Triage, Mobile Telemetry & CV Engine",
    version=settings.VERSION,
    lifespan=lifespan,
    docs_url="/docs" if settings.ENABLE_API_DOCS else None,
    redoc_url="/redoc" if settings.ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if settings.ENABLE_API_DOCS else None,
)

# Middleware registration order: CORSMiddleware added AFTER RateLimitMiddleware so 429 responses retain CORS headers
app.add_middleware(RateLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-Requested-With", "If-None-Match", "Idempotency-Key"],
    expose_headers=["ETag", "X-Total-Count"],
)


# Enterprise APM Latency & Hardened Security Headers Middleware
@app.middleware("http")
async def apm_and_security_headers_middleware(request: Request, call_next):
    start_time = time.time()
    response = await call_next(request)
    duration = time.time() - start_time
    clinical_telemetry.record_request(request.url.path, request.method, duration, response.status_code)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()")
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
    if settings.IS_PRODUCTION or proto == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    path = request.url.path or ""
    if not path.startswith(("/docs", "/redoc", "/openapi.json")):
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    if path.startswith((
        "/api/v1/patients",
        "/api/v1/reports",
        "/api/v1/screenings",
        "/api/v1/profile",
        "/api/v1/appointments",
        "/api/v1/fhir",
        "/api/v1/auth/me",
        "/api/v1/auth/verify",
        "/api/v1/auth/audit-logs",
    )):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# Global Unhandled Exception Protection (never leak raw Python tracebacks/strings to clients)
@app.exception_handler(Exception)
async def global_unhandled_exception_handler(request: Request, exc: Exception):
    error_id = f"ERR-{uuid.uuid4().hex[:8].upper()}"
    tb = traceback.format_exc()
    logger.error(f"[CRITICAL SERVER ERROR {error_id}] {request.method} {request.url.path}: {exc}\n{tb}")
    capture_server_exception(exc, {"error_id": error_id, "path": request.url.path, "method": request.method})
    try:
        log_dir = os.path.join(backend_dir, "storage")
        os.makedirs(log_dir, exist_ok=True)
        log_file = os.path.join(log_dir, "server_errors.log")
        # Rotate at 5 MB so ephemeral cloud disks never fill up
        if os.path.exists(log_file) and os.path.getsize(log_file) > 5 * 1024 * 1024:
            os.replace(log_file, f"{log_file}.prev")
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(f"\n--- [{datetime.now().isoformat()}] [{error_id}] {request.method} {request.url.path} ---\n{tb}\n")
    except Exception:
        pass
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An internal clinical server error occurred. Please retry or contact support.",
            "errorId": error_id,
        }
    )


# Attach Modular Sub-Routers
app.include_router(auth_router, prefix="/api/v1/auth", tags=["Authentication & Access"])
app.include_router(screenings_router, prefix="/api/v1", tags=["Mobile Patient Screenings & PDF Reports"])
app.include_router(profile_router, prefix="/api/v1/profile", tags=["Mobile Patient Profile"])
app.include_router(appointments_router, prefix="/api/v1/appointments", tags=["Clinical Appointments"])
app.include_router(sinbad_router, prefix="/api/v1/sinbad", tags=["SINBAD Diagnostic Protocol"])
app.include_router(patients_router, prefix="/api/v1/patients", tags=["Doctor Triage Queue"])
app.include_router(stream_router, prefix="/api/v1/stream", tags=["Real-Time Triage Streaming"])
app.include_router(fhir_router, prefix="/api/v1/fhir", tags=["HL7 / FHIR R4 Interoperability"])
app.include_router(rag_router, prefix="/api/v1/rag", tags=["Clinical RAG & IWGDF Scribe"])
app.include_router(federated_router, prefix="/api/v1/federated", tags=["Federated Multi-Center AI"])
app.include_router(voice_router, tags=["Multilingual Voice Telemetry"])
app.include_router(thermal_router, tags=["Thermal Ischemia GAN"])
app.include_router(telemetry_router, tags=["Enterprise Observability & Metrics"])


# Honest Health & Readiness Probes (checks live DB, operational patient_db, loaded PyTorch models, and storage)
@app.get("/health", tags=["System Telemetry"])
@app.get("/api/v1/health", tags=["System Telemetry"])
async def health_check():
    db_ok = await check_db_connectivity()
    patient_db_ok = await run_in_threadpool(check_patient_db_connectivity)
    models_status = get_models_status()
    storage_info = await run_in_threadpool(object_storage.health_info)
    all_db_ok = bool(db_ok and patient_db_ok)
    is_healthy = bool(all_db_ok and models_status["allModelsReady"] and storage_info["writable"])
    return {
        "status": "ONLINE" if is_healthy else "DEGRADED",
        "service": "Heal6 Clinical Engine",
        "version": settings.VERSION,
        "database": "connected" if all_db_ok else "unavailable",
        "patientDbConnected": patient_db_ok,
        "modelsReady": models_status["allModelsReady"],
        "storageBackend": storage_info["backend"],
        "readinessEndpoint": "/ready",
    }


@app.get("/ready", tags=["System Telemetry"])
@app.get("/api/v1/ready", tags=["System Telemetry"])
async def readiness_probe():
    db_ok = await check_db_connectivity()
    patient_db_ok = await run_in_threadpool(check_patient_db_connectivity)
    models_status = get_models_status()
    storage_info = await run_in_threadpool(object_storage.health_info)
    all_db_ok = bool(db_ok and patient_db_ok)
    ready = bool(all_db_ok and models_status["allModelsReady"] and storage_info["writable"])
    payload = {
        "ready": ready,
        "status": "ONLINE" if ready else "DEGRADED",
        "databaseConnected": all_db_ok,
        "asyncDbConnected": db_ok,
        "patientDbConnected": patient_db_ok,
        "models": models_status,
        "storage": storage_info,
    }
    return JSONResponse(status_code=200 if ready else 503, content=payload)
