# syntax=docker/dockerfile:1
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
    FORWARDED_ALLOW_IPS="127.0.0.1" \
    PYTHONPATH=/app

# Minimal runtime system dependencies for OpenCV + Unicode/Indic PDF fonts + healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    fonts-freefont-ttf \
    fonts-dejavu-core \
    fonts-noto-core \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Non-root user (HIPAA / CIS Docker Benchmark)
RUN groupadd -g 1000 heal6 && \
    useradd -u 1000 -g heal6 -s /bin/bash -m heal6

WORKDIR /app

# 1. Install CPU-only PyTorch wheels first (avoids ~4.5 GB unused NVIDIA CUDA wheels)
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        "torch>=2.2.0,<2.11.0" \
        "torchvision>=0.17.0,<0.26.0"

# 2. Install slim production runtime dependencies (CPU wheel index stays active so torch never pulls CUDA)
COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt

# 3. Copy application source code & Alembic migrations
COPY . /app

# Optional build-time model weight download using BuildKit secret mount for auth token
ARG HEAL6_MODELS_BASE_URL=""
ARG HEAL6_CONVNEXT_URL=""
ARG HEAL6_UNETPP_URL=""
ARG HEAL6_CONVNEXT_SHA256=""
ARG HEAL6_UNETPP_SHA256=""
RUN --mount=type=secret,id=heal6_models_auth_token \
    if [ -n "$HEAL6_MODELS_BASE_URL" ] || [ -n "$HEAL6_CONVNEXT_URL" ] || [ -n "$HEAL6_UNETPP_URL" ]; then \
        AUTH_TOK=""; \
        if [ -f /run/secrets/heal6_models_auth_token ]; then \
            AUTH_TOK="$(tr -d '\r\n' < /run/secrets/heal6_models_auth_token)"; \
        fi; \
        HEAL6_MODELS_BASE_URL="$HEAL6_MODELS_BASE_URL" \
        HEAL6_CONVNEXT_URL="$HEAL6_CONVNEXT_URL" \
        HEAL6_UNETPP_URL="$HEAL6_UNETPP_URL" \
        HEAL6_MODELS_AUTH_TOKEN="$AUTH_TOK" \
        HEAL6_CONVNEXT_SHA256="$HEAL6_CONVNEXT_SHA256" \
        HEAL6_UNETPP_SHA256="$HEAL6_UNETPP_SHA256" \
        python scripts/fetch_models.py; \
    fi

RUN mkdir -p /app/storage/uploads /app/storage/reports /app/models /app/app/ml_engine/weights && \
    chown -R heal6:heal6 /app

USER heal6

EXPOSE 8000

# Strict readiness probe (start_period allows Alembic + optional runtime weight fetch/load)
HEALTHCHECK --interval=30s --timeout=8s --start-period=180s --retries=3 \
    CMD sh -c 'curl -fsS "http://127.0.0.1:${PORT:-8000}/ready" || exit 1'

# Run Alembic migrations (with Postgres advisory lock inside alembic/env.py) then launch Uvicorn
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers ${UVICORN_WORKERS:-1} --proxy-headers --forwarded-allow-ips=\"${FORWARDED_ALLOW_IPS:-127.0.0.1}\""]
