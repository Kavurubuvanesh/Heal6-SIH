"""
Unified Dual-Engine Clinical & Patient Database Layer
=====================================================
Supports BOTH:
  - Local Development: SQLite (`heal6_clinical.db` with WAL + busy_timeout)
  - Public Cloud Production: PostgreSQL / Supabase (`DATABASE_URL=postgresql://...`)

All 9 operational tables (users, profiles, mobile_reports, appointments,
pdf_tokens, doctor_reviews, clinical_audit_log, password_reset_codes,
vascular_referrals) now share the SAME PostgreSQL database as the 4 SQLAlchemy
ORM tables in cloud deployments so zero data is lost on container restarts.
"""

import json
import logging
import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Optional, Dict, List, Tuple

from sqlalchemy import create_engine, text as sa_text
from app.core.config import settings

logger = logging.getLogger("heal6.patient_db")

# Locate local fallback DB (used when DATABASE_URL is SQLite)
DB_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _resolve_sqlite_db_path() -> str:
    explicit = (os.getenv("HEAL6_PATIENT_DB_PATH") or "").strip()
    if explicit:
        return explicit
    sync_url = (settings.sync_database_url or "").strip()
    if sync_url.startswith("sqlite:///"):
        raw_path = sync_url[len("sqlite:///"):].split("?", 1)[0]
        if raw_path and raw_path != ":memory:":
            if os.path.isabs(raw_path):
                return os.path.normpath(raw_path)
            return os.path.normpath(os.path.join(DB_DIR, raw_path))
    return os.path.join(DB_DIR, "heal6_clinical.db")


DB_PATH = _resolve_sqlite_db_path()

# Use PostgreSQL automatically whenever DATABASE_URL points to Postgres (unless a test explicitly overrides HEAL6_PATIENT_DB_PATH)
_USE_POSTGRES = settings.is_postgres and not os.getenv("HEAL6_FORCE_SQLITE_PATIENT_DB")
_PG_ENGINE = None
_PG_ENGINE_LOCK = threading.Lock()
_INIT_DB_LOCK = threading.Lock()
_INITIALIZED_TARGET_KEY: Optional[str] = None

SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT,
  auth_provider TEXT NOT NULL DEFAULT 'email',
  google_sub TEXT UNIQUE,
  consent_accepted_at TEXT DEFAULT '',
  tokens_invalidated_before TEXT DEFAULT '',
  role TEXT DEFAULT '',
  department TEXT DEFAULT '',
  license TEXT DEFAULT '',
  facility TEXT DEFAULT '',
  clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
  clinic_role TEXT NOT NULL DEFAULT 'attending',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  age TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  height_cm TEXT NOT NULL DEFAULT '',
  weight_kg TEXT NOT NULL DEFAULT '',
  blood_group TEXT NOT NULL DEFAULT '',
  diabetes_type TEXT NOT NULL DEFAULT 'type2',
  diabetes_duration_years TEXT NOT NULL DEFAULT '',
  hba1c TEXT NOT NULL DEFAULT '',
  previous_ulcer INTEGER NOT NULL DEFAULT 0,
  symptoms TEXT NOT NULL DEFAULT '',
  allergies TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  emergency_contact TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mobile_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  report_number TEXT UNIQUE NOT NULL,
  assessment_id TEXT UNIQUE NOT NULL,
  patient_identifier TEXT NOT NULL,
  clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
  generated_at TEXT NOT NULL,
  image_path TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  access_code_hash TEXT,
  consent_accepted_at TEXT DEFAULT '',
  consent_version TEXT DEFAULT '',
  payload_json TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  patient_identifier TEXT DEFAULT '',
  patient_name TEXT DEFAULT '',
  clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
  reason TEXT NOT NULL,
  preferred_date TEXT NOT NULL,
  preferred_time TEXT DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'REQUESTED',
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pdf_tokens (
  token TEXT PRIMARY KEY,
  report_number TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  actor_id TEXT DEFAULT '',
  purpose TEXT DEFAULT 'pdf'
);

CREATE TABLE IF NOT EXISTS doctor_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_identifier TEXT NOT NULL,
  report_number TEXT,
  physician_name TEXT NOT NULL,
  doctor_notes TEXT,
  review_status TEXT NOT NULL,
  prescriptions_json TEXT,
  precautions_json TEXT,
  follow_up_date TEXT,
  call_back_days INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clinical_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT '',
  resource_id TEXT NOT NULL DEFAULT '',
  clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vascular_referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_code TEXT NOT NULL UNIQUE,
  patient_id TEXT NOT NULL,
  patient_name TEXT,
  clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
  department TEXT NOT NULL,
  department_label TEXT NOT NULL,
  priority TEXT NOT NULL,
  clinical_notes TEXT NOT NULL,
  physician_name TEXT NOT NULL,
  sinbad_score INTEGER DEFAULT 0,
  wound_area_cm2 REAL DEFAULT 0.0,
  infection_risk_percent REAL DEFAULT 0.0,
  location_label TEXT,
  status TEXT NOT NULL DEFAULT 'DISPATCHED',
  fhir_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_push_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  expo_push_token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'unknown',
  updated_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL DEFAULT 'unknown',
  actor_id TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  revoked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mobile_reports_user_id ON mobile_reports(user_id);
CREATE INDEX IF NOT EXISTS idx_mobile_reports_patient_id ON mobile_reports(patient_identifier);
CREATE INDEX IF NOT EXISTS idx_appointments_user_id ON appointments(user_id);
CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON appointments(patient_identifier);
CREATE INDEX IF NOT EXISTS idx_appointments_preferred_date ON appointments(preferred_date);
CREATE INDEX IF NOT EXISTS idx_doctor_reviews_patient_id ON doctor_reviews(patient_identifier);
CREATE INDEX IF NOT EXISTS idx_doctor_reviews_report_num ON doctor_reviews(report_number);
CREATE INDEX IF NOT EXISTS idx_vascular_referrals_patient_id ON vascular_referrals(patient_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_email ON password_reset_codes(email);
CREATE INDEX IF NOT EXISTS idx_pdf_tokens_report_num ON pdf_tokens(report_number);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON clinical_audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_device_push_tokens_user_id ON device_push_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
"""

POSTGRES_STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'email',
      google_sub TEXT UNIQUE,
      consent_accepted_at TEXT DEFAULT '',
      tokens_invalidated_before TEXT DEFAULT '',
      role TEXT DEFAULT '',
      department TEXT DEFAULT '',
      license TEXT DEFAULT '',
      facility TEXT DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
      clinic_role TEXT NOT NULL DEFAULT 'attending',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS profiles (
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      age TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      date_of_birth TEXT NOT NULL DEFAULT '',
      height_cm TEXT NOT NULL DEFAULT '',
      weight_kg TEXT NOT NULL DEFAULT '',
      blood_group TEXT NOT NULL DEFAULT '',
      diabetes_type TEXT NOT NULL DEFAULT 'type2',
      diabetes_duration_years TEXT NOT NULL DEFAULT '',
      hba1c TEXT NOT NULL DEFAULT '',
      previous_ulcer INTEGER NOT NULL DEFAULT 0,
      symptoms TEXT NOT NULL DEFAULT '',
      allergies TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      emergency_contact TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS mobile_reports (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      report_number TEXT UNIQUE NOT NULL,
      assessment_id TEXT UNIQUE NOT NULL,
      patient_identifier TEXT NOT NULL,
      clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
      generated_at TEXT NOT NULL,
      image_path TEXT NOT NULL,
      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,
      access_code_hash TEXT,
      consent_accepted_at TEXT DEFAULT '',
      consent_version TEXT DEFAULT '',
      payload_json TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS appointments (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      patient_identifier TEXT DEFAULT '',
      patient_name TEXT DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
      reason TEXT NOT NULL,
      preferred_date TEXT NOT NULL,
      preferred_time TEXT DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'REQUESTED',
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS pdf_tokens (
      token TEXT PRIMARY KEY,
      report_number TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      actor_id TEXT DEFAULT '',
      purpose TEXT DEFAULT 'pdf'
    )""",
    """CREATE TABLE IF NOT EXISTS doctor_reviews (
      id BIGSERIAL PRIMARY KEY,
      patient_identifier TEXT NOT NULL,
      report_number TEXT,
      physician_name TEXT NOT NULL,
      doctor_notes TEXT,
      review_status TEXT NOT NULL,
      prescriptions_json TEXT,
      precautions_json TEXT,
      follow_up_date TEXT,
      call_back_days INTEGER,
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS clinical_audit_log (
      id BIGSERIAL PRIMARY KEY,
      actor_role TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT '',
      resource_id TEXT NOT NULL DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS password_reset_codes (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS vascular_referrals (
      id BIGSERIAL PRIMARY KEY,
      referral_code TEXT NOT NULL UNIQUE,
      patient_id TEXT NOT NULL,
      patient_name TEXT,
      clinic_id TEXT NOT NULL DEFAULT 'default-clinic',
      department TEXT NOT NULL,
      department_label TEXT NOT NULL,
      priority TEXT NOT NULL,
      clinical_notes TEXT NOT NULL,
      physician_name TEXT NOT NULL,
      sinbad_score INTEGER DEFAULT 0,
      wound_area_cm2 DOUBLE PRECISION DEFAULT 0.0,
      infection_risk_percent DOUBLE PRECISION DEFAULT 0.0,
      location_label TEXT,
      status TEXT NOT NULL DEFAULT 'DISPATCHED',
      fhir_json TEXT,
      created_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS device_push_tokens (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expo_push_token TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT 'unknown',
      updated_at TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      actor_type TEXT NOT NULL DEFAULT 'unknown',
      actor_id TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS ix_mobile_reports_user_id ON mobile_reports(user_id)",
    "CREATE INDEX IF NOT EXISTS ix_mobile_reports_patient_identifier ON mobile_reports(patient_identifier)",
    "CREATE INDEX IF NOT EXISTS ix_appointments_user_id ON appointments(user_id)",
    "CREATE INDEX IF NOT EXISTS ix_appointments_patient_identifier ON appointments(patient_identifier)",
    "CREATE INDEX IF NOT EXISTS ix_appointments_preferred_date ON appointments(preferred_date)",
    "CREATE INDEX IF NOT EXISTS ix_doctor_reviews_patient_identifier ON doctor_reviews(patient_identifier)",
    "CREATE INDEX IF NOT EXISTS ix_doctor_reviews_report_number ON doctor_reviews(report_number)",
    "CREATE INDEX IF NOT EXISTS ix_vascular_referrals_patient_id ON vascular_referrals(patient_id)",
    "CREATE INDEX IF NOT EXISTS ix_password_reset_codes_user_id ON password_reset_codes(user_id)",
    "CREATE INDEX IF NOT EXISTS ix_password_reset_codes_email ON password_reset_codes(email)",
    "CREATE INDEX IF NOT EXISTS ix_pdf_tokens_report_number ON pdf_tokens(report_number)",
    "CREATE INDEX IF NOT EXISTS ix_clinical_audit_log_created_at ON clinical_audit_log(created_at)",
    "CREATE INDEX IF NOT EXISTS ix_device_push_tokens_user_id ON device_push_tokens(user_id)",
    "CREATE INDEX IF NOT EXISTS ix_revoked_tokens_expires_at ON revoked_tokens(expires_at)",
]

# Tables that have an auto-generated numeric `id` column (for Postgres INSERT ... RETURNING id)
_TABLES_WITH_ID = {
    "users",
    "mobile_reports",
    "appointments",
    "doctor_reviews",
    "clinical_audit_log",
    "password_reset_codes",
    "vascular_referrals",
    "device_push_tokens",
}


class RowDict(dict):
    """Dict-like row supporting both row['col'], row[0], and row.keys() cleanly across SQLite and Postgres."""

    def __init__(self, mapping: Dict[str, Any]):
        super().__init__(mapping)
        self._values = list(mapping.values())

    def __getitem__(self, key):
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


def _get_pg_engine():
    global _PG_ENGINE
    if _PG_ENGINE is None:
        with _PG_ENGINE_LOCK:
            if _PG_ENGINE is None:
                try:
                    pool_size = max(2, int(os.getenv("PATIENT_DB_POOL_SIZE", "5") or "5"))
                except ValueError:
                    pool_size = 5
                try:
                    max_overflow = max(2, int(os.getenv("PATIENT_DB_MAX_OVERFLOW", "10") or "10"))
                except ValueError:
                    max_overflow = 10
                _PG_ENGINE = create_engine(
                    settings.sync_database_url,
                    connect_args={"connect_timeout": 10},
                    pool_size=pool_size,
                    max_overflow=max_overflow,
                    pool_timeout=15,
                    pool_pre_ping=True,
                    pool_recycle=300,
                    future=True,
                )
    return _PG_ENGINE


def check_patient_db_connectivity() -> bool:
    """Verifies live operational DB connectivity and schema reachability for /health and /ready."""
    try:
        if _USE_POSTGRES:
            eng = _get_pg_engine()
            with eng.connect() as conn:
                conn.execute(sa_text("SELECT 1"))
                conn.execute(sa_text("SELECT 1 FROM users LIMIT 1"))
            return True
        with connect() as conn:
            conn.execute("SELECT 1").fetchone()
            conn.execute("SELECT 1 FROM users LIMIT 1").fetchone()
        return True
    except Exception as exc:
        logger.error("Operational patient_db connectivity check failed: %s", exc)
        return False


def dispose_pg_engine() -> None:
    global _PG_ENGINE
    with _PG_ENGINE_LOCK:
        if _PG_ENGINE is not None:
            try:
                _PG_ENGINE.dispose()
            except Exception:
                pass
            _PG_ENGINE = None


def _translate_sql_for_postgres(sql: str, params: tuple, want_returning_id: bool = False):
    """
    Safely converts SQLite-style `?` placeholders and `INSERT OR IGNORE` statements
    to PostgreSQL-compatible SQLAlchemy named parameters (`:p0`, `:p1`, ...).
    """
    pg_sql = sql.strip()
    is_insert_or_ignore = bool(re.match(r"^INSERT\s+OR\s+IGNORE\s+INTO\s+", pg_sql, re.IGNORECASE))
    if is_insert_or_ignore:
        pg_sql = re.sub(r"^INSERT\s+OR\s+IGNORE\s+INTO\s+", "INSERT INTO ", pg_sql, count=1, flags=re.IGNORECASE)

    # Convert double-quoted empty strings `!= ""` to single-quoted `!= ''`
    pg_sql = pg_sql.replace('!= ""', "!= ''").replace('= ""', "= ''")

    # Replace `?` placeholders outside single-quoted string literals
    out_chars: List[str] = []
    in_single_quote = False
    p_idx = 0
    i = 0
    n = len(pg_sql)
    while i < n:
        ch = pg_sql[i]
        if ch == "'":
            in_single_quote = not in_single_quote
            out_chars.append(ch)
        elif ch == "?" and not in_single_quote:
            out_chars.append(f":p{p_idx}")
            p_idx += 1
        else:
            out_chars.append(ch)
        i += 1
    pg_sql = "".join(out_chars)

    if is_insert_or_ignore and "ON CONFLICT" not in pg_sql.upper():
        pg_sql = f"{pg_sql} ON CONFLICT DO NOTHING"

    if want_returning_id and pg_sql.upper().startswith("INSERT INTO") and "RETURNING" not in pg_sql.upper():
        m = re.match(r"^INSERT\s+INTO\s+([A-Za-z0-9_]+)", pg_sql, re.IGNORECASE)
        if m and m.group(1).lower() in _TABLES_WITH_ID:
            pg_sql = f"{pg_sql} RETURNING id"

    bind_dict = {f"p{idx}": val for idx, val in enumerate(params)}
    return pg_sql, bind_dict


@contextmanager
def connect():
    """Low-level SQLite connection context manager (for local SQLite operations)."""
    conn = sqlite3.connect(DB_PATH, timeout=60.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA busy_timeout=60000;")
        conn.execute("PRAGMA foreign_keys=ON;")
    except Exception:
        pass
    try:
        yield conn
    finally:
        conn.close()


def init_patient_db(force: bool = False):
    """
    Initializes all operational clinical/patient tables & indexes ONCE per DB target.
    Uses a process-level mutex and PostgreSQL transaction advisory lock + savepoints
    so concurrent worker boots never abort DDL transactions.
    """
    global _INITIALIZED_TARGET_KEY
    target_key = f"pg:{settings.sync_database_url}" if _USE_POSTGRES else f"sqlite:{DB_PATH}"
    if not force and _INITIALIZED_TARGET_KEY == target_key:
        if _USE_POSTGRES or os.path.exists(DB_PATH):
            return

    with _INIT_DB_LOCK:
        if not force and _INITIALIZED_TARGET_KEY == target_key:
            if _USE_POSTGRES or os.path.exists(DB_PATH):
                return

        if _USE_POSTGRES:
            eng = _get_pg_engine()
            with eng.begin() as conn:
                try:
                    with conn.begin_nested():
                        conn.execute(sa_text("SELECT pg_advisory_xact_lock(64206420)"))
                except Exception:
                    pass
                for stmt in POSTGRES_STATEMENTS:
                    conn.execute(sa_text(stmt))
                for col_sql in [
                    "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS patient_identifier TEXT DEFAULT ''",
                    "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS patient_name TEXT DEFAULT ''",
                    "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS preferred_time TEXT DEFAULT ''",
                    "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'REQUESTED'",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_accepted_at TEXT DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_invalidated_before TEXT DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS department TEXT DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS license TEXT DEFAULT ''",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS facility TEXT DEFAULT ''",
                    "ALTER TABLE mobile_reports ADD COLUMN IF NOT EXISTS access_code_hash TEXT",
                    "ALTER TABLE mobile_reports ADD COLUMN IF NOT EXISTS consent_accepted_at TEXT DEFAULT ''",
                    "ALTER TABLE mobile_reports ADD COLUMN IF NOT EXISTS consent_version TEXT DEFAULT ''",
                    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS hba1c TEXT NOT NULL DEFAULT ''",
                    "ALTER TABLE pdf_tokens ADD COLUMN IF NOT EXISTS actor_id TEXT DEFAULT ''",
                    "ALTER TABLE pdf_tokens ADD COLUMN IF NOT EXISTS purpose TEXT DEFAULT 'pdf'",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS clinic_role TEXT NOT NULL DEFAULT 'attending'",
                    "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active INTEGER NOT NULL DEFAULT 1",
                    "ALTER TABLE appointments ADD COLUMN IF NOT EXISTS clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                    "ALTER TABLE mobile_reports ADD COLUMN IF NOT EXISTS clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                    "ALTER TABLE vascular_referrals ADD COLUMN IF NOT EXISTS clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                    "ALTER TABLE clinical_audit_log ADD COLUMN IF NOT EXISTS clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                ]:
                    try:
                        with conn.begin_nested():
                            conn.execute(sa_text(col_sql))
                    except Exception:
                        pass
                _seed_production_doctor_in_conn(conn, is_postgres=True)
            _INITIALIZED_TARGET_KEY = target_key
            return

        for attempt in range(5):
            try:
                with connect() as conn:
                    conn.executescript(SQLITE_SCHEMA)
                    for col_sql in [
                        "ALTER TABLE appointments ADD COLUMN patient_identifier TEXT DEFAULT ''",
                        "ALTER TABLE appointments ADD COLUMN patient_name TEXT DEFAULT ''",
                        "ALTER TABLE appointments ADD COLUMN preferred_time TEXT DEFAULT ''",
                        "ALTER TABLE appointments ADD COLUMN status TEXT NOT NULL DEFAULT 'REQUESTED'",
                        "ALTER TABLE users ADD COLUMN consent_accepted_at TEXT DEFAULT ''",
                        "ALTER TABLE users ADD COLUMN tokens_invalidated_before TEXT DEFAULT ''",
                        "ALTER TABLE users ADD COLUMN role TEXT DEFAULT ''",
                        "ALTER TABLE users ADD COLUMN department TEXT DEFAULT ''",
                        "ALTER TABLE users ADD COLUMN license TEXT DEFAULT ''",
                        "ALTER TABLE users ADD COLUMN facility TEXT DEFAULT ''",
                        "ALTER TABLE mobile_reports ADD COLUMN access_code_hash TEXT",
                        "ALTER TABLE mobile_reports ADD COLUMN consent_accepted_at TEXT DEFAULT ''",
                        "ALTER TABLE mobile_reports ADD COLUMN consent_version TEXT DEFAULT ''",
                        "ALTER TABLE profiles ADD COLUMN hba1c TEXT NOT NULL DEFAULT ''",
                        "ALTER TABLE pdf_tokens ADD COLUMN actor_id TEXT DEFAULT ''",
                        "ALTER TABLE pdf_tokens ADD COLUMN purpose TEXT DEFAULT 'pdf'",
                        "ALTER TABLE users ADD COLUMN clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                        "ALTER TABLE users ADD COLUMN clinic_role TEXT NOT NULL DEFAULT 'attending'",
                        "ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1",
                        "ALTER TABLE appointments ADD COLUMN clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                        "ALTER TABLE mobile_reports ADD COLUMN clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                        "ALTER TABLE vascular_referrals ADD COLUMN clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                        "ALTER TABLE clinical_audit_log ADD COLUMN clinic_id TEXT NOT NULL DEFAULT 'default-clinic'",
                    ]:
                        try:
                            conn.execute(col_sql)
                        except sqlite3.OperationalError:
                            pass

                    # Migrate legacy mobile_reports table if user_id still has NOT NULL constraint
                    cols = conn.execute("PRAGMA table_info(mobile_reports)").fetchall()
                    user_id_col = next((c for c in cols if c["name"] == "user_id"), None)
                    if user_id_col and user_id_col["notnull"] == 1:
                        conn.execute("PRAGMA foreign_keys=OFF;")
                        conn.executescript(
                            """
                            CREATE TABLE mobile_reports_new (
                              id INTEGER PRIMARY KEY AUTOINCREMENT,
                              user_id INTEGER,
                              report_number TEXT UNIQUE NOT NULL,
                              assessment_id TEXT UNIQUE NOT NULL,
                              patient_identifier TEXT NOT NULL,
                              generated_at TEXT NOT NULL,
                              image_path TEXT NOT NULL,
                              latitude REAL,
                              longitude REAL,
                              access_code_hash TEXT,
                              consent_accepted_at TEXT DEFAULT '',
                              consent_version TEXT DEFAULT '',
                              payload_json TEXT NOT NULL,
                              FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                            );
                            INSERT INTO mobile_reports_new(
                              id, user_id, report_number, assessment_id, patient_identifier,
                              generated_at, image_path, latitude, longitude,
                              access_code_hash, consent_accepted_at, consent_version, payload_json
                            )
                            SELECT id, user_id, report_number, assessment_id, patient_identifier,
                                   generated_at, image_path, latitude, longitude,
                                   access_code_hash,
                                   COALESCE(consent_accepted_at, ''),
                                   COALESCE(consent_version, ''),
                                   payload_json
                            FROM mobile_reports;
                            DROP TABLE mobile_reports;
                            ALTER TABLE mobile_reports_new RENAME TO mobile_reports;
                            CREATE INDEX IF NOT EXISTS idx_mobile_reports_user_id ON mobile_reports(user_id);
                            CREATE INDEX IF NOT EXISTS idx_mobile_reports_patient_id ON mobile_reports(patient_identifier);
                            """
                        )
                        conn.execute("PRAGMA foreign_keys=ON;")

                    # Migrate legacy appointments table if user_id still has NOT NULL constraint (allows walk-in Patient Web bookings!)
                    appt_cols = conn.execute("PRAGMA table_info(appointments)").fetchall()
                    appt_uid_col = next((c for c in appt_cols if c["name"] == "user_id"), None)
                    if appt_uid_col and appt_uid_col["notnull"] == 1:
                        conn.execute("PRAGMA foreign_keys=OFF;")
                        conn.executescript(
                            """
                            CREATE TABLE appointments_new (
                              id INTEGER PRIMARY KEY AUTOINCREMENT,
                              user_id INTEGER,
                              patient_identifier TEXT DEFAULT '',
                              patient_name TEXT DEFAULT '',
                              reason TEXT NOT NULL,
                              preferred_date TEXT NOT NULL,
                              preferred_time TEXT DEFAULT '',
                              notes TEXT NOT NULL DEFAULT '',
                              status TEXT NOT NULL DEFAULT 'CONFIRMED',
                              created_at TEXT NOT NULL,
                              FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                            );
                            INSERT INTO appointments_new(
                              id, user_id, patient_identifier, patient_name, reason,
                              preferred_date, preferred_time, notes, status, created_at
                            )
                            SELECT id, user_id,
                                   COALESCE(patient_identifier, ''),
                                   COALESCE(patient_name, ''),
                                   reason, preferred_date,
                                   COALESCE(preferred_time, ''),
                                   COALESCE(notes, ''),
                                   COALESCE(status, 'CONFIRMED'),
                                   created_at
                            FROM appointments;
                            DROP TABLE appointments;
                            ALTER TABLE appointments_new RENAME TO appointments;
                            CREATE INDEX IF NOT EXISTS idx_appointments_user_id ON appointments(user_id);
                            CREATE INDEX IF NOT EXISTS idx_appointments_patient_id ON appointments(patient_identifier);
                            CREATE INDEX IF NOT EXISTS idx_appointments_preferred_date ON appointments(preferred_date);
                            """
                        )
                        conn.execute("PRAGMA foreign_keys=ON;")

                    _seed_production_doctor_in_conn(conn, is_postgres=False)
                    conn.commit()
                    _INITIALIZED_TARGET_KEY = target_key
                    break
            except sqlite3.OperationalError as e:
                if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                    time.sleep(0.2 * (attempt + 1))
                    continue
                raise


def _seed_production_doctor_in_conn(conn, *, is_postgres: bool) -> None:
    """
    Persists HEAL6_SEED_DOCTOR_PASSWORD's dr.sharma@heal6.health account into `users`
    on initialization using INSERT OR IGNORE / ON CONFLICT DO NOTHING so password resets
    persisted in DB are never overwritten on container restart.
    """
    seed_pw = (os.getenv("HEAL6_SEED_DOCTOR_PASSWORD") or "").strip()
    if not seed_pw:
        return
    try:
        import bcrypt
        pw_hash = bcrypt.hashpw(seed_pw.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")
        now_iso = datetime.now(timezone.utc).isoformat()
        params = (
            "dr.sharma@heal6.health",
            "Dr. Sharma",
            pw_hash,
            "doctor",
            "Consultant Endocrinologist & DFU Specialist",
            "Endocrinology & Diabetic Foot Unit (Suite B)",
            "MED-IND-2018-84920",
            "Heal6 Podiatric & Limb Preservation Center",
            "default-clinic",
            "clinic_admin",
            1,
            now_iso,
        )
        if is_postgres:
            sql_pg, bind = _translate_sql_for_postgres(
                "INSERT OR IGNORE INTO users(email, name, password_hash, auth_provider, role, department, license, facility, clinic_id, clinic_role, is_active, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params,
                want_returning_id=False,
            )
            with conn.begin_nested():
                conn.execute(sa_text(sql_pg), bind)
        else:
            conn.execute(
                "INSERT OR IGNORE INTO users(email, name, password_hash, auth_provider, role, department, license, facility, clinic_id, clinic_role, is_active, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params,
            )
    except Exception as exc:
        logger.warning("Could not persist seeded doctor record: %s", exc)


def _parse_phone(raw: str) -> Tuple[str, str]:
    text = (raw or "").strip()
    digits = re.sub(r"\D", "", text)
    prefix = digits[:-10] if (text.startswith("+") and len(digits) > 10) else ""
    return prefix, digits


def resolve_mobile_user_by_contact(email: str = "", phone: str = "") -> Optional[int]:
    """
    Resolves a single registered mobile patient user_id by exact email or unambiguous
    phone match. Rejects short 7-digit vs 10-digit suffix overlaps, conflicting
    country codes (+1 vs +91), and ambiguous multi-account shared family phones.
    """
    clean_email = (email or "").strip().lower()
    if clean_email and "@" in clean_email:
        row = fetchone(
            "SELECT id FROM users WHERE LOWER(email) = ? AND auth_provider != 'doctor' LIMIT 1",
            (clean_email,),
        )
        if row:
            return int(row["id"])
    q_prefix, q_digits = _parse_phone(phone)
    if len(q_digits) >= 7:
        last4 = q_digits[-4:]
        rows = fetchall(
            """SELECT user_id, phone FROM profiles
               WHERE phone != ''
                 AND REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), ')', ''), '(', '') LIKE ?""",
            (f"%{last4}",),
        )
        matched_uids = set()
        for r in rows:
            s_prefix, s_digits = _parse_phone(str(r["phone"] or ""))
            if len(s_digits) < 7:
                continue
            if q_prefix and s_prefix and q_prefix != s_prefix:
                continue
            exact_match = s_digits == q_digits
            national_match = (
                len(q_digits) >= 10
                and len(s_digits) >= 10
                and q_digits[-10:] == s_digits[-10:]
            )
            if exact_match or national_match:
                matched_uids.add(int(r["user_id"]))
        if len(matched_uids) == 1:
            return next(iter(matched_uids))
    return None


def get_owned_patient_identifiers(user_id: int) -> List[str]:
    """Returns all distinct patient_identifiers (MRNs) owned by mobile user_id (portable SQLite & Postgres)."""
    pid_set = {f"PT-{user_id}", f"PT-U{user_id:05d}"}
    for row in fetchall(
        "SELECT DISTINCT patient_identifier FROM mobile_reports WHERE user_id = ? AND patient_identifier IS NOT NULL",
        (user_id,),
    ):
        val = str(row["patient_identifier"] or "").strip()
        if val:
            pid_set.add(val)
    for row in fetchall(
        "SELECT DISTINCT patient_identifier FROM appointments WHERE user_id = ? AND patient_identifier IS NOT NULL",
        (user_id,),
    ):
        val = str(row["patient_identifier"] or "").strip()
        if val:
            pid_set.add(val)
    return sorted(pid_set)


def resolve_mobile_user_id(patient_identifier: str, patient_name: str = "") -> Optional[int]:
    """
    Resolves the authenticated mobile user_id owning a given patient_identifier (MRN)
    strictly by exact MRN/canonical ID (never by fuzzy/name-only matching, which can
    leak clinic scans onto another patient who shares the same name).
    """
    pid = (patient_identifier or "").strip()
    if pid:
        row = fetchone(
            "SELECT user_id FROM mobile_reports WHERE patient_identifier = ? AND user_id IS NOT NULL ORDER BY id DESC LIMIT 1",
            (pid,),
        )
        if row and row["user_id"] is not None:
            return int(row["user_id"])

        row_ci = fetchone(
            "SELECT user_id FROM mobile_reports WHERE LOWER(patient_identifier) = LOWER(?) AND user_id IS NOT NULL ORDER BY id DESC LIMIT 1",
            (pid,),
        )
        if row_ci and row_ci["user_id"] is not None:
            return int(row_ci["user_id"])

        m = re.fullmatch(r"pt-(?:u0*)?(\d+)", pid.lower())
        if m:
            candidate_uid = int(m.group(1))
            u_row = fetchone("SELECT id FROM users WHERE id = ? AND auth_provider != 'doctor' LIMIT 1", (candidate_uid,))
            if u_row:
                return candidate_uid

    return None


def execute_rowcount(sql: str, params: tuple = ()) -> int:
    """Executes an UPDATE/DELETE statement and returns the affected rowcount atomically."""
    if _USE_POSTGRES:
        pg_sql, bind = _translate_sql_for_postgres(sql, params, want_returning_id=False)
        eng = _get_pg_engine()
        with eng.begin() as conn:
            res = conn.execute(sa_text(pg_sql), bind)
            return int(res.rowcount or 0)

    last_err = None
    for attempt in range(5):
        try:
            with connect() as conn:
                cur = conn.cursor()
                cur.execute(sql, params)
                conn.commit()
                return int(cur.rowcount or 0)
        except sqlite3.OperationalError as e:
            last_err = e
            if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                time.sleep(0.2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err
    return 0


def execute(sql: str, params: tuple = ()) -> int:
    if _USE_POSTGRES:
        pg_sql, bind = _translate_sql_for_postgres(sql, params, want_returning_id=True)
        eng = _get_pg_engine()
        with eng.begin() as conn:
            res = conn.execute(sa_text(pg_sql), bind)
            if res.returns_rows:
                first = res.fetchone()
                return int(first[0]) if first and first[0] is not None else 0
            return int(res.rowcount or 0)

    last_err = None
    for attempt in range(5):
        try:
            with connect() as conn:
                cur = conn.cursor()
                cur.execute(sql, params)
                conn.commit()
                return cur.lastrowid or 0
        except sqlite3.OperationalError as e:
            last_err = e
            if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                time.sleep(0.2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err
    return 0


def fetchone(sql: str, params: tuple = ()) -> Optional[Any]:
    if _USE_POSTGRES:
        pg_sql, bind = _translate_sql_for_postgres(sql, params, want_returning_id=False)
        eng = _get_pg_engine()
        with eng.connect() as conn:
            row = conn.execute(sa_text(pg_sql), bind).mappings().fetchone()
            return RowDict(dict(row)) if row is not None else None

    last_err = None
    for attempt in range(5):
        try:
            with connect() as conn:
                cur = conn.cursor()
                cur.execute(sql, params)
                return cur.fetchone()
        except sqlite3.OperationalError as e:
            last_err = e
            if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                time.sleep(0.2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err
    return None


def fetchall(sql: str, params: tuple = ()) -> List[Any]:
    if _USE_POSTGRES:
        pg_sql, bind = _translate_sql_for_postgres(sql, params, want_returning_id=False)
        eng = _get_pg_engine()
        with eng.connect() as conn:
            rows = conn.execute(sa_text(pg_sql), bind).mappings().fetchall()
            return [RowDict(dict(r)) for r in rows]

    last_err = None
    for attempt in range(5):
        try:
            with connect() as conn:
                cur = conn.cursor()
                cur.execute(sql, params)
                return cur.fetchall()
        except sqlite3.OperationalError as e:
            last_err = e
            if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                time.sleep(0.2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err
    return []


def profile_dict(user_id: int) -> Optional[Dict[str, Any]]:
    row = fetchone("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    user_row = fetchone("SELECT id, email, name FROM users WHERE id = ?", (user_id,))
    user_email = user_row["email"] if user_row else ""
    if not row:
        if user_row:
            return {
                "id": user_id,
                "email": user_email,
                "name": user_row["name"] or "",
                "age": "",
                "gender": "",
                "dateOfBirth": "",
                "heightCm": "",
                "weightKg": "",
                "bloodGroup": "",
                "diabetesType": "type2",
                "diabetesDurationYears": "",
                "hba1c": "",
                "previousUlcer": False,
                "symptoms": [],
                "allergies": "",
                "phone": "",
                "emergencyContact": "",
            }
        return None
    return {
        "id": user_id,
        "email": user_email,
        "name": row["name"],
        "age": row["age"],
        "gender": row["gender"],
        "dateOfBirth": row["date_of_birth"],
        "heightCm": row["height_cm"],
        "weightKg": row["weight_kg"],
        "bloodGroup": row["blood_group"],
        "diabetesType": row["diabetes_type"],
        "diabetesDurationYears": row["diabetes_duration_years"],
        "hba1c": row["hba1c"] if "hba1c" in row.keys() else "",
        "previousUlcer": bool(row["previous_ulcer"]),
        "symptoms": [s.strip() for s in row["symptoms"].split(",") if s.strip()] if row["symptoms"] else [],
        "allergies": row["allergies"],
        "phone": row["phone"],
        "emergencyContact": row["emergency_contact"],
    }


def record_audit_event(
    actor_role: str,
    actor_id: str,
    actor_name: str,
    action: str,
    resource_type: str = "",
    resource_id: str = "",
    details: Optional[Dict[str, Any]] = None,
    ip_address: str = "",
    clinic_id: str = "default-clinic",
) -> None:
    """Appends an immutable entry to clinical_audit_log (best-effort, never breaks primary workflow)."""
    try:
        now_iso = datetime.now(timezone.utc).isoformat()
        clean_clinic = str(clinic_id or "default-clinic").strip() or "default-clinic"
        execute(
            """INSERT INTO clinical_audit_log(
                   actor_role, actor_id, actor_name, action,
                   resource_type, resource_id, clinic_id, details_json, ip_address, created_at
               ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                str(actor_role or "unknown"),
                str(actor_id or ""),
                str(actor_name or ""),
                str(action or ""),
                str(resource_type or ""),
                str(resource_id or ""),
                clean_clinic,
                json.dumps(details or {}),
                str(ip_address or ""),
                now_iso,
            ),
        )
    except Exception:
        pass


def list_audit_events(limit: int = 100, clinic_id: Optional[str] = None) -> List[Dict[str, Any]]:
    try:
        safe_limit = max(1, min(int(limit or 100), 500))
        if clinic_id:
            rows = fetchall(
                "SELECT * FROM clinical_audit_log WHERE clinic_id = ? ORDER BY id DESC LIMIT ?",
                (str(clinic_id).strip(), safe_limit),
            )
        else:
            rows = fetchall(
                "SELECT * FROM clinical_audit_log ORDER BY id DESC LIMIT ?",
                (safe_limit,),
            )
        return [
            {
                "id": r["id"],
                "actorRole": r["actor_role"],
                "actorId": r["actor_id"],
                "actorName": r["actor_name"],
                "action": r["action"],
                "resourceType": r["resource_type"],
                "resourceId": r["resource_id"],
                "clinicId": r["clinic_id"] if "clinic_id" in r.keys() else "default-clinic",
                "details": json.loads(r["details_json"] or "{}"),
                "ipAddress": r["ip_address"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    except Exception:
        return []


def _purge_reverify_photos_sync(
    patient_ids: List[str],
    extra_storage_keys: Optional[List[str]] = None,
) -> int:
    from app.services.object_storage import object_storage, UPLOAD_ROOT

    deleted = 0
    seen_keys = set()
    for raw_key in (extra_storage_keys or []):
        k = str(raw_key or "").strip()
        if not k or k in seen_keys:
            continue
        seen_keys.add(k)
        if object_storage.delete_object(k):
            deleted += 1

    for pid in patient_ids:
        safe_pid = re.sub(r"[^\w\-]", "_", str(pid or "")).strip("_")
        if not safe_pid:
            continue
        local_dir = UPLOAD_ROOT / safe_pid
        if local_dir.is_dir():
            for p in local_dir.glob("reverify_*"):
                rel_k = f"uploads/{safe_pid}/{p.name}"
                if rel_k not in seen_keys and object_storage.delete_object(rel_k):
                    deleted += 1
                    seen_keys.add(rel_k)
    return deleted


def _run_in_tx(fn):
    """Runs `fn(exec_fn)` inside a single atomic transaction on PostgreSQL or SQLite."""
    if _USE_POSTGRES:
        eng = _get_pg_engine()
        with eng.begin() as conn:
            def _pg_exec(sql: str, params: tuple = ()):
                pg_sql, bind = _translate_sql_for_postgres(sql, params, want_returning_id=False)
                conn.execute(sa_text(pg_sql), bind)
            return fn(_pg_exec)

    last_err = None
    for attempt in range(5):
        try:
            with connect() as conn:
                def _sqlite_exec(sql: str, params: tuple = ()):
                    conn.execute(sql, params)
                res = fn(_sqlite_exec)
                conn.commit()
                return res
        except sqlite3.OperationalError as e:
            last_err = e
            if ("locked" in str(e).lower() or "busy" in str(e).lower()) and attempt < 4:
                time.sleep(0.2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err


def _scrub_audit_pii_with_exec(
    exec_fn,
    user_id: Optional[int],
    patient_ids: List[str],
    user_email: str = "",
) -> None:
    anon_id = f"deleted-user-{user_id}" if user_id is not None else "deleted-walkin"
    if user_id is not None:
        exec_fn(
            """UPDATE clinical_audit_log
               SET actor_id = ?, actor_name = '', ip_address = '', details_json = '{}'
               WHERE actor_role IN ('patient', 'web_patient', 'anonymous')
                 AND actor_id = ?""",
            (anon_id, str(user_id)),
        )
    if user_email and user_email.strip():
        exec_fn(
            """UPDATE clinical_audit_log
               SET actor_id = ?, actor_name = '', resource_id = ?, ip_address = '', details_json = '{}'
               WHERE actor_role IN ('patient', 'web_patient', 'anonymous')
                 AND LOWER(TRIM(actor_id)) = LOWER(TRIM(?))""",
            (anon_id, anon_id, user_email.strip()),
        )
    for pid in patient_ids:
        clean_pid = str(pid or "").strip()
        if not clean_pid:
            continue
        exec_fn(
            """UPDATE clinical_audit_log
               SET actor_id = ?, actor_name = '', ip_address = '', details_json = '{}'
               WHERE actor_role IN ('patient', 'web_patient', 'anonymous')
                 AND LOWER(TRIM(actor_id)) = LOWER(TRIM(?))""",
            (anon_id, clean_pid),
        )


def scrub_deleted_patient_audit_pii(
    user_id: Optional[int],
    patient_ids: List[str],
    user_email: str = "",
) -> None:
    """Anonymizes personal identifiers in clinical_audit_log upon PHI deletion."""
    _scrub_audit_pii_with_exec(execute, user_id, patient_ids, user_email)


def delete_patient_account_data(
    user_id: int,
    extra_storage_keys: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Permanently deletes an authenticated mobile patient's account, profile,
    screening reports, PDF tokens, appointments, referrals, re-verification photos,
    password reset codes, push tokens, and stored files across local/cloud object
    storage inside a single atomic SQL transaction, then purges object storage and
    anonymizes PII in audit logs.
    """
    from app.services.object_storage import object_storage

    user_row = fetchone("SELECT email FROM users WHERE id = ? LIMIT 1", (user_id,))
    user_email = str(user_row["email"] or "").strip() if user_row else ""

    reps = fetchall(
        "SELECT report_number, patient_identifier, image_path FROM mobile_reports WHERE user_id = ?",
        (user_id,),
    )
    patient_ids = sorted({
        *get_owned_patient_identifiers(user_id),
        *(str(r["patient_identifier"]).strip() for r in reps if r["patient_identifier"]),
    })
    appts = fetchall("SELECT id FROM appointments WHERE user_id = ?", (user_id,))
    deleted_reports = len(reps)
    deleted_appointments = len(appts)

    def _sql_tx(exec_fn):
        for r in reps:
            rep_num = r["report_number"]
            if rep_num:
                exec_fn("DELETE FROM pdf_tokens WHERE UPPER(report_number) = UPPER(?)", (rep_num,))
                exec_fn("DELETE FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?)", (rep_num,))
        for pid in patient_ids:
            exec_fn("DELETE FROM doctor_reviews WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?))", (pid,))
            exec_fn("DELETE FROM vascular_referrals WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?))", (pid,))
            exec_fn(
                "DELETE FROM appointments WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND (user_id IS NULL OR user_id = ?)",
                (pid, user_id),
            )
        exec_fn("DELETE FROM appointments WHERE user_id = ?", (user_id,))
        exec_fn("DELETE FROM password_reset_codes WHERE user_id = ?", (user_id,))
        exec_fn("DELETE FROM device_push_tokens WHERE user_id = ?", (user_id,))
        exec_fn("DELETE FROM mobile_reports WHERE user_id = ?", (user_id,))
        exec_fn("DELETE FROM profiles WHERE user_id = ?", (user_id,))
        exec_fn("DELETE FROM users WHERE id = ?", (user_id,))
        exec_fn("DELETE FROM revoked_tokens WHERE actor_type = 'patient' AND actor_id = ?", (str(user_id),))
        _scrub_audit_pii_with_exec(exec_fn, user_id, patient_ids, user_email)

    _run_in_tx(_sql_tx)

    deleted_files = 0
    for r in reps:
        rep_num = r["report_number"]
        if rep_num and object_storage.delete_object(f"reports/{rep_num}.pdf"):
            deleted_files += 1
        img_raw = r["image_path"]
        if img_raw and object_storage.delete_object(img_raw):
            deleted_files += 1
    deleted_files += _purge_reverify_photos_sync(patient_ids, extra_storage_keys)

    return {
        "deletedReports": deleted_reports,
        "deletedAppointments": deleted_appointments,
        "deletedFiles": deleted_files,
        "patientIdentifiers": patient_ids,
    }


def delete_walkin_report_data(
    report_number: str,
    extra_storage_keys: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Permanently deletes a walk-in (unregistered web) patient's screening report,
    associated wound photo/PDF/reverify objects, reviews, tokens, and (if no other
    reports remain for that walk-in patient_identifier) appointments and referrals,
    using an atomic SQL transaction.
    """
    from app.services.object_storage import object_storage

    rep_clean = (report_number or "").strip().upper()
    row = fetchone(
        "SELECT report_number, assessment_id, user_id, patient_identifier, image_path FROM mobile_reports WHERE UPPER(report_number) = ? LIMIT 1",
        (rep_clean,),
    )
    if not row:
        return {"found": False}
    if row["user_id"] is not None:
        return {"found": True, "isRegisteredUserReport": True}

    actual_rep = str(row["report_number"])
    deleted_assessment_id = str(row["assessment_id"] or "").strip()
    pid = str(row["patient_identifier"] or "").strip()

    remaining_before = fetchone(
        "SELECT COUNT(*) AS cnt FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND UPPER(report_number) != UPPER(?)",
        (pid, actual_rep),
    )
    remaining_count = int(remaining_before["cnt"]) if remaining_before else 0
    delete_chart = remaining_count == 0 and bool(pid)
    deleted_appointments = 0
    if delete_chart:
        appts = fetchall(
            "SELECT id FROM appointments WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND user_id IS NULL",
            (pid,),
        )
        deleted_appointments = len(appts)

    def _sql_tx(exec_fn):
        exec_fn("DELETE FROM pdf_tokens WHERE UPPER(report_number) = UPPER(?)", (actual_rep,))
        exec_fn("DELETE FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?)", (actual_rep,))
        exec_fn("DELETE FROM mobile_reports WHERE UPPER(report_number) = UPPER(?)", (actual_rep,))
        if delete_chart:
            exec_fn("DELETE FROM appointments WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND user_id IS NULL", (pid,))
            exec_fn("DELETE FROM doctor_reviews WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?))", (pid,))
            exec_fn("DELETE FROM vascular_referrals WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?))", (pid,))
            exec_fn("DELETE FROM revoked_tokens WHERE actor_type = 'web_patient' AND LOWER(TRIM(actor_id)) = LOWER(TRIM(?))", (pid,))
            _scrub_audit_pii_with_exec(exec_fn, None, [pid])

    _run_in_tx(_sql_tx)

    deleted_files = 0
    if object_storage.delete_object(f"reports/{actual_rep}.pdf"):
        deleted_files += 1
    if row["image_path"] and object_storage.delete_object(str(row["image_path"])):
        deleted_files += 1
    if delete_chart:
        deleted_files += _purge_reverify_photos_sync([pid], extra_storage_keys)

    return {
        "found": True,
        "isRegisteredUserReport": False,
        "reportNumber": actual_rep,
        "assessmentId": deleted_assessment_id,
        "patientIdentifier": pid,
        "deletedFiles": deleted_files,
        "deletedAppointments": deleted_appointments,
        "deleteClinicalChart": delete_chart,
        "remainingReports": remaining_count,
    }
