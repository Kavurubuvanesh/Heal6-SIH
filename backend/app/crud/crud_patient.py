from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from app.db.models.patient import Patient


def _trunc(value: Optional[str], max_len: int, default: Optional[str] = None) -> Optional[str]:
    if value is None:
        return default
    cleaned = str(value).strip()
    if not cleaned:
        return default
    return cleaned[:max_len]


async def get_patient_by_id(db: AsyncSession, patient_id: str) -> Optional[Patient]:
    """Retrieve patient record by ID (case-insensitive across SQLite & PostgreSQL)."""
    pid_norm = (patient_id or "").strip().lower()
    if not pid_norm:
        return None
    result = await db.execute(select(Patient).where(func.lower(func.trim(Patient.id)) == pid_norm))
    return result.scalar_one_or_none()


async def get_all_patients(db: AsyncSession) -> List[Patient]:
    """Retrieve all active patients."""
    result = await db.execute(select(Patient).where(Patient.is_archived == False))
    return list(result.scalars().all())


def _is_placeholder(value: Optional[str], extra: tuple = ()) -> bool:
    if value is None:
        return True
    norm = str(value).strip().lower()
    return norm in {"", "unknown", "not recorded", "n/a", "none", "unspecified", *extra}


async def upsert_patient(
    db: AsyncSession,
    patient_id: str,
    name: str,
    age: Optional[int],
    gender: Optional[str],
    diabetes_type: Optional[str] = None,
    hba1c: Optional[str] = None,
    clinic_id: Optional[str] = None,
) -> Patient:
    """Inserts a new patient or updates existing patient demographics without wiping saved fields with blanks/placeholders."""
    safe_id = _trunc(patient_id, 64, default="DFU-UNKNOWN") or "DFU-UNKNOWN"
    raw_name = _trunc(name, 128)
    raw_gender = _trunc(gender, 32)
    raw_diabetes = _trunc(diabetes_type, 128)
    raw_hba1c = _trunc(hba1c, 32)
    safe_age: Optional[int] = None
    if age is not None:
        try:
            parsed_age = int(age)
            if parsed_age > 0:
                safe_age = parsed_age
        except (ValueError, TypeError):
            safe_age = None
    safe_clinic = _trunc(clinic_id, 64, default="default-clinic") or "default-clinic"

    generic_names = ("new patient", "walk-in patient", "patient")
    patient = await get_patient_by_id(db, safe_id)
    if patient is None:
        patient = Patient(
            id=safe_id,
            clinic_id=safe_clinic,
            name=raw_name or "Patient",
            age=safe_age,
            gender=raw_gender or "Unknown",
            diabetes_type=raw_diabetes or "Not recorded",
            hba1c=raw_hba1c or "Not recorded",
        )
        db.add(patient)
    else:
        if raw_name and (
            not _is_placeholder(raw_name, generic_names)
            or _is_placeholder(patient.name, generic_names)
        ):
            patient.name = raw_name
        if safe_age is not None:
            patient.age = safe_age
        if raw_gender and (
            not _is_placeholder(raw_gender)
            or _is_placeholder(patient.gender)
        ):
            patient.gender = raw_gender
        if raw_diabetes and (
            not _is_placeholder(raw_diabetes)
            or _is_placeholder(patient.diabetes_type)
        ):
            patient.diabetes_type = raw_diabetes
        if raw_hba1c and (
            not _is_placeholder(raw_hba1c)
            or _is_placeholder(patient.hba1c)
        ):
            patient.hba1c = raw_hba1c
        if clinic_id and not getattr(patient, "clinic_id", None):
            patient.clinic_id = safe_clinic
        if patient.is_archived:
            patient.is_archived = False
    await db.flush()
    return patient


async def flag_patient_reverify(
    db: AsyncSession,
    patient_id: str,
    patient_notes: Optional[str] = None,
    assessment_id: Optional[str] = None,
    reverify_photos: Optional[list] = None,
) -> Optional[Patient]:
    """Marks patient as requesting manual physician re-verification and logs audit row."""
    from datetime import datetime, timezone
    from sqlalchemy import desc
    from sqlalchemy.orm.attributes import flag_modified
    from app.db.models.assessment import WoundAssessment
    from app.db.models.reverify import ReverificationRequest

    patient = await get_patient_by_id(db, patient_id)
    if patient:
        if patient.is_archived:
            patient.is_archived = False
        patient.reverification_requested = True
        patient.patient_notes = patient_notes
        db.add(ReverificationRequest(patient_id=patient.id, patient_notes=patient_notes))
        # Target specific assessment if provided (case-insensitive), otherwise latest assessment
        target_asmt = None
        if assessment_id and assessment_id.strip():
            asmt_norm = assessment_id.strip().lower()
            res = await db.execute(
                select(WoundAssessment).where(
                    func.lower(func.trim(WoundAssessment.id)) == asmt_norm,
                    func.lower(func.trim(WoundAssessment.patient_id)) == patient.id.strip().lower(),
                )
            )
            target_asmt = res.scalar_one_or_none()
        if target_asmt is None:
            latest_res = await db.execute(
                select(WoundAssessment)
                .where(func.lower(func.trim(WoundAssessment.patient_id)) == patient.id.strip().lower())
                .order_by(desc(WoundAssessment.timestamp), desc(WoundAssessment.id))
                .limit(1)
            )
            target_asmt = latest_res.scalar_one_or_none()
        if target_asmt:
            target_asmt.verified_by_doctor = False
            plan = dict(target_asmt.action_plan) if isinstance(target_asmt.action_plan, dict) else {}
            plan["reverifyNotes"] = patient_notes or ""
            plan["reverifyRequestedAt"] = datetime.now(timezone.utc).isoformat()
            if reverify_photos:
                existing_photos = plan.get("reverifyPhotos") if isinstance(plan.get("reverifyPhotos"), list) else []
                plan["reverifyPhotos"] = (reverify_photos + existing_photos)[:8]
            target_asmt.action_plan = plan
            flag_modified(target_asmt, "action_plan")
        await db.flush()
    return patient
