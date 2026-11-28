from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from sqlalchemy.orm import selectinload
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.db.models.validation import PhysicianValidation

def _coalesce(*values, default=0.0):
    for v in values:
        if v is not None:
            return v
    return default


def _triage_metadata_for_sinbad(score: int) -> tuple[str, str, str, str]:
    if score >= 5:
        return ("CRITICAL SURGICAL EMERGENCY", "#f43f5e", "#fff1f2", "20 - 28 Weeks")
    if score >= 4:
        return ("URGENT SURGICAL TRIAGE", "#f43f5e", "#fff1f2", "12 - 16 Weeks")
    if score >= 2:
        return ("MODERATE RISK", "#f59e0b", "#fffbeb", "6 - 8 Weeks")
    return ("LOW RISK", "#10b981", "#ecfdf5", "3 - 4 Weeks")


async def get_active_triage_queue(db: AsyncSession) -> List[Dict[str, Any]]:
    """
    Returns each active patient's LATEST assessment, sorted by SINBAD severity descending.
    Eager-loads patient and validation relationships to eliminate N+1 queries.
    """
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation)
        )
        .join(WoundAssessment.patient)
        .where(Patient.is_archived == False)
        .order_by(desc(WoundAssessment.timestamp))
    )
    result = await db.execute(stmt)
    assessments = result.scalars().all()

    # Count total scans per patient and de-duplicate keeping each patient's LATEST assessment
    scan_counts: Dict[str, int] = {}
    for a in assessments:
        scan_counts[a.patient_id] = scan_counts.get(a.patient_id, 0) + 1

    seen_patient_ids = set()
    queue = []
    for a in assessments:
        if a.patient_id not in seen_patient_ids:
            seen_patient_ids.add(a.patient_id)
            item = a.to_dict()
            item["scanCount"] = scan_counts.get(a.patient_id, 1)
            queue.append(item)

    # Sort latest assessments by SINBAD severity descending, then timestamp descending
    queue.sort(key=lambda item: (-(item.get("calculatedSinbad") or 0), item.get("timestamp") or ""))
    return queue


async def get_patient_assessment_history(
    db: AsyncSession,
    patient_id: str,
    limit: int = 30,
) -> List[Dict[str, Any]]:
    """Returns chronological scan history (newest first) for a single patient."""
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .where(WoundAssessment.patient_id == patient_id)
        .order_by(desc(WoundAssessment.timestamp))
        .limit(max(1, min(limit, 100)))
    )
    result = await db.execute(stmt)
    rows = result.scalars().all()
    total = len(rows)
    history = []
    for idx, a in enumerate(rows):
        d = a.to_dict()
        d["scanCount"] = total
        d["visitNumber"] = total - idx
        history.append(d)
    return history


async def get_patient_latest_assessment(db: AsyncSession, patient_id: str) -> Optional[WoundAssessment]:
    """Retrieve the most recent assessment for a given patient."""
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation)
        )
        .where(WoundAssessment.patient_id == patient_id)
        .order_by(desc(WoundAssessment.timestamp))
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def get_assessment_by_id(db: AsyncSession, assessment_id: str) -> Optional[WoundAssessment]:
    """Retrieve an assessment by its primary key ID with patient eager loaded."""
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation)
        )
        .where(WoundAssessment.id == assessment_id)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def create_wound_assessment(db: AsyncSession, patient: Patient, data: dict) -> WoundAssessment:
    """Persist a newly computed clinical wound assessment entity."""
    sinbad_val = data.get("sinbadScore")
    if sinbad_val is None:
        sinbad_val = data.get("calculatedSinbad", 0)

    tissue_dict = data.get("tissueBreakdown") or {}
    gran_pct = _coalesce(data.get("granulationPct"), data.get("tissueGranulation"), tissue_dict.get("granulation"), default=0.0)
    slough_pct = _coalesce(data.get("sloughPct"), data.get("tissueSlough"), tissue_dict.get("slough"), default=0.0)
    necrotic_pct = _coalesce(data.get("necroticPct"), data.get("tissueNecrotic"), tissue_dict.get("necrotic"), default=0.0)

    assessment = WoundAssessment(
        patient=patient,
        location_label=data.get("locationLabel") or data.get("location_label", "Right Plantar Hindfoot / Heel"),
        site_score=data.get("siteScore", 0),
        ischemia_score=data.get("ischemiaScore", 0),
        neuropathy_score=data.get("neuropathyScore", 0),
        bacterial_score=data.get("bacterialScore", 0),
        area_score=data.get("areaScore", 0),
        depth_score=data.get("depthScore", 0),
        sinbad_score=int(sinbad_val),
        wound_area_cm2=float(_coalesce(data.get("woundAreaCm2"), default=0.0)),
        aruco_calibration=float(_coalesce(data.get("arucoCalibration"), default=42.0)),
        aruco_detected=bool(data.get("arucoDetected", True)),
        infection_risk_percent=float(_coalesce(data.get("infectionRiskPercent"), default=0.0)),
        convnext_confidence=float(_coalesce(data.get("convnextConfidence"), data.get("confidenceScore"), default=0.0)),
        tissue_granulation_percent=float(gran_pct),
        tissue_slough_percent=float(slough_pct),
        tissue_necrotic_percent=float(necrotic_pct),
        original_image=data.get("image") or data.get("originalImage"),
        mask_image=data.get("maskImage") or data.get("aiMaskImage"),
        healing_estimate_weeks=data.get("healingEstimateWeeks", "8 - 12 Weeks"),
        triage_level=data.get("urgencyLevel") or data.get("riskCategory") or data.get("triageLevel", "MODERATE RISK"),
        triage_color=data.get("triageColor", "#f59e0b"),
        triage_bg=data.get("triageBg", "#fffbeb"),
        radar_data=data.get("radarData"),
        trajectory_data=data.get("trajectoryData"),
        action_plan=data.get("aiAnalysis") or data.get("actionPlan")
    )
    db.add(assessment)
    await db.flush()
    return assessment


async def verify_patient_assessment(
    db: AsyncSession,
    patient_id: str,
    final_score: Optional[int] = None,
    verified_site: Optional[bool] = None,
    verified_ischemia: Optional[bool] = None,
    verified_neuropathy: Optional[bool] = None,
    verified_depth: Optional[bool] = None,
    doctor_notes: Optional[str] = None,
    physician_name: Optional[str] = "Dr. Sharma, MD",
    review_status: Optional[str] = "Reviewed & Prescribed",
    prescriptions: Optional[list] = None,
    precautions: Optional[list] = None,
    follow_up_date: Optional[str] = None,
    call_back_days: Optional[int] = None
) -> Optional[WoundAssessment]:
    """Records physician digital validation sign-off and clinical prescriptions in the database."""
    assessment = await get_patient_latest_assessment(db, patient_id)
    if not assessment:
        return None

    # Preserve existing clinical factor scores when not explicitly overridden by the physician
    resolved_site = bool(verified_site) if verified_site is not None else bool(assessment.site_score == 1)
    resolved_ischemia = bool(verified_ischemia) if verified_ischemia is not None else bool(assessment.ischemia_score == 1)
    resolved_neuropathy = bool(verified_neuropathy) if verified_neuropathy is not None else bool(assessment.neuropathy_score == 1)
    resolved_depth = bool(verified_depth) if verified_depth is not None else bool(assessment.depth_score == 1)

    assessment.site_score = 1 if resolved_site else 0
    assessment.ischemia_score = 1 if resolved_ischemia else 0
    assessment.neuropathy_score = 1 if resolved_neuropathy else 0
    assessment.depth_score = 1 if resolved_depth else 0

    recomputed_score = (
        assessment.site_score
        + assessment.ischemia_score
        + assessment.neuropathy_score
        + int(assessment.bacterial_score or 0)
        + int(assessment.area_score or 0)
        + assessment.depth_score
    )
    resolved_score = max(0, min(6, int(final_score))) if final_score is not None else recomputed_score

    # Preserve original AI assessment.sinbad_score; store physician-verified score in final_verified_score
    assessment.verified_by_doctor = True
    assessment.doctor_verification_notes = doctor_notes
    assessment.final_verified_score = resolved_score

    triage_level, triage_color, triage_bg, healing_weeks = _triage_metadata_for_sinbad(resolved_score)
    assessment.triage_level = triage_level
    assessment.triage_color = triage_color
    assessment.triage_bg = triage_bg
    assessment.healing_estimate_weeks = healing_weeks

    # Clear pending patient re-verification flag upon physician completion
    if assessment.patient:
        assessment.patient.reverification_requested = False

    # Insert or update PhysicianValidation record
    existing_stmt = select(PhysicianValidation).where(PhysicianValidation.assessment_id == assessment.id)
    existing_res = await db.execute(existing_stmt)
    validation = existing_res.scalar_one_or_none()

    if validation:
        validation.physician_name = physician_name or "Dr. Sharma, MD"
        validation.verified_ischemia = resolved_ischemia
        validation.verified_depth = resolved_depth
        validation.final_verified_score = resolved_score
        validation.doctor_notes = doctor_notes
        validation.review_status = review_status or "Reviewed & Prescribed"
        validation.prescriptions = prescriptions or []
        validation.precautions = precautions or []
        validation.follow_up_date = follow_up_date
        validation.call_back_days = call_back_days
    else:
        validation = PhysicianValidation(
            assessment=assessment,
            physician_name=physician_name or "Dr. Sharma, MD",
            verified_ischemia=resolved_ischemia,
            verified_depth=resolved_depth,
            final_verified_score=resolved_score,
            doctor_notes=doctor_notes,
            review_status=review_status or "Reviewed & Prescribed",
            prescriptions=prescriptions or [],
            precautions=precautions or [],
            follow_up_date=follow_up_date,
            call_back_days=call_back_days
        )
        db.add(validation)

    await db.flush()
    return assessment
