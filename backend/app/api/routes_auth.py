"""
Heal6 Authentication, Access Management, Consent & Audit Routes
===============================================================
1. Invite-code gated clinician registration & bcrypt login with HS256 JWT issuance.
2. Authenticated doctor session verification, profile, staff directory, and audit log inspection.
3. Mobile patient email/Google login, consent recording, and full account/data deletion.
"""

import hmac
import sqlite3
from fastapi import APIRouter, HTTPException, Depends, Header, Request, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError as SAIntegrityError
from typing import Optional, Dict, Any
from datetime import datetime, timedelta, timezone

from app.core.security import (
    hash_password,
    verify_password,
    create_access_token,
    decode_access_token,
    extract_bearer_token,
    revoke_token_sync,
    get_current_doctor,
    require_doctor_roles,
    ensure_seeded_staff_in_db_sync,
    VERIFIED_STAFF_REGISTRY,
)
from app.core.patient_auth import get_current_patient_id
from app.core.config import settings
from app.core.event_bus import event_bus
from app.core.rate_limit import _client_ip, rate_limiter
from app.db.patient_db import (
    record_audit_event,
    list_audit_events,
    delete_patient_account_data,
    get_owned_patient_identifiers,
)
from app.services.notification_service import is_email_configured, send_transactional_email

router = APIRouter()


def _req_ip(request: Optional[Request]) -> str:
    if not request:
        return ""
    return _client_ip(request)


class DoctorLoginRequest(BaseModel):
    email: str
    password: str
    department: Optional[str] = None


class DoctorRegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    invite_code: str = ""
    department: Optional[str] = "Endocrinology & DFU Specialist"
    license: Optional[str] = None
    facility: Optional[str] = "Heal6 Podiatric & Limb Preservation Center"


class DoctorProfile(BaseModel):
    name: str
    email: str
    role: str
    clinic_id: str = "default-clinic"
    clinic_role: str = "attending"
    is_active: bool = True
    department: str
    license: Optional[str] = None
    facility: Optional[str] = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_hours: int
    doctor: DoctorProfile


def _sync_persisted_doctors_from_db():
    """Loads persisted registered doctors (including license/department/facility) into VERIFIED_STAFF_REGISTRY."""
    try:
        from app.db.patient_db import init_patient_db, fetchall
        init_patient_db()
        rows = fetchall("SELECT * FROM users WHERE auth_provider = 'doctor'")
        for r in rows:
            email_key = (r["email"] or "").strip().lower()
            if email_key:
                keys = r.keys() if hasattr(r, "keys") else ()
                role_val = (r["role"] if "role" in keys else "") or "Attending Podiatric & DFU Specialist"
                dept_val = (r["department"] if "department" in keys else "") or "Endocrinology & Diabetic Foot Unit"
                lic_val = (r["license"] if "license" in keys else "") or f"MED-IND-2026-{10000 + int(r['id'])}"
                fac_val = (r["facility"] if "facility" in keys else "") or "Heal6 Podiatric & Limb Preservation Center"
                VERIFIED_STAFF_REGISTRY[email_key] = {
                    "name": r["name"],
                    "email": email_key,
                    "password_hash": r["password_hash"] or "",
                    "role": role_val,
                    "clinic_id": (r["clinic_id"] if "clinic_id" in keys else "") or "default-clinic",
                    "clinic_role": (r["clinic_role"] if "clinic_role" in keys else "") or "attending",
                    "is_active": bool(int(r["is_active"])) if ("is_active" in keys and r["is_active"] is not None) else True,
                    "department": dept_val,
                    "license": lic_val,
                    "facility": fac_val,
                    "tokens_invalidated_before": (r["tokens_invalidated_before"] if "tokens_invalidated_before" in keys else "") or "",
                }
    except Exception:
        pass


@router.post("/doctor-register", response_model=TokenResponse, summary="Invite-Code Gated Clinician Registration")
async def register_doctor(payload: DoctorRegisterRequest, request: Request):
    """
    Registers a new medical clinician ONLY when a valid clinic administrator invitation code
    and medical registration/license identifier are presented.
    """
    from app.db.patient_db import init_patient_db, execute, fetchone
    await run_in_threadpool(init_patient_db)
    await run_in_threadpool(_sync_persisted_doctors_from_db)

    invite_match = settings.resolve_invite_code(payload.invite_code or "")
    if not invite_match:
        await run_in_threadpool(
            record_audit_event,
            "anonymous", payload.email.strip().lower(), payload.name.strip(),
            "DOCTOR_REGISTER_REJECTED", "clinician", payload.email.strip().lower(),
            {"reason": "invalid_or_missing_invite_code"}, _req_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Valid clinic administrator invitation code is required to register a clinician account."
        )
    clinic_id, clinic_role = invite_match

    email_clean = payload.email.strip().lower()
    name_clean = payload.name.strip()
    license_clean = (payload.license or "").strip()

    if not name_clean:
        raise HTTPException(status_code=400, detail="Please enter your full name.")
    if not email_clean or "@" not in email_clean:
        raise HTTPException(status_code=400, detail="Please enter a valid clinical email address.")
    if len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Clinician password must be at least 8 characters long.")
    if len(license_clean) < 5:
        raise HTTPException(status_code=400, detail="Please enter a valid Medical License / Registration number.")

    if email_clean in VERIFIED_STAFF_REGISTRY:
        raise HTTPException(
            status_code=400,
            detail="A clinician account with this email already exists. Please sign in."
        )

    existing_user = await run_in_threadpool(fetchone, "SELECT id FROM users WHERE LOWER(email) = ?", (email_clean,))
    if existing_user:
        raise HTTPException(
            status_code=400,
            detail="An account with this email already exists. Please sign in or use a different clinical email."
        )

    pw_hash = await run_in_threadpool(hash_password, payload.password)
    now_iso = datetime.now(timezone.utc).isoformat()
    role_val = (
        "Clinic Administrator"
        if clinic_role == "clinic_admin"
        else ("Triage & Wound Nurse" if clinic_role == "triage_nurse" else "Attending Podiatric & DFU Specialist")
    )
    dept = (payload.department or "").strip() or "Endocrinology & Diabetic Foot Unit"
    fac = (payload.facility or "").strip() or "Heal6 Podiatric & Limb Preservation Center"

    try:
        await run_in_threadpool(
            execute,
            "INSERT INTO users(email, name, password_hash, auth_provider, role, department, license, facility, clinic_id, clinic_role, is_active, created_at) VALUES(?, ?, ?, 'doctor', ?, ?, ?, ?, ?, ?, 1, ?)",
            (email_clean, name_clean, pw_hash, role_val, dept, license_clean, fac, clinic_id, clinic_role, now_iso)
        )
    except (sqlite3.IntegrityError, SAIntegrityError):
        raise HTTPException(
            status_code=400,
            detail="An account with this email already exists. Please sign in or use a different clinical email.",
        )

    VERIFIED_STAFF_REGISTRY[email_clean] = {
        "name": name_clean,
        "email": email_clean,
        "password_hash": pw_hash,
        "role": role_val,
        "clinic_id": clinic_id,
        "clinic_role": clinic_role,
        "is_active": True,
        "department": dept,
        "license": license_clean,
        "facility": fac,
        "tokens_invalidated_before": "",
    }

    token_data = {
        "sub": email_clean,
        "name": name_clean,
        "role": role_val,
        "clinic_id": clinic_id,
        "clinic_role": clinic_role,
        "department": dept,
        "license": license_clean
    }
    access_token = create_access_token(
        data=token_data,
        expires_delta=timedelta(hours=settings.JWT_EXPIRATION_HOURS)
    )

    await run_in_threadpool(
        record_audit_event,
        "doctor", email_clean, name_clean,
        "DOCTOR_REGISTERED", "clinician", email_clean,
        {"department": dept, "license": license_clean, "clinicRole": clinic_role}, _req_ip(request),
        clinic_id,
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        expires_in_hours=settings.JWT_EXPIRATION_HOURS,
        doctor=DoctorProfile(
            name=name_clean,
            email=email_clean,
            role=role_val,
            clinic_id=clinic_id,
            clinic_role=clinic_role,
            is_active=True,
            department=dept,
            license=license_clean,
            facility=fac
        )
    )


@router.post("/login", response_model=TokenResponse, summary="Physician Login & JWT Token Issuance")
async def login_doctor(payload: DoctorLoginRequest, request: Request):
    """
    Authenticates a medical clinician against verified staff credentials.
    Returns a cryptographically signed HS256 JWT access token.
    """
    await run_in_threadpool(_sync_persisted_doctors_from_db)
    email_clean = payload.email.strip().lower()

    if email_clean not in VERIFIED_STAFF_REGISTRY:
        from app.db.patient_db import fetchone
        p_row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE LOWER(email) = ?', (email_clean,))
        if p_row and p_row['auth_provider'] == 'doctor' and p_row['password_hash']:
            is_valid_doc = await run_in_threadpool(verify_password, payload.password, p_row['password_hash'])
            if is_valid_doc:
                p_keys = p_row.keys() if hasattr(p_row, "keys") else ()
                role_label = (p_row["role"] if "role" in p_keys else "") or "Attending Podiatric & DFU Specialist"
                dept_label = payload.department or (p_row["department"] if "department" in p_keys else "") or "Endocrinology & Diabetic Foot Unit"
                lic_label = (p_row["license"] if "license" in p_keys else "") or f"MED-IND-2026-{10000 + int(p_row['id'])}"
                fac_label = (p_row["facility"] if "facility" in p_keys else "") or "Heal6 Podiatric & Limb Preservation Center"

                is_act_row = bool(int(p_row["is_active"])) if ("is_active" in p_keys and p_row["is_active"] is not None) else True
                if not is_act_row:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Your clinician account has been deactivated by your clinic administrator."
                    )
                c_id_row = (p_row["clinic_id"] if "clinic_id" in p_keys else "") or "default-clinic"
                c_role_row = (p_row["clinic_role"] if "clinic_role" in p_keys else "") or "attending"
                VERIFIED_STAFF_REGISTRY[email_clean] = {
                    "name": p_row["name"],
                    "email": email_clean,
                    "password_hash": p_row["password_hash"],
                    "role": role_label,
                    "clinic_id": c_id_row,
                    "clinic_role": c_role_row,
                    "is_active": True,
                    "department": dept_label,
                    "license": lic_label,
                    "facility": fac_label
                }

                p_token_data = {
                    'sub': email_clean,
                    'email': p_row['email'],
                    'name': p_row['name'],
                    'role': role_label,
                    'clinic_id': c_id_row,
                    'clinic_role': c_role_row,
                    'department': dept_label,
                    'license': lic_label
                }
                p_token = create_access_token(data=p_token_data, expires_delta=timedelta(hours=settings.JWT_EXPIRATION_HOURS))
                await run_in_threadpool(
                    record_audit_event,
                    "doctor", email_clean, p_row["name"],
                    "DOCTOR_LOGIN_SUCCESS", "session", email_clean, {}, _req_ip(request), c_id_row,
                )
                return TokenResponse(
                    access_token=p_token,
                    token_type="bearer",
                    expires_in_hours=settings.JWT_EXPIRATION_HOURS,
                    doctor=DoctorProfile(
                        name=p_row["name"],
                        email=p_row["email"],
                        role=role_label,
                        clinic_id=c_id_row,
                        clinic_role=c_role_row,
                        is_active=True,
                        department=dept_label,
                        license=lic_label,
                        facility=fac_label
                    )
                )
        await run_in_threadpool(
            record_audit_event,
            "anonymous", email_clean, "",
            "DOCTOR_LOGIN_FAILED", "session", email_clean, {}, _req_ip(request),
        )
        if p_row and p_row['auth_provider'] != 'doctor':
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This email belongs to a patient account. Please sign in via the Patient Mobile App."
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your clinical credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    staff = VERIFIED_STAFF_REGISTRY[email_clean]
    if not staff.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your clinician account has been deactivated by your clinic administrator."
        )
    is_valid = await run_in_threadpool(verify_password, payload.password, staff["password_hash"])

    if not is_valid:
        await run_in_threadpool(
            record_audit_event,
            "anonymous", email_clean, "",
            "DOCTOR_LOGIN_FAILED", "session", email_clean, {}, _req_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid clinical authentication password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    dept = payload.department or staff["department"]
    c_id = staff.get("clinic_id") or "default-clinic"
    c_role = staff.get("clinic_role") or "attending"

    token_data = {
        "sub": staff["email"],
        "name": staff["name"],
        "role": staff["role"],
        "clinic_id": c_id,
        "clinic_role": c_role,
        "department": dept,
        "license": staff.get("license", "")
    }

    access_token = create_access_token(
        data=token_data,
        expires_delta=timedelta(hours=settings.JWT_EXPIRATION_HOURS)
    )

    await run_in_threadpool(
        record_audit_event,
        "doctor", staff["email"], staff["name"],
        "DOCTOR_LOGIN_SUCCESS", "session", staff["email"], {"department": dept}, _req_ip(request), c_id,
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        expires_in_hours=settings.JWT_EXPIRATION_HOURS,
        doctor=DoctorProfile(
            name=staff["name"],
            email=staff["email"],
            role=staff["role"],
            clinic_id=c_id,
            clinic_role=c_role,
            is_active=True,
            department=dept,
            license=staff.get("license"),
            facility=staff.get("facility")
        )
    )


@router.get("/verify", response_model=DoctorProfile, summary="Verify Active Physician JWT Session")
async def verify_session(doctor: Dict[str, Any] = Depends(get_current_doctor)):
    return DoctorProfile(**doctor)


@router.get("/me", response_model=DoctorProfile, summary="Get Current Logged-in Doctor Profile")
async def get_doctor_profile(doctor: Dict[str, Any] = Depends(get_current_doctor)):
    return DoctorProfile(**doctor)


@router.get("/staff-directory", summary="List Available Verified Clinical Staff Profiles")
async def get_staff_directory(doctor: Dict[str, Any] = Depends(get_current_doctor)):
    await run_in_threadpool(_sync_persisted_doctors_from_db)
    caller_clinic = doctor.get("clinic_id") or "default-clinic"
    roster = []
    for staff in VERIFIED_STAFF_REGISTRY.values():
        if (staff.get("clinic_id") or "default-clinic") != caller_clinic:
            continue
        roster.append({
            "name": staff["name"],
            "email": staff["email"],
            "role": staff["role"],
            "clinicId": staff.get("clinic_id") or "default-clinic",
            "clinicRole": staff.get("clinic_role") or "attending",
            "isActive": bool(staff.get("is_active", True)),
            "department": staff["department"],
            "license": staff.get("license"),
            "facility": staff.get("facility")
        })
    return {"staff": roster}


class ClinicStaffUpdatePayload(BaseModel):
    clinicRole: Optional[str] = None  # clinic_admin | attending | triage_nurse
    isActive: Optional[bool] = None


@router.get("/clinic-staff", summary="List Clinic Staff & RBAC Roles (Clinic Admin Only)")
async def list_clinic_staff(doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin"))):
    from app.db.patient_db import fetchall, init_patient_db
    await run_in_threadpool(init_patient_db)
    await run_in_threadpool(ensure_seeded_staff_in_db_sync)
    caller_clinic = doctor.get("clinic_id") or "default-clinic"
    rows = await run_in_threadpool(
        fetchall,
        "SELECT id, email, name, role, department, license, facility, clinic_id, clinic_role, is_active, created_at FROM users WHERE auth_provider = 'doctor' AND clinic_id = ? ORDER BY id ASC",
        (caller_clinic,),
    )
    staff_list = [
        {
            "id": r["id"],
            "email": r["email"],
            "name": r["name"],
            "role": r["role"],
            "department": r["department"],
            "license": r["license"],
            "facility": r["facility"],
            "clinicId": r["clinic_id"],
            "clinicRole": r["clinic_role"] or "attending",
            "isActive": bool(int(r["is_active"])) if r["is_active"] is not None else True,
            "createdAt": r["created_at"],
        }
        for r in rows
    ]
    return {"success": True, "clinicId": caller_clinic, "staff": staff_list}


@router.patch("/clinic-staff/{staff_email}", summary="Update Clinician Role or Activation State (Clinic Admin Only)")
async def update_clinic_staff(
    staff_email: str,
    payload: ClinicStaffUpdatePayload,
    request: Request,
    doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin")),
):
    from app.db.patient_db import execute, fetchone, init_patient_db
    await run_in_threadpool(init_patient_db)
    await run_in_threadpool(ensure_seeded_staff_in_db_sync)
    target_email = (staff_email or "").strip().lower()
    caller_clinic = doctor.get("clinic_id") or "default-clinic"

    row = await run_in_threadpool(
        fetchone,
        "SELECT id, email, name, clinic_id, clinic_role, is_active FROM users WHERE LOWER(TRIM(email)) = ? AND auth_provider = 'doctor' LIMIT 1",
        (target_email,),
    )
    if not row or (row["clinic_id"] or "default-clinic") != caller_clinic:
        raise HTTPException(status_code=404, detail="Clinician not found in your clinic.")

    caller_email = str(doctor.get("email") or "").strip().lower()
    if payload.isActive is False and target_email == caller_email:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own active administrator account.")

    current_role = str(row["clinic_role"] or "attending").strip()
    next_role = current_role
    if payload.clinicRole is not None:
        clean_role = payload.clinicRole.strip()
        if clean_role not in ("clinic_admin", "attending", "triage_nurse"):
            raise HTTPException(status_code=400, detail="clinicRole must be 'clinic_admin', 'attending', or 'triage_nurse'.")
        next_role = clean_role

    current_active = bool(int(row["is_active"])) if row["is_active"] is not None else True
    next_active = current_active
    if payload.isActive is not None:
        next_active = bool(payload.isActive)

    if target_email == caller_email and next_role != "clinic_admin":
        raise HTTPException(
            status_code=400,
            detail="You cannot demote your own active clinic administrator role.",
        )

    if current_role == "clinic_admin" and current_active and (next_role != "clinic_admin" or not next_active):
        other_admin_row = await run_in_threadpool(
            fetchone,
            "SELECT COUNT(*) AS cnt FROM users WHERE auth_provider = 'doctor' AND clinic_id = ? AND clinic_role = 'clinic_admin' AND COALESCE(is_active, 1) = 1 AND LOWER(TRIM(email)) != ?",
            (caller_clinic, target_email),
        )
        if int((other_admin_row["cnt"] if other_admin_row else 0) or 0) < 1:
            raise HTTPException(
                status_code=400,
                detail="Cannot demote or deactivate the clinic's last active administrator.",
            )

    inv_ts = None
    if not next_active:
        inv_ts = (datetime.now(timezone.utc) + timedelta(seconds=1)).isoformat()
        await run_in_threadpool(
            execute,
            "UPDATE users SET clinic_role = ?, is_active = 0, tokens_invalidated_before = ? WHERE id = ?",
            (next_role, inv_ts, row["id"]),
        )
    else:
        await run_in_threadpool(
            execute,
            "UPDATE users SET clinic_role = ?, is_active = 1 WHERE id = ?",
            (next_role, row["id"]),
        )

    if target_email in VERIFIED_STAFF_REGISTRY:
        VERIFIED_STAFF_REGISTRY[target_email]["clinic_role"] = next_role
        VERIFIED_STAFF_REGISTRY[target_email]["is_active"] = next_active
        if inv_ts:
            VERIFIED_STAFF_REGISTRY[target_email]["tokens_invalidated_before"] = inv_ts

    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "CLINIC_STAFF_UPDATED", "clinician", target_email,
        {"clinicRole": next_role, "isActive": next_active}, _req_ip(request), caller_clinic,
    )
    return {"success": True, "email": target_email, "clinicRole": next_role, "isActive": next_active}


@router.get("/audit-logs", summary="Inspect Clinical Security Audit Trail (Clinician Only)")
async def get_audit_logs(limit: int = 100, doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin", "attending"))):
    caller_clinic = doctor.get("clinic_id") or "default-clinic"
    events = await run_in_threadpool(list_audit_events, limit, caller_clinic)
    return {"success": True, "clinicId": caller_clinic, "count": len(events), "events": events}


# --- Mobile Patient Authentication, Consent & Account Deletion Endpoints ---

class PatientLoginRequest(BaseModel):
    email: str
    password: str


TestLoginRequest = PatientLoginRequest


class RegisterRequest(BaseModel):
    email: str
    password: str
    name: Optional[str] = None
    consent_accepted: bool = False


class GoogleLoginRequest(BaseModel):
    id_token: str
    consent_accepted: bool = False


class ConsentRequest(BaseModel):
    accepted: bool = True
    version: str = "2026.1"


@router.post('/register', summary="Mobile Patient Registration")
async def register_patient(body: RegisterRequest, request: Request):
    from app.db.patient_db import init_patient_db, execute, fetchone
    await run_in_threadpool(init_patient_db)
    email_clean = body.email.strip().lower()
    if not email_clean or '@' not in email_clean:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters long.")
    if not body.consent_accepted:
        raise HTTPException(status_code=400, detail="You must review and accept the Privacy Policy and Screening Consent to create an account.")
    existing = await run_in_threadpool(fetchone, 'SELECT id FROM users WHERE LOWER(email) = ?', (email_clean,))
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email already exists. Please sign in.")
    now = datetime.now(timezone.utc).isoformat()
    name = body.name.strip() if body.name and body.name.strip() else email_clean.split('@')[0].capitalize()
    pw_hash = await run_in_threadpool(hash_password, body.password)
    try:
        user_id = await run_in_threadpool(
            execute,
            'INSERT INTO users(email, name, password_hash, auth_provider, consent_accepted_at, created_at) VALUES(?, ?, ?, ?, ?, ?)',
            (email_clean, name, pw_hash, 'email', now, now)
        )
    except (sqlite3.IntegrityError, SAIntegrityError):
        raise HTTPException(status_code=400, detail="An account with this email already exists. Please sign in.")
    await run_in_threadpool(
        execute,
        'INSERT OR IGNORE INTO profiles(user_id, name, updated_at) VALUES(?, ?, ?)',
        (user_id, name, now)
    )
    await run_in_threadpool(
        record_audit_event,
        "patient", str(user_id), name,
        "PATIENT_REGISTERED", "account", str(user_id),
        {"consentAcceptedAt": now}, _req_ip(request),
    )
    token_data = {'sub': str(user_id), 'email': email_clean, 'name': name, 'role': 'patient'}
    token = create_access_token(data=token_data)
    return {
        'accessToken': token,
        'user': {
            'id': user_id,
            'email': email_clean,
            'name': name,
            'authProvider': 'email',
            'consentAcceptedAt': now,
        }
    }


@router.post('/patient-login', summary="Mobile Patient Login")
@router.post('/test-login', summary="Mobile Patient Login (Legacy Endpoint)", deprecated=True)
async def patient_login(body: PatientLoginRequest, request: Request):
    from app.db.patient_db import fetchone
    email_clean = body.email.lower().strip()
    row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE LOWER(email) = ?', (email_clean,))
    if not row or not row['password_hash'] or row['auth_provider'] == 'doctor':
        await run_in_threadpool(
            record_audit_event,
            "anonymous", email_clean, "",
            "PATIENT_LOGIN_FAILED", "session", email_clean, {}, _req_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your credentials or register a new account."
        )
    valid = await run_in_threadpool(verify_password, body.password, row['password_hash'])
    if not valid:
        await run_in_threadpool(
            record_audit_event,
            "anonymous", email_clean, "",
            "PATIENT_LOGIN_FAILED", "session", email_clean, {}, _req_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your credentials or register a new account."
        )
    await run_in_threadpool(
        record_audit_event,
        "patient", str(row['id']), row['name'],
        "PATIENT_LOGIN_SUCCESS", "session", str(row['id']), {}, _req_ip(request),
    )
    token_data = {'sub': str(row['id']), 'email': row['email'], 'name': row['name'], 'role': 'patient'}
    token = create_access_token(data=token_data)
    return {
        'accessToken': token,
        'user': {
            'id': row['id'],
            'email': row['email'],
            'name': row['name'],
            'authProvider': row['auth_provider']
        }
    }


@router.post('/google', summary="Mobile Patient Google OAuth Login")
async def google_login(body: GoogleLoginRequest, request: Request):
    import os
    import httpx
    from app.db.patient_db import execute, fetchone
    raw_ids = os.getenv('HEAL6_GOOGLE_CLIENT_IDS', '')
    allowed = {
        x.strip()
        for x in raw_ids.split(',')
        if x.strip() and not x.strip().upper().startswith('YOUR_')
    }
    if not allowed and settings.IS_PRODUCTION:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google Sign-In is not enabled on this server (HEAL6_GOOGLE_CLIENT_IDS is not configured)."
        )
    if not body.id_token or not body.id_token.strip():
        raise HTTPException(status_code=400, detail='Google ID token is required.')
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get('https://oauth2.googleapis.com/tokeninfo', params={'id_token': body.id_token})
        if resp.status_code != 200:
            raise ValueError('Google tokeninfo rejected token')
        info = resp.json()
        if info.get('iss') not in ('accounts.google.com', 'https://accounts.google.com'):
            raise ValueError('Unexpected Google token issuer')
        if not allowed:
            raise ValueError('HEAL6_GOOGLE_CLIENT_IDS must be configured to verify Google token audience')
        if info.get('aud') not in allowed:
            raise ValueError('Unexpected Google client ID audience')
        if str(info.get('email_verified', '')).lower() not in ('true', '1'):
            raise ValueError('Google account email is not verified')
        email = info.get('email')
        sub = info.get('sub')
        name = info.get('name') or email
        if not email or not sub:
            raise ValueError('Missing Google identity claims')
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail='Google token verification failed.')

    email_lower = email.lower()
    row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE google_sub = ?', (sub,))
    if not row:
        row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE LOWER(email) = ?', (email_lower,))
    now = datetime.now(timezone.utc).isoformat()
    if row:
        if (row['auth_provider'] or '').strip().lower() == 'doctor':
            raise HTTPException(
                status_code=403,
                detail='This email belongs to a clinician account. Please sign in through the Doctor Portal.'
            )
        existing_consent = str(row['consent_accepted_at'] if 'consent_accepted_at' in row.keys() else '').strip()
        if not existing_consent and not body.consent_accepted:
            raise HTTPException(
                status_code=400,
                detail='You must review and accept the Privacy Policy and Screening Consent to continue.',
            )
        next_consent = existing_consent or now
        await run_in_threadpool(
            execute,
            'UPDATE users SET name = ?, google_sub = ?, auth_provider = ?, consent_accepted_at = ? WHERE id = ?',
            (name, sub, 'google', next_consent, row['id'])
        )
        user_id = row['id']
    else:
        if not body.consent_accepted:
            raise HTTPException(
                status_code=400,
                detail='You must review and accept the Privacy Policy and Screening Consent to create an account.',
            )
        try:
            user_id = await run_in_threadpool(
                execute,
                'INSERT INTO users(email, name, auth_provider, google_sub, consent_accepted_at, created_at) VALUES(?, ?, ?, ?, ?, ?)',
                (email_lower, name, 'google', sub, now, now)
            )
        except (sqlite3.IntegrityError, SAIntegrityError):
            existing_row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE LOWER(email) = ? OR google_sub = ? LIMIT 1', (email_lower, sub))
            if not existing_row:
                raise HTTPException(status_code=409, detail='Account registration conflict; please retry.')
            if (existing_row['auth_provider'] or '').strip().lower() == 'doctor':
                raise HTTPException(status_code=403, detail='This email belongs to a clinician account. Please sign in through the Doctor Portal.')
            user_id = existing_row['id']
    await run_in_threadpool(
        execute,
        'INSERT OR IGNORE INTO profiles(user_id, name, updated_at) VALUES(?, ?, ?)',
        (user_id, name, now)
    )
    row = await run_in_threadpool(fetchone, 'SELECT * FROM users WHERE id = ?', (user_id,))
    await run_in_threadpool(
        record_audit_event,
        "patient", str(user_id), name,
        "PATIENT_GOOGLE_LOGIN", "session", str(user_id), {}, _req_ip(request),
    )

    token_data = {'sub': str(row['id']), 'email': row['email'], 'name': row['name'], 'role': 'patient'}
    token = create_access_token(data=token_data)
    return {
        'accessToken': token,
        'user': {
            'id': row['id'],
            'email': row['email'],
            'name': row['name'],
            'authProvider': row['auth_provider']
        }
    }


class PasswordResetRequestBody(BaseModel):
    email: str


class PasswordResetConfirmBody(BaseModel):
    email: str
    code: str
    new_password: str


def _send_reset_email_if_configured(recipient_email: str, code: str) -> bool:
    return send_transactional_email(
        recipient_email,
        "Heal6 Password Reset Verification Code",
        f"Your Heal6 password reset code is: {code}\n\n"
        "This code expires in 15 minutes. If you did not request a password reset, you can safely ignore this email.",
    )


@router.post('/password-reset-request', summary="Request Patient or Clinician Password Reset Code")
async def request_password_reset(body: PasswordResetRequestBody, request: Request):
    import hashlib
    import secrets
    from app.db.patient_db import init_patient_db, execute, fetchone

    await run_in_threadpool(init_patient_db)
    await run_in_threadpool(ensure_seeded_staff_in_db_sync)
    email_clean = (body.email or "").strip().lower()
    if not email_clean or "@" not in email_clean:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    allowed_req, retry_req = await rate_limiter.check_async(f"pwd_req_email:{email_clean}", 5, 900)
    if not allowed_req:
        raise HTTPException(
            status_code=429,
            detail="Too many password reset requests for this email. Please wait 15 minutes before retrying.",
            headers={"Retry-After": str(retry_req)},
        )

    email_ready = is_email_configured()
    generic_response: Dict[str, Any] = {
        "success": True,
        "emailConfigured": email_ready,
        "emailDelivered": email_ready,
        "message": (
            "If an account exists for this email, a 6-digit verification code has been emailed (valid for 15 minutes)."
            if email_ready
            else "Email delivery is not yet configured on this server. Please contact your clinic administrator for password recovery."
        ),
    }

    row = await run_in_threadpool(fetchone, "SELECT id, email, name, auth_provider FROM users WHERE LOWER(email) = ?", (email_clean,))
    if not row:
        return generic_response

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    code_hash = hashlib.sha256(f"{email_clean}:{code}".encode("utf-8")).hexdigest()
    now_dt = datetime.now(timezone.utc)
    expires_iso = (now_dt + timedelta(minutes=15)).isoformat()

    await run_in_threadpool(
        execute,
        "UPDATE password_reset_codes SET used = 1 WHERE user_id = ? AND used = 0",
        (row["id"],),
    )
    await run_in_threadpool(
        execute,
        "INSERT INTO password_reset_codes(user_id, email, code_hash, expires_at, used, created_at) VALUES(?, ?, ?, ?, 0, ?)",
        (row["id"], email_clean, code_hash, expires_iso, now_dt.isoformat()),
    )
    email_sent = await run_in_threadpool(_send_reset_email_if_configured, email_clean, code)
    actor_role = "doctor" if row["auth_provider"] == "doctor" else "patient"
    await run_in_threadpool(
        record_audit_event,
        actor_role, str(row["id"]), row["name"],
        "PASSWORD_RESET_REQUESTED", "account", str(row["id"]),
        {"emailSent": email_sent, "emailConfigured": email_ready}, _req_ip(request),
    )

    if email_sent:
        return {**generic_response, "emailDelivered": True}
    if not settings.IS_PRODUCTION:
        return {
            **generic_response,
            "emailDelivered": False,
            "deliveryMode": "local_dev_preview",
            "devResetCode": code,
            "message": f"Local dev mode (no email provider configured): use verification code {code} within 15 minutes.",
        }
    return {
        **generic_response,
        "emailDelivered": False,
        "message": (
            "We could not deliver a reset email right now because transactional email (Resend/SMTP) is unavailable. "
            "Please contact your clinic administrator for assistance."
        ),
    }


_MAX_RESET_CODE_ATTEMPTS = 5


@router.post('/password-reset-confirm', summary="Confirm Mobile Patient Password Reset")
async def confirm_password_reset(body: PasswordResetConfirmBody, request: Request):
    import hashlib
    from app.db.patient_db import init_patient_db, execute, execute_rowcount, fetchone

    await run_in_threadpool(init_patient_db)
    await run_in_threadpool(ensure_seeded_staff_in_db_sync)
    email_clean = (body.email or "").strip().lower()
    code_clean = (body.code or "").strip()
    if not email_clean or "@" not in email_clean:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(code_clean) != 6 or not code_clean.isdigit():
        raise HTTPException(status_code=400, detail="Please enter the 6-digit verification code.")
    if len(body.new_password or "") < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters long.")

    rec = await run_in_threadpool(
        fetchone,
        "SELECT * FROM password_reset_codes WHERE LOWER(email) = ? AND used = 0 ORDER BY id DESC LIMIT 1",
        (email_clean,),
    )
    if not rec:
        raise HTTPException(status_code=400, detail="Invalid or expired reset code. Please request a new code.")

    now_dt = datetime.now(timezone.utc)
    try:
        exp_dt = datetime.fromisoformat(rec["expires_at"])
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
    except Exception:
        exp_dt = now_dt - timedelta(seconds=1)

    if exp_dt < now_dt:
        await run_in_threadpool(execute, "UPDATE password_reset_codes SET used = 1 WHERE id = ?", (rec["id"],))
        raise HTTPException(status_code=400, detail="This verification code has expired. Please request a new code.")

    rec_id = int(rec["id"])
    expected_hash = hashlib.sha256(f"{email_clean}:{code_clean}".encode("utf-8")).hexdigest()
    if not hmac.compare_digest(expected_hash, rec["code_hash"]):
        code_ok, code_retry = await rate_limiter.check_async(f"pwd_code_fail:{rec_id}", _MAX_RESET_CODE_ATTEMPTS - 1, 900)
        rl_ok, rl_retry = await rate_limiter.check_async(f"pwd_conf_fail:{email_clean}", _MAX_RESET_CODE_ATTEMPTS, 900)
        if not code_ok or not rl_ok:
            await run_in_threadpool(execute, "UPDATE password_reset_codes SET used = 1 WHERE id = ?", (rec_id,))
            raise HTTPException(
                status_code=429,
                detail="Too many incorrect verification attempts. This reset code has been locked; please request a new code.",
                headers={"Retry-After": str(max(1, code_retry or rl_retry or 900))},
            )
        raise HTTPException(status_code=400, detail="Invalid verification code. Please check the 6 digits and try again.")

    user_row = await run_in_threadpool(
        fetchone,
        "SELECT id, email, name, auth_provider FROM users WHERE id = ? LIMIT 1",
        (rec["user_id"],),
    )
    is_doctor_acct = bool(user_row and user_row["auth_provider"] == "doctor")
    if is_doctor_acct and len(body.new_password or "") < 8:
        raise HTTPException(status_code=400, detail="Clinician password must be at least 8 characters long.")

    consumed = await run_in_threadpool(
        execute_rowcount,
        "UPDATE password_reset_codes SET used = 1 WHERE id = ? AND used = 0",
        (rec_id,),
    )
    if consumed != 1:
        raise HTTPException(status_code=400, detail="This verification code has already been used. Please request a new code.")

    new_hash = await run_in_threadpool(hash_password, body.new_password)
    invalidated_iso = datetime.now(timezone.utc).isoformat()
    await run_in_threadpool(
        execute,
        "UPDATE users SET password_hash = ?, tokens_invalidated_before = ? WHERE id = ?",
        (new_hash, invalidated_iso, rec["user_id"]),
    )
    if is_doctor_acct and email_clean in VERIFIED_STAFF_REGISTRY:
        VERIFIED_STAFF_REGISTRY[email_clean]["password_hash"] = new_hash
        VERIFIED_STAFF_REGISTRY[email_clean]["tokens_invalidated_before"] = invalidated_iso
    await run_in_threadpool(
        execute,
        "UPDATE password_reset_codes SET used = 1 WHERE user_id = ? AND used = 0",
        (rec["user_id"],),
    )
    if not is_doctor_acct:
        await run_in_threadpool(
            execute,
            "DELETE FROM pdf_tokens WHERE report_number IN (SELECT report_number FROM mobile_reports WHERE user_id = ?)",
            (rec["user_id"],),
        )
    await run_in_threadpool(
        record_audit_event,
        "doctor" if is_doctor_acct else "patient",
        email_clean if is_doctor_acct else str(rec["user_id"]),
        user_row["name"] if user_row else "",
        "PASSWORD_RESET_COMPLETED", "account", str(rec["user_id"]),
        {"sessionsInvalidatedBefore": invalidated_iso}, _req_ip(request),
    )
    return {
        "success": True,
        "message": "Your password has been updated and prior sessions have been signed out. Please sign in with your new password.",
    }


@router.post('/logout', summary="Sign Out & Cryptographically Revoke Current Session Token")
async def logout_session(
    request: Request,
    authorization: Optional[str] = Header(default=None),
):
    """
    Revokes the caller's current Bearer JWT (doctor, mobile patient, or walk-in web_patient)
    via the shared `revoked_tokens` denylist so it is immediately rejected across all workers.
    """
    token = extract_bearer_token(authorization)
    if not token:
        return {"success": True, "revoked": False}
    payload = decode_access_token(token)
    if not payload:
        return {"success": True, "revoked": False}
    actor_role = str(payload.get("role") or ("doctor" if "@" in str(payload.get("sub") or "") else "patient"))
    actor_id = str(payload.get("sub") or "")
    revoked = await run_in_threadpool(revoke_token_sync, token, actor_role, actor_id)
    if revoked:
        from app.db.patient_db import execute
        if actor_role == "web_patient" and payload.get("patient_id"):
            await run_in_threadpool(
                execute,
                "DELETE FROM pdf_tokens WHERE report_number IN (SELECT report_number FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)))",
                (str(payload["patient_id"]),),
            )
        elif actor_role == "patient":
            try:
                uid = int(actor_id)
                await run_in_threadpool(
                    execute,
                    "DELETE FROM pdf_tokens WHERE report_number IN (SELECT report_number FROM mobile_reports WHERE user_id = ?)",
                    (uid,),
                )
                await run_in_threadpool(
                    execute,
                    "DELETE FROM device_push_tokens WHERE user_id = ?",
                    (uid,),
                )
            except (TypeError, ValueError):
                pass
        elif actor_id and "@" in actor_id:
            await run_in_threadpool(
                execute,
                "DELETE FROM pdf_tokens WHERE LOWER(TRIM(actor_id)) = LOWER(TRIM(?))",
                (actor_id,),
            )
        audit_clinic = str(payload.get("clinic_id") or "default-clinic") if actor_role == "doctor" else "default-clinic"
        await run_in_threadpool(
            record_audit_event,
            actor_role, actor_id, str(payload.get("name") or ""),
            "SESSION_LOGGED_OUT", "session", str(payload.get("jti") or ""),
            {}, _req_ip(request), audit_clinic,
        )
    return {"success": True, "revoked": revoked}


@router.post('/consent', summary="Record Patient Privacy & Screening Consent")
async def accept_patient_consent(
    body: ConsentRequest,
    request: Request,
    user_id: int = Depends(get_current_patient_id),
):
    from app.db.patient_db import execute
    if not body.accepted:
        raise HTTPException(status_code=400, detail="Consent must be accepted to continue.")
    now = datetime.now(timezone.utc).isoformat()
    await run_in_threadpool(
        execute,
        "UPDATE users SET consent_accepted_at = ? WHERE id = ?",
        (now, user_id),
    )
    await run_in_threadpool(
        record_audit_event,
        "patient", str(user_id), "",
        "PATIENT_CONSENT_ACCEPTED", "consent", str(user_id),
        {"version": body.version}, _req_ip(request),
    )
    return {"success": True, "consentAcceptedAt": now, "version": body.version}


@router.get('/legal-info', summary="Public Legal, Medical Disclaimer & Self-Service Data Deletion Policy")
async def get_legal_info():
    base_url = settings.PUBLIC_BASE_URL or ""
    return {
        "policyVersion": "2026-12-v1",
        "effectiveDate": "2026-12-01",
        "screeningDisclaimer": (
            "Heal6 is a clinical decision-support screening aid only and is NOT a standalone medical diagnosis. "
            "Seek immediate emergency medical care for fever, chills, spreading redness, purulent drainage, or necrotic tissue."
        ),
        "dataDeletionPaths": {
            "mobileInApp": "Profile -> Delete Account & Clinical Data",
            "webPortal": "/account-deletion",
            "apiPatient": "DELETE /api/v1/auth/account",
            "apiWalkin": "DELETE /api/v1/screenings/walkin/{reportNumber}",
        },
        "privacyUrl": f"{base_url}/privacy" if base_url else "/privacy",
        "termsUrl": f"{base_url}/terms" if base_url else "/terms",
        "disclaimerUrl": f"{base_url}/disclaimer" if base_url else "/disclaimer",
        "accountDeletionUrl": f"{base_url}/account-deletion" if base_url else "/account-deletion",
    }


@router.delete('/account', summary="Permanently Delete Authenticated Patient Account & Personal Data")
async def delete_patient_account(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    user_id: int = Depends(get_current_patient_id),
):
    import json
    from sqlalchemy import select, func
    from app.core.database import AsyncSessionLocal
    from app.db.models.assessment import WoundAssessment
    from app.db.models.patient import Patient
    from app.db.models.reverify import ReverificationRequest

    token = extract_bearer_token(authorization)
    if token:
        await run_in_threadpool(revoke_token_sync, token, "patient", str(user_id))

    owned_pids = await run_in_threadpool(get_owned_patient_identifiers, user_id)
    canonical_pids = {f"PT-{user_id}", f"PT-U{user_id:05d}", *(owned_pids or [])}
    lower_pids = sorted({p.strip().lower() for p in canonical_pids if p and p.strip()})

    # Harvest re-verification storage keys BEFORE deleting SQLAlchemy Patient / WoundAssessment rows
    extra_storage_keys = []
    try:
        if lower_pids:
            async with AsyncSessionLocal() as session:
                asmt_res = await session.execute(
                    select(WoundAssessment).where(func.lower(WoundAssessment.patient_id).in_(lower_pids))
                )
                for asmt_row in asmt_res.scalars().all():
                    ap = asmt_row.action_plan if isinstance(asmt_row.action_plan, dict) else {}
                    for entry in (ap.get("reverifyPhotos") or []):
                        if isinstance(entry, dict) and entry.get("storageKey"):
                            extra_storage_keys.append(str(entry["storageKey"]))
                req_res = await session.execute(
                    select(ReverificationRequest).where(func.lower(ReverificationRequest.patient_id).in_(lower_pids))
                )
                for req_row in req_res.scalars().all():
                    try:
                        photos = json.loads(getattr(req_row, "extra_photos_json", "") or "[]")
                        if isinstance(photos, list):
                            for entry in photos:
                                if isinstance(entry, dict) and entry.get("storageKey"):
                                    extra_storage_keys.append(str(entry["storageKey"]))
                    except Exception:
                        pass
    except Exception:
        pass

    summary = await run_in_threadpool(delete_patient_account_data, user_id, extra_storage_keys)

    # Also cascade-delete SQLAlchemy clinical chart rows (patients -> wound_assessments -> physician_validations -> reverification_requests)
    deleted_clinical_charts = 0
    affected_clinics = set()
    pids = summary.get("patientIdentifiers") or []
    all_lower_pids = sorted({p.strip().lower() for p in [*canonical_pids, *pids] if p and p.strip()})
    try:
        if all_lower_pids:
            async with AsyncSessionLocal() as session:
                res = await session.execute(
                    select(Patient).where(func.lower(Patient.id).in_(all_lower_pids))
                )
                for pat_obj in res.scalars().all():
                    affected_clinics.add(str(getattr(pat_obj, "clinic_id", None) or "default-clinic").strip() or "default-clinic")
                    await session.delete(pat_obj)
                    deleted_clinical_charts += 1
                await session.commit()
    except Exception as sa_del_err:
        print(f"⚠️ [ACCOUNT DELETE] Clinical chart cascade notice: {sa_del_err}")

    if not affected_clinics:
        affected_clinics.add("default-clinic")
    summary["deletedClinicalCharts"] = deleted_clinical_charts
    deleted_pids = sorted({p for p in [*canonical_pids, *pids] if p})
    try:
        for cid in affected_clinics:
            await event_bus.broadcast_patient_deleted(deleted_pids, clinic_id=cid)
    except Exception:
        pass
    await run_in_threadpool(
        record_audit_event,
        "patient", f"deleted-user-{user_id}", "",
        "PATIENT_ACCOUNT_DELETED", "account", f"user:{user_id}",
        {
            "deletedReports": summary["deletedReports"],
            "deletedAppointments": summary["deletedAppointments"],
            "deletedFiles": summary["deletedFiles"],
            "deletedClinicalCharts": deleted_clinical_charts,
        },
        _req_ip(request),
        sorted(affected_clinics)[0],
    )
    return {
        "success": True,
        "message": "Your account, profile, screening history, clinical records, and stored files have been permanently deleted.",
        **summary,
    }
