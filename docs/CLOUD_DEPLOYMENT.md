# Heal6 Public Cloud Deployment Runbook

This guide covers deploying **Heal6** (PostgreSQL 16 + Redis 7 + FastAPI PyTorch AI Backend + Non-Root Doctor Web Portal + Non-Root Patient Edge PWA + Caddy HTTPS Reverse Proxy) to a public Linux cloud VM or container platform.

---

## 1. Prerequisites & Secrets Generation

1. **DNS A/AAAA Records** pointing to your cloud host public IP:
   - `doctor.your-heal6-domain.com` -> Doctor Web Portal
   - `patient.your-heal6-domain.com` -> Patient Edge Web App
   - `api.your-heal6-domain.com` -> Direct Backend API / Mobile App endpoint
2. **Copy `.env.example` to `.env`** and generate strong cryptographic secrets:
   ```bash
   cp .env.example .env
   openssl rand -hex 32   # Use unique 64-char hex strings for JWT_SECRET_KEY, POSTGRES_PASSWORD, REDIS_PASSWORD
   ```
3. **Mandatory production environment variables** in `.env`:
   - `ENVIRONMENT=production`, `LOG_FORMAT=json`, `ENABLE_API_DOCS=false`, `ENABLE_RESEARCH_SIMULATION_ENDPOINTS=false`
   - `DOCTOR_DOMAIN`, `PATIENT_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`
   - `PUBLIC_BASE_URL=https://doctor.your-heal6-domain.com`
   - `CORS_ORIGINS=https://doctor.your-heal6-domain.com,https://patient.your-heal6-domain.com`
   - `ALLOWED_PUBLIC_HOSTS=doctor.your-heal6-domain.com,patient.your-heal6-domain.com,api.your-heal6-domain.com`
   - `JWT_SECRET_KEY`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`
   - `HEAL6_DOCTOR_INVITE_CODE`, `CLINIC_ADMIN_INVITE_CODE`, optional `HEAL6_SEED_DOCTOR_PASSWORD`

---

## 2. Hosting Trained `.pth` Model Weights & BuildKit Secret

The `.pth` model binaries (`wound_detect_convnext.pth` and `heal6_tissue_sota_best.pth`) are excluded from Git. Host them in private object storage (e.g. Cloudflare R2, AWS S3, or private GitHub Release) and compute their SHA-256 checksums:

```bash
sha256sum backend/app/ml_engine/weights/wound_detect_convnext.pth \
          backend/app/ml_engine/weights/heal6_tissue_sota_best.pth
```

Configure in `.env`:
- `HEAL6_MODELS_BASE_URL=https://models.your-heal6-domain.com/heal6` (or individual `HEAL6_CONVNEXT_URL` / `HEAL6_UNETPP_URL`)
- `HEAL6_CONVNEXT_SHA256=<sha256>` and `HEAL6_UNETPP_SHA256=<sha256>`

When building the backend image with protected model buckets, pass the bearer token via **Docker BuildKit secret** (never baked into image layer history):

```bash
printf '%s' "$HEAL6_MODELS_AUTH_TOKEN" > /tmp/models_token.txt
DOCKER_BUILDKIT=1 docker build \
  --secret id=heal6_models_auth_token,src=/tmp/models_token.txt \
  --build-arg HEAL6_MODELS_BASE_URL="$HEAL6_MODELS_BASE_URL" \
  --build-arg HEAL6_CONVNEXT_SHA256="$HEAL6_CONVNEXT_SHA256" \
  --build-arg HEAL6_UNETPP_SHA256="$HEAL6_UNETPP_SHA256" \
  -t heal6-backend:prod ./backend
rm -f /tmp/models_token.txt
```

If downloading weights on container startup instead of build time, set `HEAL6_MODELS_*` runtime env vars (`start_period: 180s` gives Alembic + weight download + PyTorch warmup time to become `/ready`).

---

## 3. Private Cloud Object Storage (S3 / Cloudflare R2 / Supabase)

Set `STORAGE_BACKEND=s3` (recommended for AWS S3 / Cloudflare R2) or `STORAGE_BACKEND=supabase` in `.env` so wound photographs and generated PDFs survive container restarts/redeploys.

### Recommended Cloudflare R2 / AWS S3 Setup
1. Create a **private** bucket `heal6-clinical-media` (Block All Public Access enabled — clinical media is only served via backend-authenticated/signed routes).
2. Create an object-scoped IAM / R2 API token limited to `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` (optional) on `arn:aws:s3:::heal6-clinical-media/*`.
   - Note: Heal6 `/health` probes bucket connectivity cleanly with `HeadObject` fallback when `ListBucket` is omitted.
3. Configure bucket lifecycle rules if desired (e.g. noncurrent object expiration or retention compliance) and restrict CORS to `https://doctor.your-heal6-domain.com` and `https://patient.your-heal6-domain.com` (`GET`, `HEAD`).

---

## 4. Transactional Email (Resend), Mobile Push (Expo) & SMS (Twilio)

- **Resend Email (`RESEND_API_KEY`)**: Verify your sending domain in Resend (add SPF, DKIM, and DMARC TXT/CNAME DNS records) and set `SMTP_FROM=noreply@your-heal6-domain.com`. Set `CLINIC_ALERT_EMAILS` to comma-separated on-call podiatry addresses for critical SINBAD >= 4 alerts and bookings.
- **Expo Push Notifications (`EXPO_PUSH_ACCESS_TOKEN`)**: Configure Enhanced Push Security in Expo EAS and set `EXPO_PUSH_ACCESS_TOKEN` so patient review updates & critical notifications deliver reliably.
- **SMS Alerts (`TWILIO_*` or `SMS_WEBHOOK_URL`)**: Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, and `CLINIC_ALERT_PHONES` (comma-separated E.164 numbers like `+15551234567`) for urgent SMS fallback on critical alerts.

---

## 5. Multi-Clinic RBAC & Admin Account Governance

- `HEAL6_CLINIC_ADMIN_INVITE_CODE` provisions `clinic_admin` accounts; `HEAL6_DOCTOR_INVITE_CODE` provisions `attending` physicians.
- For additional clinics, configure `HEAL6_CLINIC_INVITE_CODES` as JSON mapping invite code -> `"<clinic_id>:<role>"`, e.g.:
  ```env
  HEAL6_CLINIC_INVITE_CODES={"CLINIC-NORTH-ADMIN":"north-podiatry:clinic_admin","CLINIC-NORTH-MD":"north-podiatry:attending","CLINIC-NORTH-RN":"north-podiatry:triage_nurse"}
  ```
- Clinic admins manage roles (`clinic_admin`, `attending`, `triage_nurse`) and deactivate departing staff in real time via **Sidebar -> Clinic Staff & RBAC**.
- All clinician-facing routes enforce `clinic_id` tenant isolation.

---

## 6. Automated HTTPS Launch (Caddy + Production Compose Overlay)

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Verify health:
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
curl -fsS https://api.your-heal6-domain.com/ready
```

Both frontend containers (`heal6-doctor-web` and `heal6-patient-app`) run unprivileged on UID `101` (`nginxinc/nginx-unprivileged:1.27-alpine`, port `8080`) and regenerate `/runtime-config.js` at boot (`RUNTIME_API_URL`, `RUNTIME_SENTRY_DSN`, `RUNTIME_ENVIRONMENT`), enabling zero-rebuild image promotion across staging and production.

---

## 7. Database Backups, Disaster Recovery & Observability

- **Automated Postgres Backups**: In `docker-compose.prod.yml`, `heal6-pg-backup` runs [`scripts/backup_postgres.sh`](../scripts/backup_postgres.sh) every `BACKUP_INTERVAL_SECONDS` (default `86400`), writes verified `.sql.gz` snapshots to `postgres_backups`, prunes archives older than `BACKUP_RETENTION_DAYS`, and mirrors snapshots to `BACKUP_S3_URI` when configured.
- **On-Demand Backup**:
  ```bash
  docker compose --profile backup run --rm heal6-pg-backup
  ```
- **Restore Drill** (test on staging periodically):
  ```bash
  POSTGRES_HOST=heal6-postgres POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
    ./scripts/restore_postgres.sh /backups/heal6_heal6_db_YYYYMMDDTHHMMSSZ.sql.gz
  ```
- **Prometheus & Alerts**: Configure Prometheus using [`backend/prometheus/prometheus.yml`](../backend/prometheus/prometheus.yml) and [`backend/prometheus/alerts.yml`](../backend/prometheus/alerts.yml), setting `METRICS_SCRAPE_TOKEN` in production so `/metrics` requires bearer auth.
- **Sentry**: Set `SENTRY_DSN` (backend and `RUNTIME_SENTRY_DSN` for Doctor Portal) to capture unhandled API and React exceptions automatically.
