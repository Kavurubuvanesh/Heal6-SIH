import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response, status, Depends
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from sqlalchemy import text as sa_text
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.core.event_bus import event_bus
from app.core.rate_limit import _client_ip
from app.core.security import get_current_doctor, require_doctor_roles, authorize_doctor_or_patient_access
from app.db.patient_db import record_audit_event
from app.services.notification_service import (
    mask_patient_ref,
    notify_clinic_critical_alert_sync,
    notify_patient_clinical_update_sync,
)
from app.crud import (
    get_patient_by_id as fetch_patient_record,
    get_active_triage_queue,
    count_active_triage_queue,
    get_clinic_analytics_summary,
    get_patient_latest_assessment,
    get_patient_assessment_history,
    upsert_patient,
    create_wound_assessment,
    flag_patient_reverify,
    verify_patient_assessment
)

logger = logging.getLogger("heal6.patients")
router = APIRouter()


def _assert_same_clinic_doctor(patient_obj: Any, doctor: Dict[str, Any]) -> None:
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip()
    pat_clinic = str(getattr(patient_obj, "clinic_id", None) or "default-clinic").strip()
    if doc_clinic != pat_clinic:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Patient record not found in your clinic.",
        )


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


async def add_or_update_patient_in_db(db: AsyncSession, patient_data: dict, commit: bool = True) -> dict:
    p_id = str(patient_data.get("id") or f"DFU-{uuid.uuid4().hex[:6].upper()}").strip()[:64]
    raw_name = str(patient_data.get("name") or "").strip()[:128]
    name = raw_name or "New Patient"
    parsed_age = _parse_safe_age(patient_data.get("age"), default=0)
    age: Optional[int] = parsed_age if parsed_age > 0 else None
    raw_gender = str(patient_data.get("gender") or "").strip()[:32] or None
    raw_diabetes = str(patient_data.get("diabetesType") or "").strip()[:128] or None
    raw_hba1c = str(patient_data.get("hba1c") or "").strip()[:32] or None

    existing_patient = await fetch_patient_record(db, p_id)
    is_new_patient = existing_patient is None

    clinic_id = str(patient_data.get("clinicId") or patient_data.get("clinic_id") or "default-clinic").strip()[:64] or "default-clinic"
    patient = await upsert_patient(
        db=db,
        patient_id=p_id,
        name=name,
        age=age,
        gender=raw_gender,
        diabetes_type=raw_diabetes,
        hba1c=raw_hba1c,
        clinic_id=clinic_id,
    )

    assessment = await create_wound_assessment(db=db, patient=patient, data=patient_data)
    if commit:
        await db.commit()
    else:
        await db.flush()
    record = assessment.to_dict()
    record["isNewPatient"] = is_new_patient
    return record


@router.get("/queue", summary="Fetch active patient triage queue from Relational DB")
async def get_patient_queue(
    response: Response,
    include_archived: bool = False,
    archived_only: bool = False,
    search: Optional[str] = None,
    risk: Optional[str] = None,
    verified: Optional[bool] = None,
    reverify_only: bool = False,
    sort_by: str = "urgency",
    limit: Optional[int] = None,
    offset: int = 0,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    clinic_id = str(doctor.get("clinic_id") or "default-clinic").strip()
    total_cnt = await count_active_triage_queue(
        db,
        include_archived=include_archived,
        archived_only=archived_only,
        search=search,
        risk=risk,
        verified=verified,
        reverify_only=reverify_only,
        clinic_id=clinic_id,
    )
    response.headers["X-Total-Count"] = str(total_cnt)
    return await get_active_triage_queue(
        db,
        include_archived=include_archived,
        archived_only=archived_only,
        search=search,
        risk=risk,
        verified=verified,
        reverify_only=reverify_only,
        clinic_id=clinic_id,
        sort_by=sort_by,
        limit=limit,
        offset=offset,
        compact_list=True,
    )


@router.get("/analytics/summary", summary="Fetch Full Clinic-Wide Epidemiology & Analytics Summary")
async def get_analytics_summary(
    include_archived: bool = False,
    slice: str = "all",
    etiology: str = "all",
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    from app.db.patient_db import fetchall, init_patient_db
    await run_in_threadpool(init_patient_db)
    clinic_id = str(doctor.get("clinic_id") or "default-clinic").strip()
    summary = await get_clinic_analytics_summary(
        db,
        clinic_id=clinic_id,
        include_archived=include_archived,
        slice_filter=slice,
        etiology_filter=etiology,
    )
    appt_rows = await run_in_threadpool(
        fetchall,
        "SELECT COALESCE(UPPER(status), 'REQUESTED') AS st, COUNT(*) AS cnt FROM appointments WHERE clinic_id = ? GROUP BY COALESCE(UPPER(status), 'REQUESTED')",
        (clinic_id,),
    )
    stage_counts = {str(r["st"] or "REQUESTED").upper(): int(r["cnt"] or 0) for r in appt_rows}
    appts_total = sum(stage_counts.values())
    summary["apptsTotal"] = appts_total
    summary["apptStages"] = [
        {"label": "Requested", "count": stage_counts.get("REQUESTED", 0), "color": "bg-amber-400"},
        {"label": "Confirmed", "count": stage_counts.get("CONFIRMED", 0), "color": "bg-emerald-500"},
        {"label": "Rescheduled", "count": stage_counts.get("RESCHEDULED", 0), "color": "bg-sky-500"},
        {"label": "Completed", "count": stage_counts.get("COMPLETED", 0), "color": "bg-[#12464e] dark:bg-[#aceba7]"},
        {"label": "Cancelled", "count": stage_counts.get("CANCELLED", 0), "color": "bg-rose-500"},
    ]
    return summary


def _lookup_mobile_patients_sync(query: str, limit: int = 12, clinic_id: str = "default-clinic") -> List[Dict[str, Any]]:
    from app.db.patient_db import fetchall

    q = (query or "").strip()
    if len(q) < 2:
        return []
    safe_clinic = str(clinic_id or "default-clinic").strip()[:64] or "default-clinic"
    q_low = q.lower()
    escaped_q = q_low.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    safe_q = f"%{escaped_q}%"
    rows = fetchall(
        """
        SELECT u.id, u.email, u.name, p.age, p.gender, p.diabetes_type, p.phone
        FROM users u
        LEFT JOIN profiles p ON u.id = p.user_id
        WHERE u.auth_provider != 'doctor'
          AND (
            (
              (
                EXISTS (
                  SELECT 1 FROM mobile_reports mr
                  WHERE mr.user_id = u.id AND COALESCE(mr.clinic_id, 'default-clinic') = ?
                )
                OR EXISTS (
                  SELECT 1 FROM appointments ap
                  WHERE ap.user_id = u.id AND COALESCE(ap.clinic_id, 'default-clinic') = ?
                )
              )
              AND (
                LOWER(COALESCE(u.name, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(u.email, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\'
                OR LOWER(COALESCE(p.phone, '')) LIKE ? ESCAPE '\\'
              )
            )
            OR (
              NOT EXISTS (
                SELECT 1 FROM mobile_reports mr_other
                WHERE mr_other.user_id = u.id AND COALESCE(mr_other.clinic_id, 'default-clinic') != ?
              )
              AND NOT EXISTS (
                SELECT 1 FROM appointments ap_other
                WHERE ap_other.user_id = u.id AND COALESCE(ap_other.clinic_id, 'default-clinic') != ?
              )
              AND (
                LOWER(TRIM(COALESCE(u.email, ''))) = ?
                OR (LENGTH(?) >= 6 AND LOWER(TRIM(COALESCE(p.phone, ''))) = ?)
              )
            )
          )
        ORDER BY u.id DESC
        LIMIT ?
        """,
        (safe_clinic, safe_clinic, safe_q, safe_q, safe_q, safe_q, safe_clinic, safe_clinic, q_low, q_low, q_low, max(1, min(limit, 25))),
    )
    if not rows:
        return []

    uids = [int(r["id"]) for r in rows]
    uid_placeholders = ",".join("?" for _ in uids)
    owned_by_uid: Dict[int, List[str]] = {uid: [] for uid in uids}
    for tbl in ("mobile_reports", "appointments"):
        pid_rows = fetchall(
            f"SELECT DISTINCT user_id, patient_identifier FROM {tbl} WHERE user_id IN ({uid_placeholders}) AND COALESCE(clinic_id, 'default-clinic') = ? AND patient_identifier IS NOT NULL AND patient_identifier != ''",
            (*uids, safe_clinic),
        )
        for pr in pid_rows:
            uid_val = int(pr["user_id"])
            val = str(pr["patient_identifier"] or "").strip()
            if val and val not in owned_by_uid[uid_val]:
                owned_by_uid[uid_val].append(val)

    results: List[Dict[str, Any]] = []
    for r in rows:
        uid = int(r["id"])
        owned_ids = owned_by_uid.get(uid, [])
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
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    matches = await run_in_threadpool(_lookup_mobile_patients_sync, query, limit, doc_clinic)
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
    _assert_same_clinic_doctor(patient, doctor)
    patient.is_archived = True
    await db.commit()
    pat_clinic = str(getattr(patient, "clinic_id", None) or doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast("PATIENT_ARCHIVED", {"patientId": patient_id, "isArchived": True}, clinic_id=pat_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_ARCHIVED", "patient", patient_id, {"isArchived": True},
        _client_ip(request),
        pat_clinic,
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
    _assert_same_clinic_doctor(patient, doctor)
    patient.is_archived = False
    await db.commit()
    pat_clinic = str(getattr(patient, "clinic_id", None) or doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast("PATIENT_ARCHIVED", {"patientId": patient_id, "isArchived": False}, clinic_id=pat_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_RESTORED", "patient", patient_id, {"isArchived": False},
        _client_ip(request),
        pat_clinic,
    )
    return {"status": "success", "patientId": patient_id, "isArchived": False}


class UpdatePatientDemographicsPayload(BaseModel):
    name: Optional[str] = None
    age: Optional[Any] = None
    gender: Optional[str] = None
    diabetesType: Optional[str] = None
    hba1c: Optional[str] = None
    locationLabel: Optional[str] = None


class MergePatientPayload(BaseModel):
    sourcePatientId: str


async def _rebuild_report_pdf_async(report_number: str, rep_payload: dict, image_path: Optional[str]) -> None:
    """Rebuilds and persists the authoritative clinical PDF for a report using committed DB state."""
    from pathlib import Path
    from app.services.report_service import build_pdf
    from app.services.object_storage import object_storage

    if not report_number or not isinstance(rep_payload, dict):
        return
    try:
        base_dir = Path(__file__).resolve().parents[2]
        tmp_pdf_path = base_dir / "storage" / "reports" / f"_tmp_{uuid.uuid4().hex[:8]}_{report_number}.pdf"
        tmp_pdf_path.parent.mkdir(parents=True, exist_ok=True)
        local_img_path = image_path
        temp_img_path = None
        try:
            if local_img_path and not Path(local_img_path).exists():
                raw_img = await run_in_threadpool(object_storage.get_bytes, local_img_path)
                if raw_img:
                    temp_img_path = base_dir / "storage" / "uploads" / f"_tmp_{uuid.uuid4().hex[:8]}_{report_number}.jpg"
                    temp_img_path.parent.mkdir(parents=True, exist_ok=True)
                    await run_in_threadpool(temp_img_path.write_bytes, raw_img)
                    local_img_path = str(temp_img_path)
            await run_in_threadpool(build_pdf, str(tmp_pdf_path), rep_payload, local_img_path)
            if tmp_pdf_path.exists():
                pdf_bytes = await run_in_threadpool(tmp_pdf_path.read_bytes)
                await run_in_threadpool(
                    object_storage.put_bytes,
                    f"reports/{report_number}.pdf",
                    pdf_bytes,
                    "application/pdf",
                )
        finally:
            tmp_pdf_path.unlink(missing_ok=True)
            if temp_img_path and temp_img_path.exists():
                temp_img_path.unlink(missing_ok=True)
    except Exception as pdf_err:
        logger.warning("Could not rebuild clinical PDF for %s: %s", report_number, pdf_err)


def _rebuild_report_pdf_sync_wrapper(report_number: str, rep_payload: dict, image_path: Optional[str]) -> None:
    """BackgroundTasks-friendly sync PDF rebuild for older reports."""
    import asyncio
    try:
        asyncio.run(_rebuild_report_pdf_async(report_number, rep_payload, image_path))
    except Exception as exc:
        logger.warning("Background PDF rebuild failed for %s: %s", report_number, exc)


async def _resolve_patient_owner_uid_async(db: AsyncSession, pid: str) -> Optional[int]:
    """Resolves registered mobile/web user_id owning a patient_identifier, if any."""
    clean = (pid or "").strip()
    if not clean:
        return None
    m = re.fullmatch(r"pt-(?:u0*)?(\d+)", clean.lower())
    if m:
        return int(m.group(1))
    rep_uid = (await db.execute(
        sa_text(
            "SELECT user_id FROM mobile_reports "
            "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) AND user_id IS NOT NULL "
            "ORDER BY id DESC LIMIT 1"
        ),
        {"pid": clean},
    )).scalar_one_or_none()
    if rep_uid is not None:
        return int(rep_uid)
    appt_uid = (await db.execute(
        sa_text(
            "SELECT user_id FROM appointments "
            "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) AND user_id IS NOT NULL "
            "ORDER BY id DESC LIMIT 1"
        ),
        {"pid": clean},
    )).scalar_one_or_none()
    return int(appt_uid) if appt_uid is not None else None


@router.patch("/{patient_id}", summary="Edit Patient Demographics & Clinical Profile")
async def update_patient_demographics(
    patient_id: str,
    payload: UpdatePatientDemographicsPayload,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    from app.db.patient_db import init_patient_db
    await run_in_threadpool(init_patient_db)
    patient = await fetch_patient_record(db, patient_id)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Patient {patient_id} not found.")
    _assert_same_clinic_doctor(patient, doctor)

    if payload.name is not None:
        clean_name = str(payload.name).strip()[:128]
        if clean_name:
            patient.name = clean_name
    if payload.age is not None:
        if payload.age == "" or payload.age == 0:
            patient.age = None
        else:
            parsed = _parse_safe_age(payload.age, default=0)
            patient.age = parsed if parsed > 0 else None
    if payload.gender is not None:
        clean_gender = str(payload.gender).strip()[:32]
        if clean_gender:
            patient.gender = clean_gender
    if payload.diabetesType is not None:
        clean_dm = str(payload.diabetesType).strip()[:128]
        if clean_dm:
            patient.diabetes_type = clean_dm
    if payload.hba1c is not None:
        clean_hb = str(payload.hba1c).strip()[:32]
        patient.hba1c = clean_hb or "Not recorded"

    latest = await get_patient_latest_assessment(db, patient.id)
    edited_location: Optional[str] = None
    if latest and payload.locationLabel is not None:
        clean_loc = str(payload.locationLabel).strip()[:128]
        if clean_loc:
            latest.location_label = clean_loc
            edited_location = clean_loc

    # Keep linked mobile_reports snapshot synchronized inside same transaction
    rep_rows = (await db.execute(
        sa_text(
            "SELECT id, report_number, image_path, payload_json FROM mobile_reports "
            "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) ORDER BY id DESC"
        ),
        {"pid": patient.id},
    )).mappings().all()
    pdf_targets: List[tuple] = []
    for rr in rep_rows:
        try:
            pj = json.loads(rr["payload_json"] or "{}")
            prof = pj.get("profile") if isinstance(pj.get("profile"), dict) else {}
            prof["name"] = patient.name
            prof["age"] = patient.age
            prof["gender"] = patient.gender
            prof["diabetesType"] = patient.diabetes_type
            prof["hba1c"] = patient.hba1c
            pj["profile"] = prof
            if edited_location is not None and not pdf_targets:
                pj["locationLabel"] = edited_location
            await db.execute(
                sa_text("UPDATE mobile_reports SET payload_json = :pj WHERE id = :rid"),
                {"pj": json.dumps(pj), "rid": rr["id"]},
            )
            if rr["report_number"]:
                pdf_targets.append((str(rr["report_number"]), pj, rr["image_path"]))
        except Exception:
            pass

    # Keep linked mobile user profile & users.name synchronized when exactly 1 mobile user owns this chart
    try:
        owner_rows = (await db.execute(
            sa_text(
                "SELECT DISTINCT user_id FROM mobile_reports "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) AND user_id IS NOT NULL"
            ),
            {"pid": patient.id},
        )).scalars().all()
        unique_owners = sorted({int(uid) for uid in owner_rows if uid is not None})
        if len(unique_owners) == 1:
            owner_uid = unique_owners[0]
            if payload.name is not None and patient.name:
                await db.execute(
                    sa_text("UPDATE users SET name = :name WHERE id = :uid"),
                    {"name": patient.name, "uid": owner_uid},
                )
            prof_updates: dict = {}
            if payload.age is not None and patient.age is not None:
                prof_updates["age"] = str(patient.age)
            if payload.gender is not None and patient.gender:
                prof_updates["gender"] = patient.gender
            if payload.diabetesType is not None and patient.diabetes_type:
                prof_updates["diabetes_type"] = patient.diabetes_type
            if payload.hba1c is not None:
                prof_updates["hba1c"] = "" if (patient.hba1c or "").strip().lower() == "not recorded" else (patient.hba1c or "")
            if prof_updates:
                set_clause = ", ".join(f"{col} = :{col}" for col in prof_updates)
                prof_updates["uid"] = owner_uid
                await db.execute(
                    sa_text(f"UPDATE profiles SET {set_clause} WHERE user_id = :uid"),
                    prof_updates,
                )
    except Exception:
        pass

    await db.commit()
    if pdf_targets:
        latest_rep_num, latest_pj, latest_img = pdf_targets[0]
        await _rebuild_report_pdf_async(latest_rep_num, latest_pj, latest_img)
        for older_rep_num, older_pj, older_img in pdf_targets[1:5]:
            background_tasks.add_task(_rebuild_report_pdf_sync_wrapper, older_rep_num, older_pj, older_img)
    refreshed = await get_patient_latest_assessment(db, patient.id)
    updated_dict = refreshed.to_dict() if refreshed else patient.to_dict()
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast_patient_updated(updated_dict, clinic_id=doc_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_DEMOGRAPHICS_UPDATED", "patient", patient.id,
        {"name": patient.name, "hba1c": patient.hba1c, "diabetesType": patient.diabetes_type},
        _client_ip(request),
        doc_clinic,
    )
    return {"status": "success", "patient": updated_dict}


@router.delete("/{patient_id}", summary="Permanently Delete Duplicate / Walk-In Patient Chart (Attending / Admin)")
async def delete_patient_chart(
    patient_id: str,
    request: Request,
    confirm: bool = Query(default=False),
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin", "attending")),
):
    from app.db.patient_db import init_patient_db, _purge_reverify_photos_sync
    from app.services.object_storage import object_storage

    if not confirm:
        raise HTTPException(
            status_code=400,
            detail="Permanent deletion requires ?confirm=true.",
        )

    await run_in_threadpool(init_patient_db)
    patient = await fetch_patient_record(db, patient_id)
    if not patient:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Patient {patient_id} not found.")
    _assert_same_clinic_doctor(patient, doctor)

    canonical_pid = patient.id
    extra_keys: List[str] = []
    history_rows = await get_patient_assessment_history(db, canonical_pid, limit=100)
    for hr in history_rows:
        for entry in (hr.get("reverifyPhotos") or []):
            if isinstance(entry, dict) and entry.get("storageKey"):
                extra_keys.append(str(entry["storageKey"]))

    reps = (await db.execute(
        sa_text("SELECT report_number, image_path FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid))"),
        {"pid": canonical_pid},
    )).mappings().all()

    for r in reps:
        rep_num = r["report_number"]
        if rep_num:
            await db.execute(sa_text("DELETE FROM pdf_tokens WHERE UPPER(report_number) = UPPER(:rep)"), {"rep": rep_num})
            await db.execute(sa_text("DELETE FROM doctor_reviews WHERE UPPER(report_number) = UPPER(:rep)"), {"rep": rep_num})
    await db.execute(sa_text("DELETE FROM doctor_reviews WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid))"), {"pid": canonical_pid})
    await db.execute(sa_text("DELETE FROM vascular_referrals WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(:pid))"), {"pid": canonical_pid})
    await db.execute(sa_text("DELETE FROM appointments WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid))"), {"pid": canonical_pid})
    await db.execute(sa_text("DELETE FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid))"), {"pid": canonical_pid})
    await db.delete(patient)
    await db.commit()

    for r in reps:
        if r["report_number"]:
            await run_in_threadpool(object_storage.delete_object, f"reports/{r['report_number']}.pdf")
        if r["image_path"]:
            await run_in_threadpool(object_storage.delete_object, str(r["image_path"]))
    await run_in_threadpool(_purge_reverify_photos_sync, [canonical_pid], extra_keys)

    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast_patient_deleted([canonical_pid], clinic_id=doc_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_DELETED_BY_CLINICIAN", "patient", canonical_pid,
        {"deletedReports": len(reps)},
        _client_ip(request),
        doc_clinic,
    )
    return {"status": "success", "deletedPatientId": canonical_pid, "deletedReports": len(reps)}


@router.post("/{target_patient_id}/merge", summary="Merge Duplicate Patient Chart Into Canonical Record (Attending / Admin)")
async def merge_patient_charts(
    target_patient_id: str,
    payload: MergePatientPayload,
    request: Request,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin", "attending")),
):
    from app.db.patient_db import init_patient_db
    await run_in_threadpool(init_patient_db)
    source_id = (payload.sourcePatientId or "").strip()
    if not source_id:
        raise HTTPException(status_code=400, detail="sourcePatientId is required.")

    target = await fetch_patient_record(db, target_patient_id)
    if not target:
        raise HTTPException(status_code=404, detail=f"Target patient {target_patient_id} not found.")
    _assert_same_clinic_doctor(target, doctor)

    source = await fetch_patient_record(db, source_id)
    if not source:
        raise HTTPException(status_code=404, detail=f"Source patient {source_id} not found.")
    _assert_same_clinic_doctor(source, doctor)

    if target.id.lower() == source.id.lower():
        raise HTTPException(status_code=400, detail="Cannot merge a patient record into itself.")

    t_id = target.id
    s_id = source.id

    target_uid = await _resolve_patient_owner_uid_async(db, t_id)
    source_uid = await _resolve_patient_owner_uid_async(db, s_id)
    if target_uid is not None and source_uid is not None and target_uid != source_uid:
        raise HTTPException(
            status_code=400,
            detail="Cannot merge two different registered patient accounts.",
        )
    canonical_uid = target_uid if target_uid is not None else source_uid

    await db.execute(
        sa_text("UPDATE wound_assessments SET patient_id = :tid WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(:sid))"),
        {"tid": t_id, "sid": s_id},
    )
    await db.execute(
        sa_text("UPDATE reverification_requests SET patient_id = :tid WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(:sid))"),
        {"tid": t_id, "sid": s_id},
    )
    migrated_reps = (await db.execute(
        sa_text("SELECT id, payload_json FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"),
        {"sid": s_id},
    )).mappings().all()
    if canonical_uid is not None:
        await db.execute(
            sa_text(
                "UPDATE mobile_reports SET patient_identifier = :tid, user_id = COALESCE(user_id, :uid) "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"
            ),
            {"tid": t_id, "sid": s_id, "uid": canonical_uid},
        )
        await db.execute(
            sa_text(
                "UPDATE mobile_reports SET user_id = :uid "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:tid)) AND user_id IS NULL"
            ),
            {"tid": t_id, "uid": canonical_uid},
        )
    else:
        await db.execute(
            sa_text("UPDATE mobile_reports SET patient_identifier = :tid WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"),
            {"tid": t_id, "sid": s_id},
        )
    for mr in migrated_reps:
        try:
            pj = json.loads(mr["payload_json"] or "{}")
            pj["patientIdentifier"] = t_id
            pj["patient_id"] = t_id
            await db.execute(
                sa_text("UPDATE mobile_reports SET payload_json = :pj WHERE id = :rid"),
                {"pj": json.dumps(pj), "rid": mr["id"]},
            )
        except Exception:
            pass
    if canonical_uid is not None:
        await db.execute(
            sa_text(
                "UPDATE appointments SET patient_identifier = :tid, user_id = COALESCE(user_id, :uid) "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"
            ),
            {"tid": t_id, "sid": s_id, "uid": canonical_uid},
        )
        await db.execute(
            sa_text(
                "UPDATE appointments SET user_id = :uid "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:tid)) AND user_id IS NULL"
            ),
            {"tid": t_id, "uid": canonical_uid},
        )
    else:
        await db.execute(
            sa_text("UPDATE appointments SET patient_identifier = :tid WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"),
            {"tid": t_id, "sid": s_id},
        )
    await db.execute(
        sa_text("UPDATE doctor_reviews SET patient_identifier = :tid WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:sid))"),
        {"tid": t_id, "sid": s_id},
    )
    await db.execute(
        sa_text("UPDATE vascular_referrals SET patient_id = :tid WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(:sid))"),
        {"tid": t_id, "sid": s_id},
    )
    # Delete empty source patient directly via SQL so cascade doesn't look for cached relationships
    await db.execute(sa_text("DELETE FROM patients WHERE id = :sid"), {"sid": s_id})
    await db.commit()

    refreshed = await get_patient_latest_assessment(db, t_id)
    updated_dict = refreshed.to_dict() if refreshed else target.to_dict()
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast_patient_deleted([s_id], clinic_id=doc_clinic)
    await event_bus.broadcast_patient_updated(updated_dict, clinic_id=doc_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "PATIENT_MERGED", "patient", t_id,
        {"mergedSourcePatientId": s_id},
        _client_ip(request),
        doc_clinic,
    )
    return {"status": "success", "targetPatientId": t_id, "mergedSourcePatientId": s_id, "patient": updated_dict}


@router.get("/{patient_id}/history", summary="Fetch full multi-scan longitudinal history for a patient")
async def get_patient_history(
    patient_id: str,
    limit: int = 30,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    if actor.get("actor_role") == "doctor" and actor.get("doctor"):
        pat_obj = await fetch_patient_record(db, patient_id)
        if pat_obj:
            _assert_same_clinic_doctor(pat_obj, actor["doctor"])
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
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    from fastapi.responses import Response
    from app.services.object_storage import object_storage

    if actor.get("actor_role") == "doctor" and actor.get("doctor"):
        pat_obj = await fetch_patient_record(db, patient_id)
        if not pat_obj:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient record not found in your clinic.")
        _assert_same_clinic_doctor(pat_obj, actor["doctor"])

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
        if assessment.patient:
            _assert_same_clinic_doctor(assessment.patient, doc)
        await run_in_threadpool(
            record_audit_event,
            "doctor", doc["email"], doc["name"],
            "PATIENT_CHART_VIEWED", "patient", patient_id, {},
            _client_ip(request),
            str(doc.get("clinic_id") or "default-clinic"),
        )
    return assessment.to_dict()


@router.post("/intake", summary="Add or update a patient in the database triage queue")
async def intake_patient(
    patient_data: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip()[:64] or "default-clinic"
    payload_copy = dict(patient_data or {})
    incoming_id = str(payload_copy.get("id") or "").strip()[:64]
    if incoming_id:
        existing_pat = await fetch_patient_record(db, incoming_id)
        if existing_pat:
            _assert_same_clinic_doctor(existing_pat, doctor)
    payload_copy["clinicId"] = doc_clinic
    updated = await add_or_update_patient_in_db(db, payload_copy)
    await event_bus.broadcast_patient_intake(updated, clinic_id=doc_clinic)
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "DOCTOR_PATIENT_INTAKE", "patient", str(updated.get("id") or ""), {},
        _client_ip(request),
        doc_clinic,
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

    existing_pat = await fetch_patient_record(db, patient_id)
    if not existing_pat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")
    if actor.get("actor_role") == "doctor" and actor.get("doctor"):
        _assert_same_clinic_doctor(existing_pat, actor["doctor"])
    pat_clinic = str(getattr(existing_pat, "clinic_id", None) or "default-clinic").strip() or "default-clinic"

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
                thumb_url = await run_in_threadpool(make_db_thumbnail_data_url, pil_img, 480, 72)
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

    # Target exact assessmentId / reportNumber if specified (validating ownership by patient_id), else latest report
    rep_row = None
    if payload.assessmentId and payload.assessmentId.strip():
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE LOWER(TRIM(assessment_id)) = LOWER(TRIM(?)) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
            (payload.assessmentId.strip(), patient_id)
        )
    if not rep_row and payload.reportNumber:
        rep_row = await run_in_threadpool(
            fetchone,
            "SELECT report_number, image_path, payload_json FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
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
                "UPDATE doctor_reviews SET review_status = 'SUPERSEDED' WHERE UPPER(report_number) = UPPER(?) AND review_status != 'SUPERSEDED'",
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
            logger.warning("Could not rebuild reverify PDF for %s: %s", rep_num, rev_pdf_err)

    latest_assessment = await get_patient_latest_assessment(db, patient_id)
    await event_bus.broadcast(
        "REVERIFY_REQUESTED",
        {
            "patientId": patient_id,
            "patientNotes": payload.patientNotes or "",
            "reverifyPhotos": saved_photo_entries,
            "extraPhotosCount": len(saved_photo_entries),
        },
        clinic_id=pat_clinic,
    )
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
        pat_clinic,
    )
    background_tasks.add_task(
        notify_clinic_critical_alert_sync,
        "Patient Re-Verification Requested",
        f"A patient (Case Ref {mask_patient_ref(patient_id)}) requested manual physician re-verification ({len(saved_photo_entries)} photo(s) attached). Sign in to the Heal6 Doctor Portal to review.",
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
    doctor: Dict[str, Any] = Depends(require_doctor_roles("clinic_admin", "attending")),
):
    from app.db.patient_db import execute, fetchone
    from app.db.patient_db import init_patient_db
    from app.services.report_service import build_pdf
    from pathlib import Path

    existing_pat = await fetch_patient_record(db, patient_id)
    if existing_pat:
        _assert_same_clinic_doctor(existing_pat, doctor)

    await run_in_threadpool(init_patient_db)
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

    effective_score = int(
        assessment.final_verified_score
        if assessment.final_verified_score is not None
        else (assessment.sinbad_score or 0)
    )
    verified_triage_level = assessment.triage_level
    verified_triage_color = assessment.triage_color
    verified_healing_weeks = assessment.healing_estimate_weeks

    # Honor exact assessmentId / reportNumber before falling back to latest mobile report
    # using the SAME AsyncSession connection so SQLite never deadlocks across connections.
    target_asmt_id = payload.assessmentId or assessment.id
    target_rep_hint = assessment.action_plan.get("reportNumber") if isinstance(assessment.action_plan, dict) else None
    rep_row = None
    if target_asmt_id:
        res_rep = await db.execute(
            sa_text("SELECT report_number, image_path, payload_json FROM mobile_reports WHERE LOWER(TRIM(assessment_id)) = LOWER(TRIM(:aid)) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) LIMIT 1"),
            {"aid": str(target_asmt_id), "pid": patient_id},
        )
        rep_row = res_rep.mappings().first()
    if not rep_row and target_rep_hint:
        res_rep = await db.execute(
            sa_text("SELECT report_number, image_path, payload_json FROM mobile_reports WHERE UPPER(report_number) = UPPER(:rep) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) LIMIT 1"),
            {"rep": str(target_rep_hint), "pid": patient_id},
        )
        rep_row = res_rep.mappings().first()
    if not rep_row:
        res_rep = await db.execute(
            sa_text("SELECT report_number, image_path, payload_json FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) ORDER BY id DESC LIMIT 1"),
            {"pid": patient_id},
        )
        rep_row = res_rep.mappings().first()
    linked_report_num = rep_row["report_number"] if rep_row else target_rep_hint

    now_iso = datetime.now(timezone.utc).isoformat()
    rep_payload = None
    try:
        await db.execute(
            sa_text(
                """INSERT INTO doctor_reviews(
                       patient_identifier, report_number, physician_name, doctor_notes,
                       review_status, prescriptions_json, precautions_json,
                       follow_up_date, call_back_days, created_at
                   ) VALUES(
                       :patient_identifier, :report_number, :physician_name, :doctor_notes,
                       :review_status, :prescriptions_json, :precautions_json,
                       :follow_up_date, :call_back_days, :created_at
                   )"""
            ),
            {
                "patient_identifier": str(assessment.patient_id or patient_id),
                "report_number": linked_report_num,
                "physician_name": signing_physician,
                "doctor_notes": payload.doctorNotes or "",
                "review_status": payload.reviewStatus or "Reviewed & Prescribed",
                "prescriptions_json": json.dumps(payload.prescriptions or []),
                "precautions_json": json.dumps(payload.precautions or []),
                "follow_up_date": (payload.followUpDate or "")[:32],
                "call_back_days": payload.callBackDays,
                "created_at": now_iso,
            },
        )

        if rep_row and linked_report_num:
            rep_payload = json.loads(rep_row["payload_json"] or "{}")
            rep_payload["patientIdentifier"] = str(assessment.patient_id or patient_id)
            rep_payload["verifiedByDoctor"] = True
            rep_payload["reverificationRequested"] = False
            rep_payload["riskLevel"] = verified_triage_level
            rep_payload["severityTier"] = verified_triage_level
            is_high_verified = (
                verified_triage_level in ("CRITICAL SURGICAL EMERGENCY", "URGENT SURGICAL TRIAGE")
                or effective_score >= 4
            )
            is_mod_verified = (not is_high_verified) and (
                verified_triage_level == "MODERATE RISK" or effective_score >= 2
            )
            verified_triage_cat = (
                "URGENT_ATTENTION" if is_high_verified else ("ATTENTION_RECOMMENDED" if is_mod_verified else "LOW_CONCERN")
            )
            rep_payload["triageCategory"] = verified_triage_cat
            rep_payload["triageColor"] = verified_triage_color
            rep_payload["healingEstimateWeeks"] = verified_healing_weeks
            rep_payload["requiresSpecialistEscalation"] = is_high_verified
            if isinstance(rep_payload.get("sinbadBreakdown"), dict):
                rep_payload["sinbadBreakdown"]["totalScore"] = effective_score
                rep_payload["sinbadBreakdown"]["siteScore"] = int(assessment.site_score or 0)
                rep_payload["sinbadBreakdown"]["ischemiaScore"] = int(assessment.ischemia_score or 0)
                rep_payload["sinbadBreakdown"]["neuropathyScore"] = int(assessment.neuropathy_score or 0)
                rep_payload["sinbadBreakdown"]["infectionScore"] = int(assessment.bacterial_score or 0)
                rep_payload["sinbadBreakdown"]["areaScore"] = int(assessment.area_score or 0)
                rep_payload["sinbadBreakdown"]["depthScore"] = int(assessment.depth_score or 0)

            ai_diag = rep_payload.get("aiDiagnostics")
            if isinstance(ai_diag, dict):
                orig_cls = str(ai_diag.get("task1Classification") or "")
                orig_wound = bool(ai_diag.get("woundDetected", False))
                doctor_confirmed_ulcer = bool(
                    int(assessment.site_score or 0) == 1
                    or int(assessment.bacterial_score or 0) == 1
                    or int(assessment.area_score or 0) == 1
                    or int(assessment.depth_score or 0) == 1
                )
                doctor_cleared_ulcer = bool(
                    orig_wound
                    and effective_score == 0
                    and not doctor_confirmed_ulcer
                )
                ai_diag["doctorVerified"] = True
                ai_diag["originalAiClassification"] = ai_diag.get("originalAiClassification") or orig_cls
                ai_diag["originalAiSinbad"] = ai_diag.get("originalAiSinbad") if ai_diag.get("originalAiSinbad") is not None else int(assessment.sinbad_score or 0)
                if doctor_cleared_ulcer:
                    ai_diag["doctorClearedUlcer"] = True
                    ai_diag["doctorConfirmedUlcerOverride"] = False
                    ai_diag["doctorOverrideSummary"] = (
                        f"Clinician Overrode AI Screening to LOW RISK (SINBAD 0/6) — active ulcer ruled out by {signing_physician}."
                    )
                    ai_diag["woundDetected"] = False
                    ai_diag["calculatedAreaCm2"] = 0.0
                    ai_diag["woundAreaCm2"] = 0.0
                    ai_diag["maskImageBase64"] = ""
                    ai_diag["croppedImageBase64"] = ""
                    ai_diag["croppedMaskBase64"] = ""
                    ai_diag["tissueBreakdown"] = {"granulation": 0.0, "slough": 0.0, "necrotic": 0.0}
                    ai_diag["task1Classification"] = "Clinician Cleared — No Active Ulcer"
                    rep_payload["woundAreaCm2"] = 0.0
                elif not orig_wound and doctor_confirmed_ulcer:
                    ai_diag["doctorClearedUlcer"] = False
                    ai_diag["doctorConfirmedUlcerOverride"] = True
                    ai_diag["woundDetected"] = True
                    ai_diag["doctorOverrideSummary"] = (
                        f"Clinician Overrode AI Screening to SINBAD {effective_score}/6 ({verified_triage_level}) — active clinical involvement confirmed by {signing_physician}."
                    )
                    ai_diag["task1Classification"] = f"Clinician Confirmed Ulcer (AI Baseline: {orig_cls or 'Normal'})"
                elif int(assessment.sinbad_score or 0) != effective_score:
                    ai_diag["doctorOverrideSummary"] = (
                        f"Clinician adjusted SINBAD from {int(assessment.sinbad_score or 0)}/6 to {effective_score}/6 ({verified_triage_level})."
                    )

            existing_findings = [
                f for f in (rep_payload.get("findings") or [])
                if not str(f).startswith(("SINBAD Score:", "Physician Verified", "No active ulcerative skin breach", "Normal (Healthy skin)"))
            ]
            rep_payload["findings"] = [
                f"Physician Verified Summary: SINBAD {effective_score}/6 ({verified_triage_level}) — Reviewed by {signing_physician}",
                *existing_findings,
            ]
            verified_rec = (
                "Urgent physician-verified diabetic foot escalation. Arrange immediate specialist / vascular evaluation per clinical directives."
                if is_high_verified
                else (
                    "Physician-verified moderate foot risk. Follow prescribed dressings, pressure offloading, and scheduled podiatry review."
                    if is_mod_verified
                    else "Physician-verified low current foot risk. Continue preventive foot hygiene and routine surveillance."
                )
            )
            verified_deadline = (
                f"Scheduled follow-up: {payload.followUpDate}"
                if payload.followUpDate
                else ("Within 24-48 hours" if is_high_verified else ("Within 7 days" if is_mod_verified else "Routine 30-day review"))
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
            await db.execute(
                sa_text("UPDATE mobile_reports SET payload_json = :payload WHERE UPPER(report_number) = UPPER(:rep)"),
                {"payload": json.dumps(rep_payload), "rep": linked_report_num},
            )

        # Single atomic commit across SQLAlchemy ORM + doctor_reviews + mobile_reports
        await db.commit()
    except Exception:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to persist physician verification atomically."
        )

    # Rebuild verified PDF after commit so DB lock is released and build_pdf sees the committed review row
    if rep_row and linked_report_num and rep_payload is not None:
        await _rebuild_report_pdf_async(linked_report_num, rep_payload, rep_row["image_path"])

    payload_dict = payload.model_dump()
    payload_dict["assessmentId"] = assessment.id
    payload_dict["finalScore"] = effective_score
    payload_dict["triageLevel"] = verified_triage_level
    payload_dict["triageColor"] = verified_triage_color
    payload_dict["healingEstimateWeeks"] = verified_healing_weeks
    payload_dict["verifiedAt"] = now_iso
    payload_dict["verifiedSite"] = bool(assessment.site_score == 1)
    payload_dict["verifiedIschemia"] = bool(assessment.ischemia_score == 1)
    payload_dict["verifiedNeuropathy"] = bool(assessment.neuropathy_score == 1)
    payload_dict["verifiedBacterial"] = bool(assessment.bacterial_score == 1)
    payload_dict["verifiedArea"] = bool(assessment.area_score == 1)
    payload_dict["verifiedDepth"] = bool(assessment.depth_score == 1)
    payload_dict["physicianName"] = signing_physician
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    await event_bus.broadcast_patient_verified(patient_id, payload_dict, clinic_id=doc_clinic)
    background_tasks.add_task(
        notify_patient_clinical_update_sync,
        patient_id,
        "Clinical Review Ready",
        "Your care team has completed reviewing your recent Heal6 foot screening. Open the Heal6 app to securely view your care notes and instructions.",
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
        doc_clinic,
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

    if actor.get("actor_role") == "doctor" and actor.get("doctor"):
        doc = actor["doctor"]
        doc_clinic = str(doc.get("clinic_id") or "default-clinic").strip() or "default-clinic"
        pat_obj = await fetch_patient_record(db, patient_id)
        if pat_obj:
            _assert_same_clinic_doctor(pat_obj, doc)
        else:
            if report_number:
                rep_scope = await run_in_threadpool(
                    fetchone,
                    "SELECT clinic_id FROM mobile_reports WHERE UPPER(report_number) = UPPER(?) AND LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) LIMIT 1",
                    (report_number.strip(), patient_id),
                )
            else:
                rep_scope = await run_in_threadpool(
                    fetchone,
                    "SELECT clinic_id FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) ORDER BY id DESC LIMIT 1",
                    (patient_id,),
                )
            if not rep_scope:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient record not found in your clinic.")
            rep_clinic = str(rep_scope["clinic_id"] or "default-clinic").strip() or "default-clinic"
            if rep_clinic != doc_clinic:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient record not found in your clinic.")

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
            ai_diag = rep_payload.get("aiDiagnostics") or {}
            return {
                "patientId": patient_id,
                "reportNumber": rep_num,
                "hasReview": True,
                "verifiedByDoctor": True,
                "finalScore": doc_rev.get("finalScore", sinbad_bd.get("totalScore")),
                "triageCategory": rep_payload.get("triageCategory"),
                "triageLevel": rep_payload.get("riskLevel") or rep_payload.get("severityTier"),
                "triageColor": rep_payload.get("triageColor"),
                "healingEstimateWeeks": rep_payload.get("healingEstimateWeeks"),
                "doctorClearedUlcer": bool(ai_diag.get("doctorClearedUlcer", False)),
                "doctorConfirmedUlcerOverride": bool(ai_diag.get("doctorConfirmedUlcerOverride", False)),
                "doctorOverrideSummary": ai_diag.get("doctorOverrideSummary") or "",
                "woundDetected": ai_diag.get("woundDetected"),
                "woundAreaCm2": rep_payload.get("woundAreaCm2", ai_diag.get("calculatedAreaCm2")),
                "task1Classification": ai_diag.get("task1Classification"),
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
            plan = assessment.action_plan if isinstance(assessment.action_plan, dict) else {}
            tl_upper = str(assessment.triage_level or "").upper()
            is_high_orm = (
                effective_score >= 4
                or "CRITICAL" in tl_upper
                or "URGENT" in tl_upper
                or "HIGH" in tl_upper
            )
            is_mod_orm = (not is_high_orm) and (effective_score >= 2 or "MODERATE" in tl_upper)
            orm_triage_cat = "URGENT_ATTENTION" if is_high_orm else ("ATTENTION_RECOMMENDED" if is_mod_orm else "LOW_CONCERN")
            orm_cleared = bool(plan.get("doctorClearedUlcer", False))
            orm_confirmed = bool(plan.get("doctorConfirmedUlcerOverride", False))
            return {
                "patientId": patient_id,
                "hasReview": True,
                "verifiedByDoctor": True,
                "finalScore": effective_score,
                "triageCategory": orm_triage_cat,
                "triageLevel": assessment.triage_level,
                "triageColor": assessment.triage_color,
                "healingEstimateWeeks": assessment.healing_estimate_weeks,
                "doctorClearedUlcer": orm_cleared,
                "doctorConfirmedUlcerOverride": orm_confirmed,
                "doctorOverrideSummary": plan.get("doctorOverrideSummary") or "",
                "woundDetected": False if orm_cleared else (float(assessment.wound_area_cm2 or 0.0) > 0.0 or orm_confirmed),
                "woundAreaCm2": float(assessment.wound_area_cm2 or 0.0),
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
            referral_code, patient_id, patient_name, clinic_id, department, department_label,
            priority, clinical_notes, physician_name, sinbad_score, wound_area_cm2,
            infection_risk_percent, location_label, status, fhir_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            record["referralCode"],
            record["patientId"],
            record["patientName"],
            record.get("clinicId") or "default-clinic",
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


def _list_referrals_sync(patient_id: str, clinic_id: Optional[str] = None) -> list:
    from app.db.patient_db import fetchall
    _ensure_referrals_table()
    if clinic_id:
        safe_clinic = str(clinic_id).strip() or "default-clinic"
        rows = fetchall(
            """
            SELECT * FROM vascular_referrals
            WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?))
              AND COALESCE(clinic_id, 'default-clinic') = ?
            ORDER BY id DESC
            LIMIT 25
            """,
            (patient_id, safe_clinic),
        )
    else:
        rows = fetchall(
            """
            SELECT * FROM vascular_referrals
            WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?))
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
    db: AsyncSession = Depends(get_db),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    clean_priority = (payload.priority or "").strip().lower()
    if clean_priority not in ("stat", "expedited", "routine"):
        raise HTTPException(
            status_code=400,
            detail="Invalid referral priority. Must be 'stat', 'expedited', or 'routine'.",
        )

    from app.db.patient_db import fetchone as patient_db_fetchone
    doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
    patient_row = await fetch_patient_record(db, patient_id)
    if patient_row is None:
        rep_exists = await run_in_threadpool(
            patient_db_fetchone,
            "SELECT 1 FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND COALESCE(clinic_id, 'default-clinic') = ? LIMIT 1",
            (patient_id, doc_clinic),
        )
        if not rep_exists:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Patient '{patient_id}' not found in your clinic.",
            )
    else:
        _assert_same_clinic_doctor(patient_row, doctor)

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
        "stat" if clean_priority == "stat" else "asap" if clean_priority == "expedited" else "routine"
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
        "priority": clean_priority,
        "clinicalNotes": payload.clinicalNotes,
        "physicianName": signing_physician,
        "sinbadScore": int(payload.sinbadScore or 0),
        "woundAreaCm2": float(payload.woundAreaCm2 or 0.0),
        "infectionRiskPercent": float(payload.infectionRiskPercent or 0.0),
        "locationLabel": payload.locationLabel or "Plantar Foot",
        "clinicId": str(doctor.get("clinic_id") or "default-clinic"),
        "status": "DISPATCHED",
        "fhirServiceRequest": fhir_service_request,
        "createdAt": now_iso,
    }

    saved = await run_in_threadpool(_insert_referral_sync, record)
    # Rebuild latest clinical PDF so ordered specialist referrals appear immediately on download
    try:
        latest_rep = (await db.execute(
            sa_text(
                "SELECT report_number, image_path, payload_json FROM mobile_reports "
                "WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(:pid)) ORDER BY id DESC LIMIT 1"
            ),
            {"pid": patient_id},
        )).mappings().first()
        if latest_rep and latest_rep["report_number"]:
            rep_pj = json.loads(latest_rep["payload_json"] or "{}")
            await _rebuild_report_pdf_async(
                str(latest_rep["report_number"]),
                rep_pj,
                latest_rep["image_path"],
            )
    except Exception as pdf_err:
        logger.warning("Could not rebuild PDF after referral dispatch for %s: %s", patient_id, pdf_err)
    await event_bus.broadcast(
        "VASCULAR_REFERRAL_DISPATCHED",
        {
            "referralCode": saved["referralCode"],
            "patientId": patient_id,
            "patientName": saved["patientName"],
            "departmentLabel": dept_label,
            "priority": clean_priority,
            "createdAt": now_iso,
        },
        clinic_id=doc_clinic,
    )
    background_tasks.add_task(
        notify_patient_clinical_update_sync,
        patient_id,
        "Urgent Care Team Update" if clean_priority == "stat" else "Care Team Update",
        "Your care team issued a specialist follow-up update in Heal6. Open the app promptly to view details.",
        {"type": "vascular_referral", "patientId": patient_id, "referralCode": saved["referralCode"], "priority": clean_priority},
    )
    if clean_priority == "stat":
        background_tasks.add_task(
            notify_clinic_critical_alert_sync,
            f"STAT Specialist Referral Dispatched ({saved['referralCode']})",
            f"A STAT specialist referral ({saved['referralCode']}) was dispatched for Case Ref {mask_patient_ref(patient_id)}. Sign in to the Heal6 Doctor Portal to review the handover.",
            "VASCULAR_REFERRAL_DISPATCHED",
            patient_id,
        )
    await run_in_threadpool(
        record_audit_event,
        "doctor", doctor["email"], doctor["name"],
        "VASCULAR_REFERRAL_DISPATCHED", "referral", saved["referralCode"],
        {"patientId": patient_id, "department": payload.department, "priority": clean_priority},
        _client_ip(request),
        doc_clinic,
    )

    return {
        "success": True,
        "referral": saved,
        "fhir_service_request": fhir_service_request,
    }


@router.get("/{patient_id}/referrals", summary="Fetch Persisted Specialist Referrals for Patient")
async def get_patient_referrals(
    patient_id: str,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    doctor_clinic_filter: Optional[str] = None
    if actor.get("actor_role") == "doctor" and actor.get("doctor"):
        doctor_clinic_filter = str(actor["doctor"].get("clinic_id") or "default-clinic").strip() or "default-clinic"
        pat_obj = await fetch_patient_record(db, patient_id)
        if pat_obj:
            _assert_same_clinic_doctor(pat_obj, actor["doctor"])
    referrals = await run_in_threadpool(_list_referrals_sync, patient_id, doctor_clinic_filter)
    return {
        "success": True,
        "patientId": patient_id,
        "referrals": referrals,
    }
