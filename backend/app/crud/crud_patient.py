from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.db.models.patient import Patient

async def get_patient_by_id(db: AsyncSession, patient_id: str) -> Optional[Patient]:
    """Retrieve patient record by ID."""
    result = await db.execute(select(Patient).where(Patient.id == patient_id))
    return result.scalar_one_or_none()


async def get_all_patients(db: AsyncSession) -> List[Patient]:
    """Retrieve all active patients."""
    result = await db.execute(select(Patient).where(Patient.is_archived == False))
    return list(result.scalars().all())


async def upsert_patient(db: AsyncSession, patient_id: str, name: str, age: int, gender: str, diabetes_type: Optional[str] = None, hba1c: Optional[str] = None) -> Patient:
    """Inserts a new patient or updates existing patient demographics."""
    patient = await get_patient_by_id(db, patient_id)
    if patient is None:
        patient = Patient(
            id=patient_id,
            name=name,
            age=age,
            gender=gender,
            diabetes_type=diabetes_type,
            hba1c=hba1c
        )
        db.add(patient)
    else:
        patient.name = name
        patient.age = age
        patient.gender = gender
        if diabetes_type:
            patient.diabetes_type = diabetes_type
        if hba1c:
            patient.hba1c = hba1c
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
        patient.reverification_requested = True
        patient.patient_notes = patient_notes
        db.add(ReverificationRequest(patient_id=patient.id, patient_notes=patient_notes))
        # Target specific assessment if provided, otherwise latest assessment
        target_asmt = None
        if assessment_id:
            res = await db.execute(
                select(WoundAssessment).where(
                    WoundAssessment.id == assessment_id,
                    WoundAssessment.patient_id == patient.id,
                )
            )
            target_asmt = res.scalar_one_or_none()
        if target_asmt is None:
            latest_res = await db.execute(
                select(WoundAssessment)
                .where(WoundAssessment.patient_id == patient.id)
                .order_by(desc(WoundAssessment.timestamp))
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
