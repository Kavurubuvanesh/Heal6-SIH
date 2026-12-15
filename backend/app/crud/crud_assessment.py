from datetime import datetime, timezone
from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func, update
from sqlalchemy.orm import selectinload
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.db.models.validation import PhysicianValidation
from app.db.models.reverify import ReverificationRequest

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


async def get_active_triage_queue(
    db: AsyncSession,
    include_archived: bool = False,
    archived_only: bool = False,
    search: Optional[str] = None,
    risk: Optional[str] = None,
    verified: Optional[bool] = None,
    reverify_only: bool = False,
    limit: Optional[int] = None,
    offset: int = 0,
    compact_list: bool = True,
) -> List[Dict[str, Any]]:
    """
    Returns each patient's LATEST assessment, sorted by SINBAD severity descending then
    newest timestamp descending. Uses SQL aggregation to fetch ONLY the latest assessment
    row per patient (preventing OOM from loading all historical assessments & 3D meshes).
    """
    # 1. Compute scan counts and latest timestamp per patient via lightweight SQL aggregation
    counts_stmt = (
        select(
            WoundAssessment.patient_id,
            func.count(WoundAssessment.id).label("scan_count"),
            func.max(WoundAssessment.timestamp).label("max_ts"),
        )
        .join(WoundAssessment.patient)
    )
    if archived_only:
        counts_stmt = counts_stmt.where(Patient.is_archived == True)
    elif not include_archived:
        counts_stmt = counts_stmt.where(Patient.is_archived == False)

    counts_stmt = counts_stmt.group_by(WoundAssessment.patient_id)
    agg_rows = (await db.execute(counts_stmt)).all()
    if not agg_rows:
        return []

    scan_counts: Dict[str, int] = {r.patient_id: int(r.scan_count) for r in agg_rows}
    latest_subq = counts_stmt.subquery()

    # 2. Fetch ONLY the latest WoundAssessment rows (joining on patient_id + max_ts)
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .join(
            latest_subq,
            (WoundAssessment.patient_id == latest_subq.c.patient_id)
            & (WoundAssessment.timestamp == latest_subq.c.max_ts),
        )
        .order_by(desc(WoundAssessment.timestamp))
    )
    result = await db.execute(stmt)
    assessments = result.scalars().all()

    seen_patient_ids = set()
    queue = []
    search_q = (search or "").strip().lower()
    risk_q = (risk or "").strip().lower()

    for a in assessments:
        if a.patient_id in seen_patient_ids:
            continue
        seen_patient_ids.add(a.patient_id)
        item = a.to_dict()
        item["scanCount"] = scan_counts.get(a.patient_id, 1)

        if search_q:
            haystack = f"{item.get('name') or ''} {item.get('id') or ''} {item.get('locationLabel') or ''}".lower()
            if search_q not in haystack:
                continue
        if risk_q in ("critical", "high"):
            if (item.get("calculatedSinbad") or 0) < 4:
                continue
        elif risk_q == "moderate":
            sc = item.get("calculatedSinbad") or 0
            if sc < 2 or sc >= 4:
                continue
        elif risk_q == "low":
            if (item.get("calculatedSinbad") or 0) >= 2:
                continue
        if verified is not None and bool(item.get("verifiedByDoctor")) != verified:
            continue
        if reverify_only and not bool(item.get("reverificationRequested")):
            continue

        # Trim redundant heavy blobs from queue list payload (full chart is loaded via GET /patients/{id})
        if compact_list:
            item["mesh3d"] = {}
            for dup_key in ("originalImage", "aiMaskImage", "gradcamHeatmap", "gradcamOverlay"):
                item[dup_key] = ""
            if isinstance(item.get("actionPlan"), dict):
                ap_copy = dict(item["actionPlan"])
                ap_copy.pop("gradcamTelemetry", None)
                ap_copy.pop("reverifyPhotos", None)
                if isinstance(ap_copy.get("volumetricMetrology"), dict):
                    vm = dict(ap_copy["volumetricMetrology"])
                    vm.pop("mesh_3d", None)
                    vm.pop("depth_map_base64", None)
                    ap_copy["volumetricMetrology"] = vm
                item["actionPlan"] = ap_copy

        queue.append(item)

    # Sort by SINBAD severity descending, then newest timestamp descending
    def _sort_key(it: Dict[str, Any]):
        ts = it.get("timestamp") or ""
        return (int(it.get("calculatedSinbad") or 0), ts)

    queue.sort(key=_sort_key, reverse=True)

    if offset > 0:
        queue = queue[offset:]
    effective_limit = 100 if limit is None else max(1, min(int(limit), 250))
    queue = queue[:effective_limit]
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
    assessment_id: Optional[str] = None,
    final_score: Optional[int] = None,
    verified_site: Optional[bool] = None,
    verified_ischemia: Optional[bool] = None,
    verified_neuropathy: Optional[bool] = None,
    verified_bacterial: Optional[bool] = None,
    verified_area: Optional[bool] = None,
    verified_depth: Optional[bool] = None,
    doctor_notes: Optional[str] = None,
    physician_name: Optional[str] = "Attending Physician",
    physician_id: Optional[str] = "ATTENDING",
    review_status: Optional[str] = "Reviewed & Prescribed",
    prescriptions: Optional[list] = None,
    precautions: Optional[list] = None,
    follow_up_date: Optional[str] = None,
    call_back_days: Optional[int] = None
) -> Optional[WoundAssessment]:
    """Records physician digital validation sign-off and clinical prescriptions in the database."""
    assessment = None
    if assessment_id:
        candidate = await get_assessment_by_id(db, assessment_id)
        if candidate and candidate.patient_id == patient_id:
            assessment = candidate
    if not assessment:
        assessment = await get_patient_latest_assessment(db, patient_id)
    if not assessment:
        return None

    # Preserve existing clinical factor scores when not explicitly overridden by the physician
    resolved_site = bool(verified_site) if verified_site is not None else bool(assessment.site_score == 1)
    resolved_ischemia = bool(verified_ischemia) if verified_ischemia is not None else bool(assessment.ischemia_score == 1)
    resolved_neuropathy = bool(verified_neuropathy) if verified_neuropathy is not None else bool(assessment.neuropathy_score == 1)
    resolved_bacterial = bool(verified_bacterial) if verified_bacterial is not None else bool(assessment.bacterial_score == 1)
    resolved_area = bool(verified_area) if verified_area is not None else bool(assessment.area_score == 1)
    resolved_depth = bool(verified_depth) if verified_depth is not None else bool(assessment.depth_score == 1)

    assessment.site_score = 1 if resolved_site else 0
    assessment.ischemia_score = 1 if resolved_ischemia else 0
    assessment.neuropathy_score = 1 if resolved_neuropathy else 0
    assessment.bacterial_score = 1 if resolved_bacterial else 0
    assessment.area_score = 1 if resolved_area else 0
    assessment.depth_score = 1 if resolved_depth else 0

    recomputed_score = (
        assessment.site_score
        + assessment.ischemia_score
        + assessment.neuropathy_score
        + assessment.bacterial_score
        + assessment.area_score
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

    # Clear pending patient re-verification flag & resolve ReverificationRequest audit rows
    if assessment.patient:
        assessment.patient.reverification_requested = False
    await db.execute(
        update(ReverificationRequest)
        .where(
            ReverificationRequest.patient_id == patient_id,
            ReverificationRequest.status == "PENDING",
        )
        .values(status="RESOLVED")
    )

    # Insert or update PhysicianValidation record
    existing_stmt = select(PhysicianValidation).where(PhysicianValidation.assessment_id == assessment.id)
    existing_res = await db.execute(existing_stmt)
    validation = existing_res.scalar_one_or_none()

    if validation:
        validation.physician_id = physician_id or "ATTENDING"
        validation.physician_name = physician_name or "Attending Physician"
        validation.verified_at = datetime.now(timezone.utc)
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
            physician_id=physician_id or "ATTENDING",
            physician_name=physician_name or "Attending Physician",
            verified_at=datetime.now(timezone.utc),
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
