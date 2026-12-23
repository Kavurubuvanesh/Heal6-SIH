"""
Heal6 Cryptographic Security & JWT Authentication Subsystem
===========================================================
Provides:
1. Bcrypt password hashing and constant-time verification.
2. HS256 JWT issuance and validation for clinicians, mobile patients, web patient sessions, and signed media tokens.
3. Strict role-based and patient-ownership authorization dependencies.
"""

import hmac
import logging
import os
import uuid
import bcrypt
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any
from jose import jwt, JWTError
from fastapi import HTTPException, Header, status, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.security import OAuth2PasswordBearer
from app.core.config import settings

logger = logging.getLogger("heal6.security")

oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/auth/login",
    auto_error=False
)


def hash_password(password: str) -> str:
    """Cryptographically hashes a password using bcrypt (12 rounds, 72-byte limit)."""
    password_bytes = password.encode('utf-8')[:72]
    salt = bcrypt.gensalt(rounds=12)
    hashed = bcrypt.hashpw(password_bytes, salt)
    return hashed.decode('utf-8')


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verifies a plain-text password against a stored bcrypt hash in constant time."""
    try:
        plain_bytes = plain_password.encode('utf-8')[:72]
        hashed_bytes = hashed_password.encode('utf-8')
        return bcrypt.checkpw(plain_bytes, hashed_bytes)
    except Exception:
        return False


def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    """Creates a cryptographically signed HS256 JWT access token with unique jti for revocation."""
    to_encode = data.copy()
    now_utc = datetime.now(timezone.utc)
    expire = now_utc + (expires_delta or timedelta(hours=settings.JWT_EXPIRATION_HOURS))
    to_encode.update({
        "jti": to_encode.get("jti") or uuid.uuid4().hex,
        "exp": expire,
        "iat": now_utc,
        "iat_ms": int(now_utc.timestamp() * 1000),
        "iss": "Heal6 Clinical Telemetry Security Engine"
    })
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def _parse_iso_ts(raw: Optional[str]) -> Optional[float]:
    if not raw or not str(raw).strip():
        return None
    try:
        dt = datetime.fromisoformat(str(raw).strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return None


def revoke_token_sync(token: Optional[str], actor_type: str = "unknown", actor_id: str = "") -> bool:
    """Persists a JWT's jti into revoked_tokens so it is immediately rejected across all workers."""
    if not token:
        return False
    payload = decode_access_token(token)
    if not payload:
        return False
    jti = str(payload.get("jti") or "").strip()
    if not jti:
        return False
    now_utc = datetime.now(timezone.utc)
    exp_raw = payload.get("exp")
    try:
        exp_iso = datetime.fromtimestamp(float(exp_raw), tz=timezone.utc).isoformat()
    except Exception:
        exp_iso = (now_utc + timedelta(hours=settings.JWT_EXPIRATION_HOURS)).isoformat()
    try:
        from app.db.patient_db import execute
        execute(
            """INSERT OR IGNORE INTO revoked_tokens(jti, actor_type, actor_id, expires_at, revoked_at)
               VALUES(?, ?, ?, ?, ?)""",
            (
                jti,
                str(actor_type or payload.get("role") or "unknown"),
                str(actor_id or payload.get("sub") or ""),
                exp_iso,
                now_utc.isoformat(),
            ),
        )
        # Opportunistically prune already-expired denylist entries
        execute("DELETE FROM revoked_tokens WHERE expires_at < ?", (now_utc.isoformat(),))
        return True
    except Exception:
        return False


def _is_missing_table_error(exc: Exception) -> bool:
    msg = str(exc or "").lower()
    return (
        "no such table" in msg
        or "does not exist" in msg
        or "undefinedtable" in msg
    )


def is_token_jti_revoked_sync(payload: Optional[Dict[str, Any]]) -> bool:
    """Checks whether a decoded JWT's jti appears in the shared revoked_tokens denylist (fails CLOSED on DB errors)."""
    if not payload:
        return True
    jti = str(payload.get("jti") or "").strip()
    if not jti:
        return False
    try:
        from app.db.patient_db import fetchone
        row = fetchone("SELECT 1 FROM revoked_tokens WHERE jti = ? LIMIT 1", (jti,))
        return row is not None
    except Exception as exc:
        if _is_missing_table_error(exc):
            return False
        logger.warning("Revocation denylist check failed; failing closed: %s", exc)
        return True


def is_issued_before_cutoff(payload: Dict[str, Any], invalidated_before_iso: Optional[str]) -> bool:
    """Returns True if token `iat` precedes the account's `tokens_invalidated_before` timestamp."""
    cutoff_ts = _parse_iso_ts(invalidated_before_iso)
    if cutoff_ts is None:
        return False
    if payload.get("iat_ms") is not None:
        try:
            return int(payload["iat_ms"]) < int(cutoff_ts * 1000)
        except Exception:
            return True
    iat_raw = payload.get("iat")
    if iat_raw is None:
        return True
    try:
        # Fallback for legacy tokens without iat_ms (second-granularity JWT iat)
        return int(float(iat_raw)) < int(cutoff_ts)
    except Exception:
        return True


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    """Decodes and cryptographically verifies an HS256 JWT token."""
    if not token:
        return None
    try:
        return jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM]
        )
    except JWTError:
        return None


def create_media_token(
    report_number: str,
    purpose: str = "media",
    expires_minutes: int = 120,
    session_jti: Optional[str] = None,
    owner_user_id: Optional[int] = None,
) -> str:
    """Issues a short-lived signed JWT scoped strictly to a single report's image/PDF and owning session."""
    claims: Dict[str, Any] = {"typ": "media", "rep": report_number, "purpose": purpose}
    if session_jti:
        claims["sid"] = str(session_jti)
    if owner_user_id is not None:
        claims["uid"] = int(owner_user_id)
    return create_access_token(
        data=claims,
        expires_delta=timedelta(minutes=expires_minutes),
    )


def verify_media_token(token: Optional[str], report_number: str, purpose: Optional[str] = None) -> bool:
    """Validates a short-lived report media token against deletion, logout revocation, and password reset."""
    if not token:
        return False
    payload = decode_access_token(token)
    if not payload or payload.get("typ") != "media":
        return False
    if str(payload.get("rep") or "").strip().upper() != str(report_number or "").strip().upper():
        return False
    if purpose and payload.get("purpose") not in (purpose, "media"):
        return False
    if is_token_jti_revoked_sync(payload):
        return False
    sid = str(payload.get("sid") or "").strip()
    if sid and is_token_jti_revoked_sync({"jti": sid}):
        return False
    try:
        from app.db.patient_db import fetchone
        rep_row = fetchone(
            "SELECT user_id FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) LIMIT 1",
            (report_number,),
        )
        if not rep_row:
            return False
        uid = rep_row["user_id"] if rep_row["user_id"] is not None else payload.get("uid")
        if uid is not None:
            user_row = fetchone(
                "SELECT tokens_invalidated_before FROM users WHERE id = ? LIMIT 1",
                (int(uid),),
            )
            if not user_row:
                return False
            inv_before = str(user_row["tokens_invalidated_before"] or "").strip()
            if inv_before and is_issued_before_cutoff(payload, inv_before):
                return False
    except Exception:
        return False
    return True


def create_web_patient_token(patient_id: str, expires_hours: int = 24) -> str:
    """Issues a scoped JWT for a walk-in Patient Web session, restricted strictly to one patient_id."""
    return create_access_token(
        data={
            "sub": f"web:{patient_id}",
            "patient_id": patient_id,
            "role": "web_patient",
        },
        expires_delta=timedelta(hours=expires_hours),
    )


# Seeded staff registry (in production, only populated from environment or database — never hardcoded defaults)
VERIFIED_STAFF_REGISTRY: Dict[str, Dict[str, Any]] = {}


def _bootstrap_staff_registry() -> None:
    seed_pw = (os.getenv("HEAL6_SEED_DOCTOR_PASSWORD") or "").strip()
    if settings.IS_PRODUCTION:
        if seed_pw:
            VERIFIED_STAFF_REGISTRY["dr.sharma@heal6.health"] = {
                "name": "Dr. Sharma",
                "email": "dr.sharma@heal6.health",
                "password_hash": hash_password(seed_pw),
                "role": "Consultant Endocrinologist & DFU Specialist",
                "clinic_id": "default-clinic",
                "clinic_role": "clinic_admin",
                "is_active": True,
                "department": "Endocrinology & Diabetic Foot Unit (Suite B)",
                "license": "MED-IND-2018-84920",
                "facility": "Heal6 Podiatric & Limb Preservation Center",
            }
        return

    # Local development staff seed (overridable via HEAL6_SEED_DOCTOR_PASSWORD)
    dev_sharma_pw = seed_pw or "Heal6@Podiatry2026"
    dev_chen_pw = (os.getenv("HEAL6_DEV_CHEN_PASSWORD") or "Vascular@STAT2026").strip()
    dev_alvarez_pw = (os.getenv("HEAL6_DEV_ALVAREZ_PASSWORD") or "Podiatry@Clinic2026").strip()

    seed_entries = [
        (
            "dr.sharma@heal6.health",
            {
                "name": "Dr. Sharma",
                "email": "dr.sharma@heal6.health",
                "password_hash": hash_password(dev_sharma_pw),
                "role": "Consultant Endocrinologist & DFU Specialist",
                "clinic_id": "default-clinic",
                "clinic_role": "clinic_admin",
                "is_active": True,
                "department": "Endocrinology & Diabetic Foot Unit (Suite B)",
                "license": "MED-IND-2018-84920",
                "facility": "Heal6 Podiatric & Limb Preservation Center",
            },
        ),
        (
            "dr.chen@heal6.health",
            {
                "name": "Dr. Marcus Chen",
                "email": "dr.chen@heal6.health",
                "password_hash": hash_password(dev_chen_pw),
                "role": "Chief of Vascular Surgery & Limb Salvage",
                "clinic_id": "default-clinic",
                "clinic_role": "attending",
                "is_active": True,
                "department": "Vascular Surgery & Limb Salvage Team",
                "license": "MED-IND-2014-49281",
                "facility": "Heal6 Podiatric & Limb Preservation Center",
            },
        ),
        (
            "dr.alvarez@heal6.health",
            {
                "name": "Dr. Elena Alvarez",
                "email": "dr.alvarez@heal6.health",
                "password_hash": hash_password(dev_alvarez_pw),
                "role": "Senior Podiatric Surgeon",
                "clinic_id": "default-clinic",
                "clinic_role": "attending",
                "is_active": True,
                "department": "Podiatric Surgical Clinic (Terminal 04)",
                "license": "MED-IND-2016-72819",
                "facility": "Heal6 Podiatric & Limb Preservation Center",
            },
        ),
    ]
    for email_key, profile in seed_entries:
        VERIFIED_STAFF_REGISTRY[email_key] = profile


_bootstrap_staff_registry()


def ensure_seeded_staff_in_db_sync() -> None:
    """Ensures seeded staff accounts exist in `users` so password resets & RBAC work consistently."""
    try:
        from app.db.patient_db import execute
        now_iso = datetime.now(timezone.utc).isoformat()
        for email_key, doc in list(VERIFIED_STAFF_REGISTRY.items()):
            execute(
                """INSERT OR IGNORE INTO users(
                       email, name, password_hash, auth_provider, role, department, license, facility,
                       clinic_id, clinic_role, is_active, created_at
                   ) VALUES(?, ?, ?, 'doctor', ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    email_key,
                    doc.get("name") or email_key,
                    doc.get("password_hash") or "",
                    doc.get("role") or "Attending Podiatric & DFU Specialist",
                    doc.get("department") or "Endocrinology & Diabetic Foot Unit",
                    doc.get("license") or "",
                    doc.get("facility") or "Heal6 Podiatric & Limb Preservation Center",
                    doc.get("clinic_id") or "default-clinic",
                    doc.get("clinic_role") or "attending",
                    1 if doc.get("is_active", True) else 0,
                    now_iso,
                ),
            )
    except Exception as exc:
        logger.debug("Seeded staff DB sync skipped: %s", exc)


def _sync_registered_doctor_from_db(email: str) -> Optional[Dict[str, Any]]:
    """Loads a custom-registered doctor (including persisted RBAC/department/license/facility) from DB into memory."""
    try:
        from app.db.patient_db import fetchone
        row = fetchone(
            "SELECT * FROM users WHERE LOWER(email) = ? AND auth_provider = 'doctor' LIMIT 1",
            (email.lower(),)
        )
        if row:
            rdict = dict(row)
            doc = {
                "name": rdict.get("name") or email.split("@")[0],
                "email": str(rdict.get("email") or email).lower(),
                "password_hash": rdict.get("password_hash") or "",
                "role": (rdict.get("role") or "").strip() or "Attending Podiatric & DFU Specialist",
                "clinic_id": (rdict.get("clinic_id") or "").strip() or "default-clinic",
                "clinic_role": (rdict.get("clinic_role") or "").strip() or "attending",
                "is_active": bool(int(rdict.get("is_active", 1) if rdict.get("is_active") is not None else 1)),
                "department": (rdict.get("department") or "").strip() or "Endocrinology & Diabetic Foot Unit",
                "license": (rdict.get("license") or "").strip() or f"MED-IND-2026-{10000 + int(rdict['id'])}",
                "facility": (rdict.get("facility") or "").strip() or "Heal6 Podiatric & Limb Preservation Center",
                "tokens_invalidated_before": (rdict.get("tokens_invalidated_before") or "").strip(),
            }
            VERIFIED_STAFF_REGISTRY[doc["email"]] = doc
            return doc
    except Exception:
        pass
    return None


def resolve_doctor_from_token(token: Optional[str]) -> Optional[Dict[str, Any]]:
    """Synchronously validates a doctor JWT (including revocation, deactivation & password-reset invalidation) and returns profile."""
    if not token:
        return None
    payload = decode_access_token(token)
    if payload is None:
        return None
    if payload.get("typ") == "media" or payload.get("role") in ("patient", "web_patient"):
        return None
    if is_token_jti_revoked_sync(payload):
        return None

    email: Optional[str] = payload.get("sub")
    if not email or "@" not in str(email):
        return None

    email_key = str(email).strip().lower()
    doctor = VERIFIED_STAFF_REGISTRY.get(email_key) or _sync_registered_doctor_from_db(email_key)
    if doctor is None:
        return None

    # Always check DB tokens_invalidated_before, password_hash, clinic_id, clinic_role & is_active
    # so 2nd+ password resets, role changes, and staff deactivations take effect immediately across all workers.
    inv_before = str(doctor.get("tokens_invalidated_before") or "").strip()
    try:
        from app.db.patient_db import fetchone
        u_row = fetchone(
            "SELECT tokens_invalidated_before, password_hash, clinic_id, clinic_role, is_active FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?)) AND auth_provider = 'doctor' LIMIT 1",
            (email_key,),
        )
        if u_row is not None:
            rdict = dict(u_row)
            db_inv = str(rdict.get("tokens_invalidated_before") or "").strip()
            inv_before = db_inv
            doctor["tokens_invalidated_before"] = db_inv
            if rdict.get("password_hash"):
                doctor["password_hash"] = rdict["password_hash"]
            if rdict.get("clinic_id"):
                doctor["clinic_id"] = str(rdict["clinic_id"]).strip() or "default-clinic"
            if rdict.get("clinic_role"):
                doctor["clinic_role"] = str(rdict["clinic_role"]).strip() or "attending"
            is_act = bool(int(rdict["is_active"])) if rdict.get("is_active") is not None else True
            doctor["is_active"] = is_act
            if not is_act:
                return None
    except Exception as exc:
        if not _is_missing_table_error(exc):
            logger.warning("Doctor invalidation check failed; failing closed: %s", exc)
            return None
    if not doctor.get("is_active", True):
        return None
    if inv_before and is_issued_before_cutoff(payload, inv_before):
        return None

    return {
        "name": doctor["name"],
        "email": doctor["email"],
        "role": doctor["role"],
        "clinic_id": doctor.get("clinic_id") or payload.get("clinic_id") or "default-clinic",
        "clinic_role": doctor.get("clinic_role") or payload.get("clinic_role") or "attending",
        "is_active": bool(doctor.get("is_active", True)),
        "department": payload.get("department", doctor["department"]),
        "license": payload.get("license", doctor["license"]),
        "facility": doctor["facility"]
    }


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


async def get_current_doctor(token: Optional[str] = Depends(oauth2_scheme)) -> Dict[str, Any]:
    """
    FastAPI dependency to extract and validate the authenticated physician from the Authorization header.
    Raises HTTP 401 if missing, invalid, or expired.
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Clinician authentication required. Please sign in to the Doctor Portal.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    doctor = await run_in_threadpool(resolve_doctor_from_token, token)
    if doctor is None:
        raise credentials_exception
    return doctor


async def get_optional_doctor(token: Optional[str] = Depends(oauth2_scheme)) -> Optional[Dict[str, Any]]:
    return await run_in_threadpool(resolve_doctor_from_token, token)


def require_doctor_roles(*allowed_roles: str):
    """FastAPI dependency enforcing fine-grained clinician RBAC (clinic_admin | attending | triage_nurse)."""
    allowed_set = set(allowed_roles)

    async def _guard(doctor: Dict[str, Any] = Depends(get_current_doctor)) -> Dict[str, Any]:
        c_role = str(doctor.get("clinic_role") or "attending").strip()
        if c_role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Action requires clinician role ({', '.join(sorted(allowed_set))}); your role is '{c_role}'.",
            )
        return doctor

    return _guard


def verify_patient_ownership_sync(user_id: int, patient_id: str) -> bool:
    """Checks whether mobile user_id owns patient_id (via mobile_reports or canonical PT-{id} / PT-U{id:05d})."""
    target = (patient_id or "").strip().lower()
    if not target:
        return False
    if target in (f"pt-{user_id}", f"pt-u{user_id:05d}"):
        return True
    try:
        from app.db.patient_db import fetchone
        rep = fetchone(
            "SELECT 1 FROM mobile_reports WHERE user_id = ? AND LOWER(TRIM(patient_identifier)) = ? LIMIT 1",
            (user_id, target),
        )
        if rep:
            return True
    except Exception:
        pass
    return False


def assert_patient_identifier_claimable_sync(user_id: int, patient_identifier: str) -> None:
    """
    Ensures an authenticated mobile patient (`user_id`) cannot claim or attach
    screenings/appointments to a `patient_identifier` already owned by another
    registered user, a walk-in Patient Web record, or a clinic intake record.
    Raises HTTP 403 if the identifier belongs to someone else.
    """
    import re
    from app.db.patient_db import fetchone

    target = (patient_identifier or "").strip().lower()
    if not target:
        return

    # Block claiming another account's canonical identifier (pt-<other> or pt-u<other>)
    m = re.fullmatch(r"pt-(?:u0*)?(\d+)", target)
    if m and int(m.group(1)) != int(user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient identifier belongs to another account.",
        )

    # Block if any mobile_reports row for this patient_identifier belongs to a different user or walk-in (user_id IS NULL)
    other_rep = fetchone(
        "SELECT 1 FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = ? AND (user_id IS NULL OR user_id != ?) LIMIT 1",
        (target, user_id),
    )
    if other_rep:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient record belongs to another patient.",
        )

    # Check if this user already owns the identifier (via canonical ID or an existing report)
    if target in (f"pt-{user_id}", f"pt-u{user_id:05d}"):
        return
    owned_by_me = fetchone(
        "SELECT 1 FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = ? AND user_id = ? LIMIT 1",
        (target, user_id),
    )
    if owned_by_me:
        return

    # Otherwise, reject if a clinic intake / doctor-created patient already exists with this ID
    try:
        existing_clinic_patient = fetchone(
            "SELECT 1 FROM patients WHERE LOWER(TRIM(id)) = ? LIMIT 1",
            (target,),
        )
    except Exception as exc:
        if _is_missing_table_error(exc):
            existing_clinic_patient = None
        else:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Database temporarily unavailable while verifying patient identifier ownership.",
            )

    if existing_clinic_patient:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient record already exists under another patient or clinic intake.",
        )

    other_appt = fetchone(
        "SELECT 1 FROM appointments WHERE LOWER(TRIM(patient_identifier)) = ? AND (user_id IS NULL OR user_id != ?) LIMIT 1",
        (target, user_id),
    )
    if other_appt:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient identifier is linked to another patient's appointment.",
        )

    existing_ref = fetchone(
        "SELECT 1 FROM vascular_referrals WHERE LOWER(TRIM(patient_id)) = ? LIMIT 1",
        (target,),
    )
    if existing_ref:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient identifier already has clinic referral records.",
        )


async def authorize_doctor_or_patient_access(
    patient_id: str,
    authorization: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """
    Authorizes EITHER:
    - an authenticated clinician (full clinical access), OR
    - an authenticated mobile patient who owns `patient_id`, OR
    - a scoped Patient Web session token issued for `patient_id`.
    Raises 401 if unauthenticated, or 403 if authenticated as a different patient.
    """
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to access this clinical record.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    doctor = await run_in_threadpool(resolve_doctor_from_token, token)
    if doctor:
        return {"actor_role": "doctor", "doctor": doctor}

    payload = decode_access_token(token)
    if not payload or payload.get("typ") == "media":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    revoked = await run_in_threadpool(is_token_jti_revoked_sync, payload)
    if revoked:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been signed out or revoked. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    role = payload.get("role")
    if role == "web_patient":
        scoped_pid = str(payload.get("patient_id") or "").strip().lower()
        if scoped_pid and scoped_pid == (patient_id or "").strip().lower():
            return {"actor_role": "web_patient", "patient_id": patient_id}
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: session token is scoped to a different patient record.",
        )

    sub = payload.get("sub")
    if sub is not None:
        try:
            uid = int(sub)
        except (TypeError, ValueError):
            uid = None
        if uid is not None:
            from app.core.patient_auth import _patient_session_valid_sync
            valid = await run_in_threadpool(_patient_session_valid_sync, uid, payload)
            if not valid:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Account session has been revoked or deleted. Please sign in again.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            owns = await run_in_threadpool(verify_patient_ownership_sync, uid, patient_id)
            if owns:
                return {"actor_role": "patient", "user_id": uid}
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: you do not have permission to access this patient record.",
            )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def require_research_simulations_enabled() -> None:
    """
    Gates non-clinical research/prototype simulation routers (Federated Learning sandbox,
    RGB optical thermal proxy, simulated outbound voice calls) so they are disabled by default
    in production unless explicitly opted in via ENABLE_RESEARCH_SIMULATION_ENDPOINTS=true.
    """
    if not settings.ENABLE_RESEARCH_SIMULATION_ENDPOINTS:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "This research simulation module is disabled in production. "
                "Set ENABLE_RESEARCH_SIMULATION_ENDPOINTS=true to enable non-clinical sandbox endpoints."
            ),
        )
