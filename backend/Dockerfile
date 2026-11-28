# ==============================================================================
# Heal6 Enterprise Clinical Telemetry & ML Backend
# Slim CPU-Only PyTorch Container (~1.2 GB vs ~6 GB CUDA), Non-Root, Proxy-Ready
# ==============================================================================

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    UVICORN_WORKERS=1 \
    TORCH_NUM_THREADS=2 \
    PYTHONPATH=/app

# Minimal runtime system dependencies for OpenCV + healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Non-root user (HIPAA / CIS Docker Benchmark)
RUN groupadd -g 1000 heal6 && \
    useradd -u 1000 -g heal6 -s /bin/bash -m heal6

WORKDIR /app

# 1. Install CPU-only PyTorch wheels first (avoids ~4.5 GB unused NVIDIA CUDA wheels)
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        "torch>=2.2.0,<2.7.0" \
        "torchvision>=0.17.0,<0.22.0"

# 2. Install slim production runtime dependencies (excluding dev/test/onnx bloat)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 3. Copy application source code & Alembic migrations
COPY . /app

# Optional build-time model weight download when HEAL6_MODELS_BASE_URL is supplied
ARG HEAL6_MODELS_BASE_URL=""
RUN if [ -n "$HEAL6_MODELS_BASE_URL" ]; then \
        HEAL6_MODELS_BASE_URL="$HEAL6_MODELS_BASE_URL" python scripts/fetch_models.py; \
    fi

RUN mkdir -p /app/storage/uploads /app/storage/reports /app/models /app/app/ml_engine/weights && \
    chown -R heal6:heal6 /app

USER heal6

EXPOSE 8000

# Dynamic-port readiness probe (compatible with Railway, Render, Fly.io, Cloud Run)
HEALTHCHECK --interval=30s --timeout=8s --start-period=30s --retries=3 \
    CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-8000}/health" || exit 1'

# Run Alembic migrations cleanly then boot Uvicorn with --proxy-headers for HTTPS TLS terminators
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers ${UVICORN_WORKERS:-1} --proxy-headers --forwarded-allow-ips='*'"]
