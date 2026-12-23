#!/bin/sh
set -eu

# Heal6 Automated PostgreSQL Backup Script
# Creates a compressed pg_dump snapshot, prunes old local backups, and optionally mirrors to S3/R2.

PGHOST="${POSTGRES_HOST:-heal6-postgres}"
PGPORT="${POSTGRES_PORT:-5432}"
PGUSER="${POSTGRES_USER:-heal6_admin}"
PGDATABASE="${POSTGRES_DB:-heal6_db}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/heal6_${PGDATABASE}_${STAMP}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp"

echo "[backup] Starting PostgreSQL dump for ${PGDATABASE}@${PGHOST}:${PGPORT}..."
pg_dump \
  --host="$PGHOST" \
  --port="$PGPORT" \
  --username="$PGUSER" \
  --dbname="$PGDATABASE" \
  --no-owner \
  --no-privileges \
  --clean \
  --if-exists | gzip -9 > "$TMP_FILE"

mv "$TMP_FILE" "$OUT_FILE"
gzip -t "$OUT_FILE"
echo "[backup] Verified gzip archive: $OUT_FILE ($(wc -c < "$OUT_FILE") bytes)"

if [ -n "${BACKUP_S3_URI:-}" ] && command -v aws >/dev/null 2>&1; then
  DEST_URI="${BACKUP_S3_URI%/}/$(basename "$OUT_FILE")"
  if [ -n "${S3_ENDPOINT_URL:-}" ]; then
    aws --endpoint-url "$S3_ENDPOINT_URL" s3 cp "$OUT_FILE" "$DEST_URI"
  else
    aws s3 cp "$OUT_FILE" "$DEST_URI"
  fi
  echo "[backup] Uploaded snapshot to $DEST_URI"
fi

# Prune older local backups past retention window
find "$BACKUP_DIR" -type f -name "heal6_${PGDATABASE}_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete || true
echo "[backup] Completed backup cycle (retention: ${RETENTION_DAYS}d)."
