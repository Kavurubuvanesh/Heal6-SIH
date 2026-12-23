<div align="center">
  <h1>Heal6: Clinical-Grade Diabetic Foot Analysis &amp; Triage Engine</h1>
  <p><strong>Edge-to-Cloud Computer Vision Telemetry, 3D Wound Metrology &amp; IWGDF SINBAD Clinical Staging</strong></p>

  [![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://reactjs.org/)
  [![FastAPI](https://img.shields.io/badge/FastAPI-005571?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com/)
  [![PyTorch](https://img.shields.io/badge/PyTorch_2-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white)](https://pytorch.org/)
  [![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
  [![FHIR](https://img.shields.io/badge/HL7_FHIR_R4-E8734A?style=for-the-badge&logoColor=white)](https://hl7.org/fhir/)
</div>

---

## Overview

**Heal6** is a production-oriented diabetic foot ulcer (DFU) screening, clinical triage, and longitudinal wound-care platform built around **IWGDF 2023 guidelines** and the 6-factor **SINBAD** staging system:

1. **FastAPI + PyTorch Clinical Engine (`backend/`)**
   - **ConvNeXt-V2 Gatekeeper + Grad-CAM XAI**: Screens wound photography and generates localized visual activation maps.
   - **UNet++ (EfficientNet-B4 Backbone)**: Isolates ulcer boundaries and quantifies tissue composition (Granulation, Slough, Necrotic tissue) calibrated via **25 mm ArUco markers**.
   - **2D Heuristic Depth Metrology & Cross-Section Profiles**: Computes bounded volumetric estimates and highlights `>= 4mm` visual depth alerts for clinical confirmation.
   - **IWGDF 2023 SOAP Scribe, Official Clinical PDFs & HL7 FHIR R4 Export**: Server-authoritative PDF generation, signed media access, vascular referral workflows, and R4 `Document` bundles.
   - **Multi-Tenant Clinic Isolation & RBAC**: `clinic_id` tenant boundaries across patient charts, queues, appointments, FHIR exports, and audit logs, with `clinic_admin`, `attending`, and `triage_nurse` roles.
   - **Real-Time Dispatch**: Redis-backed WebSocket/SSE live triage stream, idempotent screening submission, Resend/SMTP email, Expo Push notifications, and Twilio/Webhook SMS emergency alerts.

2. **Doctor Web Command Center (`doctor_web_frontend/`)**
   - **Live Master Triage Queue**: Server-paginated (`X-Total-Count`) shift queue + live Clinic Appointments rail + Web Notification desktop alerts.
   - **Patient Command Center**: Dual-layer UNet++/Grad-CAM zoom inspection, interactive Three.js 3D depth viewer, longitudinal visit comparison, editable Precautions checklist, Demographics Editor, Physician Sign-Off & Rx builder, Official PDF/FHIR R4/SOAP Scribe modals.
   - **Diabetic Foot Ulcer Registry & Population Analytics**: Longitudinal case archive with Delete/Merge tools and clinic-wide server-aggregated SINBAD epidemiology & scatter plots.

3. **Patient Edge Web App (`heal6-patient-app/`) & Expo Mobile App (`mobile/`)**
   - Guided camera & ArUco capture with client-side ONNX Runtime Web quality/edge pre-checks, offline resilience, multilingual UI (English / Hindi / Odia), re-verification uploads, official PDF downloads, and clinic appointment booking.

---

## Repository Structure

```text
Heal6_dfu_project/
├── backend/                     # FastAPI server, Alembic migrations, PyTorch ML engine, pytest suite
├── doctor_web_frontend/         # Clinician Command Center (React 19 + Vite + Tailwind + Three.js)
├── heal6-patient-app/           # Patient Edge Web App (React + Vite + ONNX Runtime Web)
├── mobile/                      # React Native / Expo mobile client (TypeScript)
├── docs/CLOUD_DEPLOYMENT.md     # Production cloud runbook (TLS, R2/S3, backups, SMS, RBAC, monitoring)
├── scripts/                     # Automated PostgreSQL backup & restore scripts
├── Caddyfile                    # Automatic HTTPS reverse proxy config for production
├── docker-compose.yml           # Local/base orchestration (Postgres 16, Redis 7, Backend, Portals)
└── docker-compose.prod.yml      # Production overlay adding Caddy TLS & scheduled DB backups
```

---

## Quick Local Development Setup

### Prerequisites
- Python 3.11+
- Node.js 20+
- PostgreSQL 16 & Redis 7 (optional locally; SQLite + in-memory fallbacks work out of the box in `development`)

### 1. Backend (`:8000`)
```bash
cd backend
python -m venv venv
# Windows: venv\Scripts\activate | macOS/Linux: source venv/bin/activate
pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.2.0,<2.11.0" "torchvision>=0.17.0,<0.26.0"
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Doctor Web Portal (`:5173`)
```bash
cd doctor_web_frontend
npm ci
npm run dev -- --port 5173
```

### 3. Patient Web App (`:5174`)
```bash
cd heal6-patient-app
npm ci
npm run dev -- --port 5174
```

### 4. Mobile App (`mobile/`)
```bash
cd mobile
npm ci
npx expo start --lan
```

---

## Production Cloud Deployment

Full deployment instructions—including TLS with Caddy, BuildKit secret handling for `.pth` weights, private S3/R2/Supabase media buckets, Resend DNS/DKIM, Expo Push, Twilio SMS, Prometheus alerts, and PostgreSQL backup/restore—are documented in **[docs/CLOUD_DEPLOYMENT.md](./docs/CLOUD_DEPLOYMENT.md)**.

```bash
cp .env.example .env
# Populate secrets & domains in .env, then run:
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```
