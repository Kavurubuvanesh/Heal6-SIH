#!/bin/sh
set -eu

# Heal6 PostgreSQL Restore Script
# Usage: POSTGRES_PASSWORD=... ./scripts/restore_postgres.sh /backups/heal6_heal6_db_YYYYMMDDTHHMMSSZ.sql.gz

if [ "$#" -lt 1 ] || [ -z "$1" ]; then
  echo "Usage: $0 <path-to-backup.sql.gz>" >&2
  exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "$BACKUP_FILE" ]; then
  echo "ERROR: Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

PGHOST="${POSTGRES_HOST:-heal6-postgres}"
PGPORT="${POSTGRES_PORT:-5432}"
PGUSER="${POSTGRES_USER:-heal6_admin}"
PGDATABASE="${POSTGRES_DB:-heal6_db}"

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"

echo "[restore] Verifying archive integrity for $BACKUP_FILE..."
gzip -t "$BACKUP_FILE"

echo "[restore] Restoring $BACKUP_FILE into ${PGDATABASE}@${PGHOST}:${PGPORT}..."
gunzip -c "$BACKUP_FILE" | psql \
  --host="$PGHOST" \
  --port="$PGPORT" \
  --username="$PGUSER" \
  --dbname="$PGDATABASE" \
  -v ON_ERROR_STOP=1

echo "[restore] Verifying critical operational tables..."
psql \
  --host="$PGHOST" \
  --port="$PGPORT" \
  --username="$PGUSER" \
  --dbname="$PGDATABASE" \
  -c "SELECT COUNT(*) AS patients_count FROM patients; SELECT COUNT(*) AS reports_count FROM mobile_reports;"

echo "[restore] PostgreSQL restore finished cleanly."
