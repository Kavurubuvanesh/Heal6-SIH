import json
import os
import re
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, status, Depends
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.event_bus import event_bus
from app.core.rate_limit import _client_ip
from app.core.security import get_current_doctor, authorize_doctor_or_patient_access
from app.db.patient_db import record_audit_event
from app.services.notification_service import (
    notify_clinic_critical_alert_sync,
    notify_patient_clinical_update_sync,
)
from app.crud import (
    get_patient_by_id as fetch_patient_record,
    get_active_triage_queue,
    get_patient_latest_assessment,
    get_patient_assessment_history,
    upsert_patient,
    create_wound_assessment,
    flag_patient_reverify,
    verify_patient_assessment
)

router = APIRouter()


class VerificationPayload(BaseModel):
    assessmentId: Optional[str] = None
    finalScore: Optional[int] = None
    verifiedSite: Optional[bool] = None
    verifiedIschemia: Optional[bool] = None
    verifiedNeuropathy: Optional[bool] = None
    verifiedBacterial: Optional[bool] = None
    verifiedArea: Optional[bool] = None
    verifiedDepth: Optional[bool] = None
    physicianName: Optional[str] = "Attending Physician"
    doctorNotes: Optional[str] = None
    reviewStatus: Optional[str] = "Reviewed & Prescribed"
    prescriptions: Optional[List[str]] = None
    precautions: Optional[List[str]] = None
    followUpDate: Optional[str] = None
    callBackDays: Optional[int] = None


class ReverifyPayload(BaseModel):
    patientNotes: Optional[str] = None
    extraPhotos: Optional[List[str]] = None
    reportNumber: Optional[str] = None
    assessmentId: Optional[str] = None


def _parse_safe_age(raw_age, default: int = 0) -> int:
    if raw_age is None or raw_age == "":
        return default
    try:
        v = int(raw_age)
        return max(1, min(120, v)) if v > 0 else default
    except (ValueError, TypeError):
        m = re.search(r"\d+", str(raw_age))
        if m:
            v = int(m.group(0))
            return max(1, min(120, v)) if v > 0 else default
        return default


async def add_or_update_patient_in_db(db: AsyncSession, patient_data: dict) -> dict:
    p_id = str(patient_data.get("id") or f"DFU-{uuid.uuid4().hex[:6].upper()}")[:32]
    name = patient_data.get("name", "New Patient")
    age = _parse_safe_age(patient_data.get("age", 0), default=0)
    gender = patient_data.get("gender", "Unknown")
    diabetes_type = patient_data.get("diabetesType") or "Not recorded"
    hba1c = patient_data.get("hba1c") or "Not recorded"

    existing_patient = await fetch_patient_record(db, p_id)
    is_new_patient = existing_patient is None

    patient = await upsert_patient(
        db=db,
        patient_id=p_id,
        name=name,
        age=age,
        gender=gender,
        diabetes_type=diabetes_type,
        hba1c=hba1c
    )

    assessment = await create_wound_assessment(db=db, patient=patient, data=patient_data)
    await db.commit()
    record = assessment.to_dict()
    record["isNewPatient"] = is_new_patient
    return record


@router.get("/queue", summary="Fetch active patient triage queue from Relational DB")
async def get_patient_queue(
    include_archived: bool = False,
    archived_only: bool = False,
    search: Optional[str] = None,
    risk: Optional[str] = None,
    verified: Optional[bool] = None,
    reverify_only: bool = False,
    limit: Optional[int] = None,
    offset: int = 0,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    return await get_active_triage_queue(
        db,
        include_archived=include_archived,
        archived_only=archived_only,
        search=search,
        risk=risk,
        verified=verified,
        reverify_only=reverify_only,
        limit=limit,
        offset=offset,
        compact_list=True,
    )


def _lookup_mobile_patients_sync(query: str, limit: int = 12) -> List[Dict[str, Any]]:
    from app.db.patient_db import fetchall, get_owned_patient_identifiers

    q = (query or "").strip()
    if len(q) < 2:
        return []
    safe_q = f"%{q.lower().replace('%', '')}%"
    rows = fetchall(
        """
        SELECT u.id, u.email, u.name, p.age, p.gender, p.diabetes_type, p.phone
        FROM users u
        LEFT JOIN profiles p ON u.id = p.user_id
        WHERE u.auth_provider != 'doctor'
          AND (
            LOWER(COALESCE(u.name, '')) LIKE ?
            OR LOWER(COALESCE(u.email, '')) LIKE ?
            OR LOWER(COALESCE(p.name, '')) LIKE ?
            OR LOWER(COALESCE(p.phone, '')) LIKE ?
          )
        ORDER BY u.id DESC
        LIMIT ?
        """,
        (safe_q, safe_q, safe_q, safe_q, max(1, min(limit, 25))),
    )
    results: List[Dict[str, Any]] = []
    for r in rows:
        uid = int(r["id"])
        owned_ids = get_owned_patient_identifiers(uid)
        preferred_pid = next((pid for pid in owned_ids if not pid.startswith("PT-U")), f"PT-{uid}")
        results.append({
            "userId": uid,
            "patientId": preferred_pid,
            "name": r["name"] or f"Patient #{uid}",
            "email": r["email"] or "",
            "phone": r["phone"] or "",
            "age": r["age"] or "",
            "gender": r["gender"] or "",
            "diabetesType": r["diabetes_type"] or "Type 2 DM",
        })
    return results


@router.get("/lookup-mobile", summary="Search Registered Mobile Patients to Link Clinic Intake")
async def lookup_mobile_patients(
    query: str = "",
    limit: int = 12,
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    matches = await run_in_threadpool(_lookup_mobile_patients_sync, query, limit)
    return {"success": True, "count": len(matches), "patients": matches}


@router.post("/{patient_id}/archive", summary="Archive / Discharge Patient from Active Triage Queue")
async def archive_patient(
    patient_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    patient = await fetch_patient_record(db, patient_id)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Patient {patient_id} not found.")
    patient.is_archived = True
    await db.commit()
    await event_bus.broadcast("PATIENT_ARCHIVED", {"patientId": patient_id, "isArchived": True})
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_ARCHIVED", "patient", patient_id, {"isArchived": True},
        _client_ip(request),
    )
    return {"status": "success", "patientId": patient_id, "isArchived": True}


@router.post("/{patient_id}/unarchive", summary="Restore Archived Patient to Active Triage Queue")
async def unarchive_patient(
    patient_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    patient = await fetch_patient_record(db, patient_id)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Patient {patient_id} not found.")
    patient.is_archived = False
    await db.commit()
    await event_bus.broadcast("PATIENT_ARCHIVED", {"patientId": patient_id, "isArchived": False})
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_RESTORED", "patient", patient_id, {"isArchived": False},
        _client_ip(request),
    )
    return {"status": "success", "patientId": patient_id, "isArchived": False}


@router.get("/{patient_id}/history", summary="Fetch full multi-scan longitudinal history for a patient")
async def get_patient_history(
    patient_id: str,
    limit: int = 30,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    history = await get_patient_assessment_history(db, patient_id, limit=limit)
    return {
        "success": True,
        "patientId": patient_id,
        "count": len(history),
        "assessments": history,
    }


@router.get("/{patient_id}/reverify-photos/{filename}", summary="Fetch a patient's uploaded re-verification photo angle")
async def get_reverify_photo(
    patient_id: str,
    filename: str,
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    from fastapi.responses import Response
    from app.services.object_storage import object_storage

    if not re.fullmatch(r"reverify_[A-Za-z0-9_-]+\.jpg", filename or ""):
        raise HTTPException(status_code=400, detail="Invalid re-verification photo filename.")
    safe_pid = re.sub(r"[^\w\-]", "_", patient_id).strip("_") or "patient"
    data = await run_in_threadpool(object_storage.get_bytes, f"uploads/{safe_pid}/{filename}")
    if data is None:
        raise HTTPException(status_code=404, detail="Re-verification photo not found.")
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "no-store, private"})


@router.get("/{patient_id}", summary="Get specific patient telemetry by ID")
async def get_patient_by_id(
    patient_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    assessment = await get_patient_latest_assessment(db, patient_id)
    if not assessment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Patient {patient_id} not found.")
    if actor.get("actor_role") == "doctor":
        doc = actor["doctor"]
        await run_in_threadpool(
            record_audit_event,
            "doctor", doc["email"], doc["name"],
            "PATIENT_CHART_VIEWED", "patient", patient_id, {},
            _client_ip(request),
        )
    return assessment.to_dict()


@router.post("/intake", summary="Add or update a patient in the database triage queue")
async def intake_patient(
    patient_data: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    updated = await add_or_update_patient_in_db(db, patient_data)
    await event_bus.broadcast_patient_intake(updated)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "DOCTOR_PATIENT_INTAKE", "patient", str(updated.get("id") or ""), {},
        _client_ip(request),
    )
    return {"status": "success", "patient": updated}


@router.post("/{patient_id}/reverify", summary="Patient Requests Manual Physician Re-verification")
async def request_patient_reverify(
    patient_id: str,
    payload: ReverifyPayload,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    import base64
    import io
    from pathlib import Path
    from PIL import Image
    from app.db.patient_db import execute, fetchone
    from app.services.object_storage import object_storage, make_db_thumbnail_data_url
    from app.services.report_service import build_pdf

    # Persist any extra photo angles into portable object storage + compact clinician thumbnails
    saved_photo_entries: List[Dict[str, Any]] = []
    now_iso = datetime.now(timezone.utc).isoformat()
    if payload.extraPhotos:
        from app.core.upload_safety import MAX_REVERIFY_PHOTO_BYTES, validate_and_sanitize_image_bytes

        safe_pid = re.sub(r"[^\w\-]", "_", patient_id).strip("_") or "patient"
        for idx, raw_photo in enumerate(payload.extraPhotos[:4]):
            if not isinstance(raw_photo, str) or not raw_photo.strip():
                continue
            try:
                b64_data = raw_photo.split(",", 1)[1] if "," in raw_photo else raw_photo
                photo_bytes = base64.b64decode(b64_data)
                if len(photo_bytes) > MAX_REVERIFY_PHOTO_BYTES or len(photo_bytes) == 0:
                    continue
                pil_img, clean_jpeg_bytes = await run_in_threadpool(
                    validate_and_sanitize_image_bytes, photo_bytes, 1600, 86
                )
                fname = f"reverify_{uuid.uuid4().hex[:8]}_{idx}.jpg"
                rel_key = f"uploads/{safe_pid}/{fname}"
                await run_in_threadpool(object_storage.put_bytes, rel_key, clean_jpeg_bytes, "image/jpeg")
                thumb_url = make_db_thumbnail_data_url(pil_img, max_dim=480, quality=72)
                saved_photo_entries.append({
                    "filename": fname,
                    "storageKey": rel_key,
                    "thumbnail": thumb_url,
                    "uploadedAt": now_iso,
                })
            except Exception:
                continue

    patient = await flag_patient_reverify(
        db,
        patient_id,
        payload.patientNotes,
        assessment_id=payload.assessmentId,
        reverify_photos=saved_photo_entries,
    )
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")

    await db.commit()

    # Target exact reportNumber if specified (validating ownership by patient_id), else latest report
    rep_row = None
    if payload.reportNumber:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE report_number = ? AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
            (payload.reportNumber.strip(), patient_id)
        )
    if not rep_row:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) ORDER BY id DESC LIMIT 1",
            (patient_id,)
        )

    if rep_row:
        rep_num = rep_row["report_number"]
        if rep_num:
            await run_in_threadpool(
                execute,
                "UPDATE doctor_reviews SET review_status = 'SUPERSEDED' WHERE report_number = ? AND review_status != 'SUPERSEDED'",
                (rep_num,)
            )
        else:
            await run_in_threadpool(
                execute,
                "UPDATE doctor_reviews SET review_status = 'SUPERSEDED' WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND (report_number IS NULL OR report_number = '') AND review_status != 'SUPERSEDED'",
                (patient_id,)
            )
        try:
            rep_payload = json.loads(rep_row["payload_json"] or "{}")
            rep_payload["verifiedByDoctor"] = False
            rep_payload["reverificationRequested"] = True
            rep_payload["reverifyNotes"] = payload.patientNotes or ""
            rep_payload.pop("doctorReview", None)
            if saved_photo_entries:
                rep_payload["reverifyPhotoCount"] = len(saved_photo_entries)
            await run_in_threadpool(
                execute,
                "UPDATE mobile_reports SET payload_json = ? WHERE report_number = ?",
                (json.dumps(rep_payload), rep_num)
            )

            # Rebuild PDF atomically on disk & object storage so downloading PDF never shows a stale "Physician Verified" badge
            base_dir = Path(__file__).resolve().parents[2]
            pdf_path = base_dir / "storage" / "reports" / f"{rep_num}.pdf"
            tmp_pdf_path = base_dir / "storage" / "reports" / f"_tmp_{uuid.uuid4().hex[:8]}_{rep_num}.pdf"
            tmp_pdf_path.parent.mkdir(parents=True, exist_ok=True)
            local_img_path = rep_row["image_path"]
            temp_img_path = None
            try:
                if local_img_path and not Path(local_img_path).exists():
                    raw_img = await run_in_threadpool(object_storage.get_bytes, local_img_path)
                    if raw_img:
                        temp_img_path = base_dir / "storage" / "uploads" / f"_tmp_{uuid.uuid4().hex[:8]}_{rep_num}.jpg"
                        temp_img_path.parent.mkdir(parents=True, exist_ok=True)
                        await run_in_threadpool(temp_img_path.write_bytes, raw_img)
                        local_img_path = str(temp_img_path)
                await run_in_threadpool(build_pdf, str(tmp_pdf_path), rep_payload, local_img_path)
                if tmp_pdf_path.exists():
                    pdf_bytes = await run_in_threadpool(tmp_pdf_path.read_bytes)
                    os.replace(str(tmp_pdf_path), str(pdf_path))
                    await run_in_threadpool(
                        object_storage.put_bytes,
                        f"reports/{rep_num}.pdf",
                        pdf_bytes,
                        "application/pdf",
                    )
                    if object_storage.backend != "local":
                        pdf_path.unlink(missing_ok=True)
            finally:
                tmp_pdf_path.unlink(missing_ok=True)
                if temp_img_path and temp_img_path.exists():
                    temp_img_path.unlink(missing_ok=True)
        except Exception as rev_pdf_err:
            print(f"⚠️ [REVERIFY PDF WARNING] Could not rebuild PDF: {rev_pdf_err}")

    latest_assessment = await get_patient_latest_assessment(db, patient_id)
    await event_bus.broadcast("REVERIFY_REQUESTED", {
        "patientId": patient_id,
        "patientNotes": payload.patientNotes or "",
        "reverifyPhotos": saved_photo_entries,
        "extraPhotosCount": len(saved_photo_entries),
    })
    actor_role = str(actor.get("actor_role") or "patient")
    actor_id = (
        actor["doctor"]["email"]
        if actor_role == "doctor" and actor.get("doctor")
        else str(actor.get("user_id") or patient_id)
    )
    await run_in_threadpool(
        record_audit_event,
        actor_role, actor_id, patient.name if patient else patient_id,
        "PATIENT_REVERIFY_REQUESTED", "patient", patient_id,
        {"extraPhotosSaved": len(saved_photo_entries), "hasNotes": bool((payload.patientNotes or "").strip())},
        _client_ip(request),
    )
    background_tasks.add_task(
        notify_clinic_critical_alert_sync,
        f"Patient Re-Verification Requested — {patient.name if patient else patient_id}",
        f"Patient {patient.name if patient else patient_id} ({patient_id}) requested manual physician re-verification ({len(saved_photo_entries)} extra photos). Notes: {(payload.patientNotes or '').strip()[:300] or 'None'}",
        "REVERIFY_REQUESTED",
        patient_id,
    )
    return {
        "status": "success",
        "message": f"Patient {patient_id} flagged for physician re-verification.",
        "extraPhotosSaved": len(saved_photo_entries),
        "reverifyPhotos": saved_photo_entries,
        "patient": latest_assessment.to_dict() if latest_assessment else patient.to_dict()
    }


@router.post("/{patient_id}/verify", summary="Physician Sign-Off & Execute Directive")
async def verify_patient_report(
    patient_id: str,
    payload: VerificationPayload,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    from app.db.patient_db import execute, fetchone
    from app.services.report_service import build_pdf
    from pathlib import Path

    signing_physician = doctor.get("name") or payload.physicianName or "Attending Physician"
    signing_physician_id = str(doctor.get("email") or doctor.get("id") or "ATTENDING")
    assessment = await verify_patient_assessment(
        db=db,
        patient_id=patient_id,
        assessment_id=payload.assessmentId,
        final_score=payload.finalScore,
        verified_site=payload.verifiedSite,
        verified_ischemia=payload.verifiedIschemia,
        verified_neuropathy=payload.verifiedNeuropathy,
        verified_bacterial=payload.verifiedBacterial,
        verified_area=payload.verifiedArea,
        verified_depth=payload.verifiedDepth,
        doctor_notes=payload.doctorNotes,
        physician_name=signing_physician,
        physician_id=signing_physician_id,
        review_status=payload.reviewStatus,
        prescriptions=payload.prescriptions,
        precautions=payload.precautions,
        follow_up_date=payload.followUpDate,
        call_back_days=payload.callBackDays
    )

    if not assessment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found in active database queue.")

    await db.commit()

    effective_score = int(
        assessment.final_verified_score
        if assessment.final_verified_score is not None
        else (assessment.sinbad_score or 0)
    )
    verified_triage_level = assessment.triage_level
    verified_triage_color = assessment.triage_color
    verified_healing_weeks = assessment.healing_estimate_weeks

    # Honor exact assessmentId / reportNumber before falling back to latest mobile report
    target_asmt_id = payload.assessmentId or assessment.id
    target_rep_hint = assessment.action_plan.get("reportNumber") if isinstance(assessment.action_plan, dict) else None
    rep_row = None
    if target_asmt_id:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE assessment_id = ? AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
            (target_asmt_id, patient_id)
        )
    if not rep_row and target_rep_hint:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE report_number = ? AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
            (target_rep_hint, patient_id)
        )
    if not rep_row:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) ORDER BY id DESC LIMIT 1",
            (patient_id,)
        )
    linked_report_num = rep_row["report_number"] if rep_row else target_rep_hint

    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        await run_in_threadpool(
            execute,
            '''INSERT INTO doctor_reviews(patient_identifier, report_number, physician_name, doctor_notes,
                                         review_status, prescriptions_json, precautions_json,
                                         follow_up_date, call_back_days, created_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
            (
                patient_id,
                linked_report_num,
                signing_physician,
                payload.doctorNotes or "",
                payload.reviewStatus or "Reviewed & Prescribed",
                json.dumps(payload.prescriptions or []),
                json.dumps(payload.precautions or []),
                payload.followUpDate or "",
                payload.callBackDays,
                now_iso
            )
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to persist physician review record."
        )

    # Propagate doctor's verified score, triage level, findings, protocol, and prescriptions into mobile_reports & rebuilt PDF
    if rep_row and linked_report_num:
        try:
            rep_payload = json.loads(rep_row["payload_json"] or "{}")
            rep_payload["patientIdentifier"] = patient_id
            rep_payload["verifiedByDoctor"] = True
            rep_payload["reverificationRequested"] = False
            rep_payload["riskLevel"] = verified_triage_level
            rep_payload["severityTier"] = verified_triage_level
            rep_payload["triageCategory"] = (
                "URGENT_ATTENTION" if effective_score >= 4 else ("ATTENTION_RECOMMENDED" if effective_score >= 2 else "LOW_CONCERN")
            )
            rep_payload["triageColor"] = verified_triage_color
            rep_payload["healingEstimateWeeks"] = verified_healing_weeks
            rep_payload["requiresSpecialistEscalation"] = effective_score >= 4
            if isinstance(rep_payload.get("sinbadBreakdown"), dict):
                rep_payload["sinbadBreakdown"]["totalScore"] = effective_score
                rep_payload["sinbadBreakdown"]["siteScore"] = int(assessment.site_score or 0)
                rep_payload["sinbadBreakdown"]["ischemiaScore"] = int(assessment.ischemia_score or 0)
                rep_payload["sinbadBreakdown"]["neuropathyScore"] = int(assessment.neuropathy_score or 0)
                rep_payload["sinbadBreakdown"]["infectionScore"] = int(assessment.bacterial_score or 0)
                rep_payload["sinbadBreakdown"]["areaScore"] = int(assessment.area_score or 0)
                rep_payload["sinbadBreakdown"]["depthScore"] = int(assessment.depth_score or 0)
            # Synchronize Clinical Findings & Clinical Protocol with physician overrides so PDF never contradicts itself
            existing_findings = [
                f for f in (rep_payload.get("findings") or [])
                if not str(f).startswith(("SINBAD Score:", "Physician Verified", "No active ulcerative skin breach"))
            ]
            rep_payload["findings"] = [
                f"Physician Verified Summary: SINBAD {effective_score}/6 ({verified_triage_level}) — Reviewed by {signing_physician}",
                *existing_findings,
            ]
            verified_rec = (
                "Urgent physician-verified diabetic foot escalation. Arrange immediate specialist / vascular evaluation per clinical directives."
                if effective_score >= 4
                else (
                    "Physician-verified moderate foot risk. Follow prescribed dressings, pressure offloading, and scheduled podiatry review."
                    if effective_score >= 2
                    else "Physician-verified low current foot risk. Continue preventive foot hygiene and routine surveillance."
                )
            )
            verified_deadline = (
                f"Scheduled follow-up: {payload.followUpDate}"
                if payload.followUpDate
                else ("Within 24-48 hours" if effective_score >= 4 else ("Within 7 days" if effective_score >= 2 else "Routine 30-day review"))
            )
            rep_payload["clinicalProtocol"] = {
                **(rep_payload.get("clinicalProtocol") or {}),
                "recommendation": verified_rec,
                "actionDeadline": verified_deadline,
                "doctorFeedback": payload.doctorNotes or "",
                "medications": payload.prescriptions or [],
            }
            rep_payload["recommendedActions"] = [verified_rec]
            rep_payload["doctorReview"] = {
                "physicianName": signing_physician,
                "doctorNotes": payload.doctorNotes or "",
                "reviewStatus": payload.reviewStatus or "Reviewed & Prescribed",
                "prescriptions": payload.prescriptions or [],
                "precautions": payload.precautions or [],
                "followUpDate": payload.followUpDate,
                "callBackDays": payload.callBackDays,
                "finalScore": effective_score,
                "verifiedAt": now_iso,
            }
            await run_in_threadpool(
                execute,
                "UPDATE mobile_reports SET payload_json = ? WHERE report_number = ?",
                (json.dumps(rep_payload), linked_report_num)
            )

            base_dir = Path(__file__).resolve().parents[2]
            pdf_path = base_dir / "storage" / "reports" / f"{linked_report_num}.pdf"
            tmp_pdf_path = base_dir / "storage" / "reports" / f"_tmp_{uuid.uuid4().hex[:8]}_{linked_report_num}.pdf"
            tmp_pdf_path.parent.mkdir(parents=True, exist_ok=True)
            from app.services.object_storage import object_storage
            local_img_path = rep_row["image_path"]
            temp_img_path = None
            try:
                if local_img_path and not Path(local_img_path).exists():
                    raw_img = await run_in_threadpool(object_storage.get_bytes, local_img_path)
                    if raw_img:
                        temp_img_path = base_dir / "storage" / "uploads" / f"_tmp_{uuid.uuid4().hex[:8]}_{linked_report_num}.jpg"
                        temp_img_path.parent.mkdir(parents=True, exist_ok=True)
                        await run_in_threadpool(temp_img_path.write_bytes, raw_img)
                        local_img_path = str(temp_img_path)
                await run_in_threadpool(build_pdf, str(tmp_pdf_path), rep_payload, local_img_path)
                if tmp_pdf_path.exists():
                    pdf_bytes = await run_in_threadpool(tmp_pdf_path.read_bytes)
                    os.replace(str(tmp_pdf_path), str(pdf_path))
                    await run_in_threadpool(
                        object_storage.put_bytes,
                        f"reports/{linked_report_num}.pdf",
                        pdf_bytes,
                        "application/pdf",
                    )
                    if object_storage.backend != "local":
                        pdf_path.unlink(missing_ok=True)
            finally:
                tmp_pdf_path.unlink(missing_ok=True)
                if temp_img_path and temp_img_path.exists():
                    temp_img_path.unlink(missing_ok=True)
        except Exception as pdf_err:
            print(f"⚠️ [PDF UPDATE WARNING] Could not rebuild verified PDF: {pdf_err}")

    payload_dict = payload.model_dump()
    payload_dict["assessmentId"] = assessment.id
    payload_dict["finalScore"] = effective_score
    payload_dict["triageLevel"] = verified_triage_level
    payload_dict["triageColor"] = verified_triage_color
    payload_dict["healingEstimateWeeks"] = verified_healing_weeks
    payload_dict["verifiedSite"] = bool(assessment.site_score == 1)
    payload_dict["verifiedIschemia"] = bool(assessment.ischemia_score == 1)
    payload_dict["verifiedNeuropathy"] = bool(assessment.neuropathy_score == 1)
    payload_dict["verifiedBacterial"] = bool(assessment.bacterial_score == 1)
    payload_dict["verifiedArea"] = bool(assessment.area_score == 1)
    payload_dict["verifiedDepth"] = bool(assessment.depth_score == 1)
    payload_dict["physicianName"] = signing_physician
    await event_bus.broadcast_patient_verified(patient_id, payload_dict)
    background_tasks.add_task(
        notify_patient_clinical_update_sync,
        patient_id,
        f"Doctor Review Ready ({verified_triage_level})",
        f"{signing_physician} signed off your foot screening (SINBAD {effective_score}/6). Open Heal6 to view care notes and prescriptions.",
        {"type": "doctor_review", "patientId": patient_id, "reportNumber": linked_report_num or ""},
    )
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], signing_physician,
        "DOCTOR_REPORT_VERIFIED", "patient", patient_id,
        {
            "assessmentId": assessment.id,
            "finalScore": effective_score,
            "reviewStatus": payload.reviewStatus,
            "prescriptionCount": len(payload.prescriptions or []),
        },
        _client_ip(request),
    )
    return {
        "status": "success",
        "message": f"Report for {patient_id} verified and dispatched to Central HIS Database.",
        "verified_data": payload_dict
    }


@router.get("/{patient_id}/doctor-review", summary="Fetch Latest or Report-Scoped Doctor Review & Prescriptions for Patient")
async def get_patient_doctor_review(
    patient_id: str,
    report_number: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    from app.db.patient_db import fetchone

    if report_number:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, payload_json FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
            (report_number.strip(), patient_id),
        )
        rep_num = rep_row["report_number"] if rep_row else report_number.strip()
        rep_payload = {}
        if rep_row:
            try:
                rep_payload = json.loads(rep_row["payload_json"] or "{}")
            except Exception:
                rep_payload = {}

        if rep_payload.get("reverificationRequested") and not rep_payload.get("verifiedByDoctor"):
            return {
                "patientId": patient_id,
                "reportNumber": rep_num,
                "hasReview": False,
                "verifiedByDoctor": False,
                "reverificationRequested": True,
                "reviewStatus": "Re-Verification Requested",
                "prescriptions": [],
                "precautions": [],
            }

        row = await run_in_threadpool(
            fetchone,
            "SELECT * FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND review_status != 'SUPERSEDED' ORDER BY id DESC LIMIT 1",
            (rep_num, patient_id),
        )
        if row:
            sinbad_bd = rep_payload.get("sinbadBreakdown") or {}
            doc_rev = rep_payload.get("doctorReview") or {}
            return {
                "patientId": patient_id,
                "reportNumber": rep_num,
                "hasReview": True,
                "verifiedByDoctor": True,
                "finalScore": doc_rev.get("finalScore", sinbad_bd.get("totalScore")),
                "triageLevel": rep_payload.get("riskLevel") or rep_payload.get("severityTier"),
                "triageColor": rep_payload.get("triageColor"),
                "healingEstimateWeeks": rep_payload.get("healingEstimateWeeks"),
                "verifiedSite": bool(sinbad_bd.get("siteScore") == 1) if "siteScore" in sinbad_bd else None,
                "verifiedIschemia": bool(sinbad_bd.get("ischemiaScore") == 1) if "ischemiaScore" in sinbad_bd else None,
                "verifiedNeuropathy": bool(sinbad_bd.get("neuropathyScore") == 1) if "neuropathyScore" in sinbad_bd else None,
                "verifiedBacterial": bool(sinbad_bd.get("infectionScore") == 1) if "infectionScore" in sinbad_bd else None,
                "verifiedArea": bool(sinbad_bd.get("areaScore") == 1) if "areaScore" in sinbad_bd else None,
                "verifiedDepth": bool(sinbad_bd.get("depthScore") == 1) if "depthScore" in sinbad_bd else None,
                "sinbadBreakdown": sinbad_bd,
                "physicianName": row["physician_name"] or "Attending Physician",
                "doctorNotes": row["doctor_notes"],
                "reviewStatus": row["review_status"],
                "prescriptions": json.loads(row["prescriptions_json"] or "[]"),
                "precautions": json.loads(row["precautions_json"] or "[]"),
                "followUpDate": row["follow_up_date"],
                "callBackDays": row["call_back_days"],
                "verifiedAt": row["created_at"],
            }
        return {
            "patientId": patient_id,
            "reportNumber": rep_num,
            "hasReview": False,
            "verifiedByDoctor": False,
            "reverificationRequested": False,
            "reviewStatus": "Awaiting Doctor Review",
            "prescriptions": [],
            "precautions": [],
        }

    assessment = await get_patient_latest_assessment(db, patient_id)
    if assessment:
        if assessment.verified_by_doctor:
            effective_score = int(
                assessment.final_verified_score
                if assessment.final_verified_score is not None
                else (assessment.sinbad_score or 0)
            )
            return {
                "patientId": patient_id,
                "hasReview": True,
                "verifiedByDoctor": True,
                "finalScore": effective_score,
                "triageLevel": assessment.triage_level,
                "triageColor": assessment.triage_color,
                "healingEstimateWeeks": assessment.healing_estimate_weeks,
                "verifiedSite": bool(assessment.site_score == 1),
                "verifiedIschemia": bool(assessment.ischemia_score == 1),
                "verifiedNeuropathy": bool(assessment.neuropathy_score == 1),
                "verifiedBacterial": bool(assessment.bacterial_score == 1),
                "verifiedArea": bool(assessment.area_score == 1),
                "verifiedDepth": bool(assessment.depth_score == 1),
                "physicianName": assessment.validation.physician_name if assessment.validation else "Attending Physician",
                "doctorNotes": assessment.doctor_verification_notes or (assessment.validation.doctor_notes if assessment.validation else ""),
                "reviewStatus": assessment.validation.review_status if assessment.validation else "Reviewed & Prescribed",
                "prescriptions": assessment.validation.prescriptions if (assessment.validation and assessment.validation.prescriptions) else [],
                "precautions": assessment.validation.precautions if (assessment.validation and assessment.validation.precautions) else [],
                "followUpDate": assessment.validation.follow_up_date if assessment.validation else None,
                "callBackDays": assessment.validation.call_back_days if assessment.validation else None,
                "verifiedAt": assessment.validation.verified_at.isoformat() if (assessment.validation and assessment.validation.verified_at) else None
            }
        # Latest assessment exists and is NOT yet verified (or re-verification was requested)
        return {
            "patientId": patient_id,
            "hasReview": False,
            "verifiedByDoctor": False,
            "reverificationRequested": bool(assessment.patient and assessment.patient.reverification_requested),
            "reviewStatus": "Awaiting Doctor Review",
            "prescriptions": [],
            "precautions": []
        }

    row = await run_in_threadpool(
        fetchone,
        "SELECT * FROM doctor_reviews WHERE patient_identifier = ? AND review_status != 'SUPERSEDED' ORDER BY id DESC LIMIT 1",
        (patient_id,)
    )
    if row:
        return {
            "patientId": patient_id,
            "hasReview": True,
            "verifiedByDoctor": True,
            "physicianName": row["physician_name"],
            "doctorNotes": row["doctor_notes"],
            "reviewStatus": row["review_status"],
            "prescriptions": json.loads(row["prescriptions_json"] or "[]"),
            "precautions": json.loads(row["precautions_json"] or "[]"),
            "followUpDate": row["follow_up_date"],
            "callBackDays": row["call_back_days"],
            "verifiedAt": row["created_at"]
        }

    return {
        "patientId": patient_id,
        "hasReview": False,
        "verifiedByDoctor": False,
        "reviewStatus": "Awaiting Doctor Review",
        "prescriptions": [],
        "precautions": []
    }


class ReferralPayload(BaseModel):
    department: str = "limb_salvage"
    departmentLabel: Optional[str] = None
    priority: str = "expedited"  # stat | expedited | routine
    clinicalNotes: str
    physicianName: Optional[str] = "Attending Physician"
    patientName: Optional[str] = None
    sinbadScore: Optional[int] = 0
    woundAreaCm2: Optional[float] = 0.0
    infectionRiskPercent: Optional[float] = 0.0
    locationLabel: Optional[str] = None


def _ensure_referrals_table():
    from app.db.patient_db import init_patient_db
    init_patient_db()


def _insert_referral_sync(record: dict) -> dict:
    from app.db.patient_db import execute
    _ensure_referrals_table()
    ref_id = execute(
        """
        INSERT INTO vascular_referrals (
            referral_code, patient_id, patient_name, department, department_label,
            priority, clinical_notes, physician_name, sinbad_score, wound_area_cm2,
            infection_risk_percent, location_label, status, fhir_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            record["referralCode"],
            record["patientId"],
            record["patientName"],
            record["department"],
            record["departmentLabel"],
            record["priority"],
            record["clinicalNotes"],
            record["physicianName"],
            record["sinbadScore"],
            record["woundAreaCm2"],
            record["infectionRiskPercent"],
            record["locationLabel"],
            record["status"],
            json.dumps(record["fhirServiceRequest"]),
            record["createdAt"],
        ),
    )
    record["id"] = ref_id
    return record


def _list_referrals_sync(patient_id: str) -> list:
    from app.db.patient_db import fetchall
    _ensure_referrals_table()
    rows = fetchall(
        """
        SELECT * FROM vascular_referrals
        WHERE patient_id = ?
        ORDER BY id DESC
        LIMIT 25
        """,
        (patient_id,),
    )
    results = []
    for row in rows:
        results.append({
            "id": row["id"],
            "referralCode": row["referral_code"],
            "patientId": row["patient_id"],
            "patientName": row["patient_name"],
            "department": row["department"],
            "departmentLabel": row["department_label"],
            "priority": row["priority"],
            "clinicalNotes": row["clinical_notes"],
            "physicianName": row["physician_name"],
            "sinbadScore": row["sinbad_score"],
            "woundAreaCm2": row["wound_area_cm2"],
            "infectionRiskPercent": row["infection_risk_percent"],
            "locationLabel": row["location_label"],
            "status": row["status"],
            "fhirServiceRequest": json.loads(row["fhir_json"] or "{}"),
            "createdAt": row["created_at"],
        })
    return results


@router.post("/{patient_id}/referrals", summary="Dispatch & Persist Specialist Vascular Surgery Referral")
async def create_patient_referral(
    patient_id: str,
    payload: ReferralPayload,
    request: Request,
    background_tasks: BackgroundTasks,
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    dept_map = {
        "limb_salvage": "Acute Limb Salvage & Vascular Surgery (On-Call)",
        "vascular_surgery": "Endovascular & Arterial Revascularization Unit",
        "podiatric_surgery": "Multidisciplinary Diabetic Foot & Podiatric Surgery",
        "infectious_disease": "Infectious Disease & Osteomyelitis Consult Service",
    }
    dept_label = payload.departmentLabel or dept_map.get(payload.department, payload.department)
    now_iso = datetime.now(timezone.utc).isoformat()
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    referral_code = f"REF-VAS-{date_part}-{uuid.uuid4().hex[:4].upper()}"

    fhir_priority = (
        "stat" if payload.priority == "stat" else "asap" if payload.priority == "expedited" else "routine"
    )
    signing_physician = doctor.get("name") or "Attending Physician"
    snomed_dept_map = {
        "limb_salvage": ("306206005", "Referral to vascular surgery service"),
        "vascular_surgery": ("306206005", "Referral to vascular surgery service"),
        "podiatric_surgery": ("306181006", "Referral to podiatry service"),
        "infectious_disease": ("306163007", "Referral to infectious diseases service"),
    }
    snomed_code, snomed_display = snomed_dept_map.get(
        payload.department,
        ("3457005", "Patient referral"),
    )
    fhir_service_request = {
        "resourceType": "ServiceRequest",
        "id": referral_code,
        "status": "active",
        "intent": "order",
        "priority": fhir_priority,
        "category": [
            {
                "coding": [
                    {
                        "system": "http://snomed.info/sct",
                        "code": snomed_code,
                        "display": snomed_display,
                    }
                ]
            }
        ],
        "code": {
            "coding": [
                {
                    "system": "http://snomed.info/sct",
                    "code": snomed_code,
                    "display": snomed_display,
                }
            ],
            "text": dept_label,
        },
        "subject": {
            "reference": f"Patient/{patient_id}",
            "display": payload.patientName or patient_id,
        },
        "authoredOn": now_iso,
        "requester": {"display": signing_physician},
        "performer": [{"display": dept_label}],
        "note": [{"text": payload.clinicalNotes}],
        "supportingInfo": [
            {
                "display": (
                    f"SINBAD {payload.sinbadScore or 0}/6 | "
                    f"Area {round(float(payload.woundAreaCm2 or 0), 2)} cm² | "
                    f"Infection Risk {round(float(payload.infectionRiskPercent or 0), 1)}%"
                )
            }
        ],
    }

    record = {
        "referralCode": referral_code,
        "patientId": patient_id,
        "patientName": payload.patientName or patient_id,
        "department": payload.department,
        "departmentLabel": dept_label,
        "priority": payload.priority,
        "clinicalNotes": payload.clinicalNotes,
        "physicianName": signing_physician,
        "sinbadScore": int(payload.sinbadScore or 0),
        "woundAreaCm2": float(payload.woundAreaCm2 or 0.0),
        "infectionRiskPercent": float(payload.infectionRiskPercent or 0.0),
        "locationLabel": payload.locationLabel or "Plantar Foot",
        "status": "DISPATCHED",
        "fhirServiceRequest": fhir_service_request,
        "createdAt": now_iso,
    }

    saved = await run_in_threadpool(_insert_referral_sync, record)
    await event_bus.broadcast("VASCULAR_REFERRAL_DISPATCHED", {
        "referralCode": saved["referralCode"],
        "patientId": patient_id,
        "patientName": saved["patientName"],
        "departmentLabel": dept_label,
        "priority": payload.priority,
        "createdAt": now_iso,
    })
    prio_tag = "URGENT STAT" if payload.priority == "stat" else payload.priority.upper()
    background_tasks.add_task(
        notify_patient_clinical_update_sync,
        patient_id,
        f"{prio_tag} Specialist Referral Issued",
        f"{signing_physician} referred you to {dept_label} ({saved['referralCode']}). Please review instructions in Heal6 promptly.",
        {"type": "vascular_referral", "patientId": patient_id, "referralCode": saved["referralCode"], "priority": payload.priority},
    )
    if payload.priority == "stat":
        background_tasks.add_task(
            notify_clinic_critical_alert_sync,
            f"STAT Specialist Referral ({saved['referralCode']}) — {saved['patientName']}",
            f"{signing_physician} dispatched a STAT referral to {dept_label} for {saved['patientName']} ({patient_id}): {payload.clinicalNotes}",
            "VASCULAR_REFERRAL_DISPATCHED",
            patient_id,
        )
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "VASCULAR_REFERRAL_DISPATCHED", "referral", saved["referralCode"],
        {"patientId": patient_id, "department": payload.department, "priority": payload.priority},
        _client_ip(request),
    )

    return {
        "success": True,
        "referral": saved,
        "fhir_service_request": fhir_service_request,
    }


@router.get("/{patient_id}/referrals", summary="Fetch Persisted Specialist Referrals for Patient")
async def get_patient_referrals(
    patient_id: str,
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    referrals = await run_in_threadpool(_list_referrals_sync, patient_id)
    return {
        "success": True,
        "patientId": patient_id,
        "referrals": referrals,
    }
