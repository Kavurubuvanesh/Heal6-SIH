import logging
from typing import Optional, Dict, Any
from datetime import datetime, timezone
from pydantic import BaseModel
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from app.db.patient_db import (
    execute,
    fetchall,
    fetchone,
    profile_dict,
    record_audit_event,
    resolve_mobile_user_id,
    get_owned_patient_identifiers,
)
from app.services.notification_service import (
    mask_patient_ref,
    notify_clinic_critical_alert_sync,
    notify_patient_clinical_update_sync,
)
from app.core.patient_auth import get_optional_patient_id, get_optional_web_patient_scope
from app.core.rate_limit import _client_ip
from app.core.security import (
    assert_patient_identifier_claimable_sync,
    get_current_doctor,
    get_optional_doctor,
)
from app.core.event_bus import event_bus

logger = logging.getLogger("heal6.appointments")
router = APIRouter()


class AppointmentRequest(BaseModel):
    reason: str
    preferred_date: str
    preferred_time: str = ''
    notes: str = ''
    patient_identifier: Optional[str] = ''
    patient_name: Optional[str] = ''
    referral_code: Optional[str] = None


class AppointmentUpdateRequest(BaseModel):
    preferred_date: Optional[str] = None
    preferred_time: Optional[str] = None
    notes: Optional[str] = None
    status: Optional[str] = None


def _resolve_patient_clinic_sync(patient_identifier: str, user_id: Optional[int]) -> str:
    clean_pid = str(patient_identifier or "").strip()
    if clean_pid:
        try:
            pat_row = fetchone(
                "SELECT clinic_id FROM patients WHERE LOWER(TRIM(id)) = LOWER(TRIM(?)) LIMIT 1",
                (clean_pid,),
            )
            if pat_row and pat_row["clinic_id"]:
                return str(pat_row["clinic_id"]).strip()[:64] or "default-clinic"
        except Exception:
            pass
        try:
            rep_row = fetchone(
                "SELECT clinic_id FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND clinic_id IS NOT NULL AND clinic_id != '' ORDER BY id DESC LIMIT 1",
                (clean_pid,),
            )
            if rep_row and rep_row["clinic_id"]:
                return str(rep_row["clinic_id"]).strip()[:64] or "default-clinic"
        except Exception:
            pass
    if user_id is not None:
        try:
            rep_u = fetchone(
                "SELECT clinic_id FROM mobile_reports WHERE user_id = ? AND clinic_id IS NOT NULL AND clinic_id != '' ORDER BY id DESC LIMIT 1",
                (user_id,),
            )
            if rep_u and rep_u["clinic_id"]:
                return str(rep_u["clinic_id"]).strip()[:64] or "default-clinic"
        except Exception:
            pass
    return "default-clinic"


def _resolve_referrals_for_patient_sync(
    user_id: Optional[int],
    resolved_pid: str,
    new_status: str,
    referral_code: Optional[str] = None,
) -> None:
    """Marks matching vascular referrals as SCHEDULED or COMPLETED once addressed."""
    pids = set()
    if resolved_pid and resolved_pid.strip():
        pids.add(resolved_pid.strip().lower())
    if user_id is not None:
        for p in get_owned_patient_identifiers(user_id):
            if p and p.strip():
                pids.add(p.strip().lower())
    if not pids:
        return
    lower_pids = sorted(pids)
    placeholders = ",".join("?" for _ in lower_pids)
    code = (referral_code or "").strip().upper()
    if code:
        execute(
            f"""
            UPDATE vascular_referrals
            SET status = ?
            WHERE UPPER(TRIM(referral_code)) = ?
              AND LOWER(TRIM(patient_id)) IN ({placeholders})
              AND UPPER(COALESCE(status, 'DISPATCHED')) IN ('DISPATCHED', 'SCHEDULED')
            """,
            (new_status, code, *lower_pids),
        )
        return
    if new_status == "COMPLETED":
        execute(
            f"""
            UPDATE vascular_referrals
            SET status = 'COMPLETED'
            WHERE LOWER(TRIM(patient_id)) IN ({placeholders})
              AND UPPER(COALESCE(status, 'DISPATCHED')) IN ('DISPATCHED', 'SCHEDULED')
            """,
            tuple(lower_pids),
        )
    else:
        execute(
            f"""
            UPDATE vascular_referrals
            SET status = ?
            WHERE LOWER(TRIM(patient_id)) IN ({placeholders})
              AND UPPER(COALESCE(status, 'DISPATCHED')) = 'DISPATCHED'
            """,
            (new_status, *lower_pids),
        )


@router.post('', summary="Book Clinical Appointment Request")
async def create_appointment(
    body: AppointmentRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    user_id: Optional[int] = Depends(get_optional_patient_id),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
    doctor: Optional[Dict[str, Any]] = Depends(get_optional_doctor),
):
    if user_id is None and web_scope is None and doctor is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to submit a clinic appointment request.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    clean_reason = (body.reason or '').strip()[:200]
    clean_date = (body.preferred_date or '').strip()[:32]
    clean_time = (body.preferred_time or '').strip()[:32]
    clean_notes = (body.notes or '').strip()[:1000]
    if not clean_reason:
        raise HTTPException(status_code=400, detail="Please enter a clinical reason for the appointment.")
    if not clean_date:
        raise HTTPException(status_code=400, detail="Please select a preferred appointment date.")

    now = datetime.now(timezone.utc).isoformat()
    resolved_pid = (body.patient_identifier or '').strip()
    resolved_name = (body.patient_name or '').strip()
    prof = {}

    if web_scope is not None:
        resolved_pid = web_scope["patient_id"]

    # When a clinician books a follow-up for a patient MRN, link to their mobile user account
    # so the confirmed appointment appears immediately inside the patient's mobile app.
    if doctor is not None and user_id is None and resolved_pid:
        user_id = await run_in_threadpool(resolve_mobile_user_id, resolved_pid, resolved_name)

    if user_id is not None:
        if resolved_pid and doctor is None:
            await run_in_threadpool(assert_patient_identifier_claimable_sync, user_id, resolved_pid)
        prof = (await run_in_threadpool(profile_dict, user_id)) or {}
        if not resolved_name:
            resolved_name = (prof.get('name') or '').strip()
        if not resolved_pid:
            rep = await run_in_threadpool(
                fetchone,
                "SELECT patient_identifier FROM mobile_reports WHERE user_id = ? AND patient_identifier != '' ORDER BY id DESC LIMIT 1",
                (user_id,)
            )
            if rep and rep['patient_identifier']:
                resolved_pid = str(rep['patient_identifier']).strip()
            else:
                resolved_pid = f"PT-{user_id}"

    initial_status = 'CONFIRMED' if doctor is not None else 'REQUESTED'
    if doctor is not None:
        clinic_id = str(doctor.get("clinic_id") or "default-clinic").strip()[:64] or "default-clinic"
        if resolved_pid:
            existing_pat_clinic = await run_in_threadpool(
                fetchone,
                "SELECT clinic_id FROM patients WHERE LOWER(TRIM(id)) = LOWER(TRIM(?)) LIMIT 1",
                (resolved_pid,),
            )
            if existing_pat_clinic:
                pat_c = str(existing_pat_clinic["clinic_id"] or "default-clinic").strip() or "default-clinic"
                if pat_c != clinic_id:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Patient record not found in your clinic.",
                    )
            else:
                existing_rep_clinic = await run_in_threadpool(
                    fetchone,
                    "SELECT clinic_id FROM mobile_reports WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) ORDER BY id DESC LIMIT 1",
                    (resolved_pid,),
                )
                if existing_rep_clinic:
                    rep_c = str(existing_rep_clinic["clinic_id"] or "default-clinic").strip() or "default-clinic"
                    if rep_c != clinic_id:
                        raise HTTPException(
                            status_code=status.HTTP_404_NOT_FOUND,
                            detail="Patient record not found in your clinic.",
                        )
    else:
        clinic_id = await run_in_threadpool(_resolve_patient_clinic_sync, resolved_pid, user_id)
    apt_id = await run_in_threadpool(
        execute,
        '''INSERT INTO appointments(user_id, patient_identifier, patient_name, clinic_id, reason, preferred_date, preferred_time, notes, status, created_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
        (
            user_id,
            resolved_pid,
            resolved_name,
            clinic_id,
            clean_reason,
            clean_date,
            clean_time,
            clean_notes,
            initial_status,
            now
        )
    )
    try:
        await run_in_threadpool(
            _resolve_referrals_for_patient_sync,
            user_id,
            resolved_pid,
            "SCHEDULED",
            body.referral_code,
        )
    except Exception as ref_err:
        logger.warning("Referral status update on appointment create failed: %s", ref_err)

    combined_text = f"{clean_reason} {clean_notes}".lower()
    is_priority = any(k in combined_text for k in ('priority', 'urgent', 'emergency', 'stat', 'ulcer', 'pain', 'infection'))

    appointment_event = {
        'id': apt_id,
        'clinicId': clinic_id,
        'userId': user_id,
        'patientId': resolved_pid or (f"PT-{user_id}" if user_id else ''),
        'name': resolved_name or (f"Patient #{user_id}" if user_id else 'Walk-In Patient'),
        'age': prof.get('age') or '',
        'gender': prof.get('gender') or 'Unknown',
        'diabetesType': prof.get('diabetesType') or 'Type 2',
        'phone': prof.get('phone') or '',
        'reason': clean_reason,
        'preferredDate': clean_date,
        'preferredTime': clean_time,
        'status': initial_status,
        'notes': clean_notes,
        'isPriority': is_priority,
        'createdAt': now
    }

    try:
        await event_bus.broadcast_appointment_requested(appointment_event, clinic_id=clinic_id)
        logger.info("Broadcasted APPOINTMENT_REQUESTED id=%s clinic=%s patient=%s priority=%s", apt_id, clinic_id, appointment_event['patientId'], is_priority)
    except Exception as bus_err:
        logger.warning("Appointment live push failed: %s", bus_err)

    if doctor is not None and (user_id is not None or resolved_pid):
        slot_txt = f"{clean_date} {clean_time}".strip()
        background_tasks.add_task(
            notify_patient_clinical_update_sync,
            resolved_pid or f"PT-{user_id}",
            "Clinic Visit Scheduled",
            f"A clinic visit has been scheduled for {slot_txt}. Open Heal6 to view visit details.",
            {"type": "appointment", "appointmentId": apt_id, "status": initial_status},
            user_id,
        )
    elif doctor is None:
        slot_txt = f"{clean_date} {clean_time}".strip()
        subj_prefix = "Priority Appointment Request" if is_priority else "New Appointment Request"
        background_tasks.add_task(
            notify_clinic_critical_alert_sync,
            subj_prefix,
            f"A patient (Case Ref {mask_patient_ref(appointment_event['patientId'])}) requested a clinic visit for {slot_txt}. Sign in to the Heal6 Doctor Portal to review.",
            "APPOINTMENT_REQUESTED",
            appointment_event["patientId"],
        )

    actor_role = "doctor" if doctor else ("patient" if user_id is not None else "web_patient")
    actor_id = doctor["email"] if doctor else (str(user_id) if user_id is not None else resolved_pid)
    actor_name = (doctor.get("name") or doctor.get("email") or "Clinician") if doctor else appointment_event["name"]
    await run_in_threadpool(
        record_audit_event,
        actor_role, actor_id, actor_name,
        "APPOINTMENT_REQUESTED", "appointment", str(apt_id),
        {"patientId": appointment_event["patientId"], "isPriority": is_priority},
        _client_ip(request),
        clinic_id,
    )

    msg = (
        f"Confirmed clinic visit scheduled for {clean_date}{(' at ' + clean_time) if clean_time else ''}."
        if doctor is not None
        else "Your appointment request has been registered and sent live to the clinic for physician confirmation."
    )
    return {
        'status': initial_status,
        'appointmentId': apt_id,
        'id': apt_id,
        'patientIdentifier': appointment_event['patientId'],
        'preferredDate': clean_date,
        'preferredTime': clean_time,
        'isPriority': is_priority,
        'appointment': appointment_event,
        'message': msg
    }


def _list_mobile_user_appointments_sync(user_id: int):
    owned_ids = [pid.lower() for pid in get_owned_patient_identifiers(user_id) if pid]
    if owned_ids:
        placeholders = ",".join(["?"] * len(owned_ids))
        return fetchall(
            f"SELECT * FROM appointments WHERE user_id = ? OR LOWER(TRIM(patient_identifier)) IN ({placeholders}) ORDER BY id DESC",
            (user_id, *owned_ids),
        )
    return fetchall("SELECT * FROM appointments WHERE user_id = ? ORDER BY id DESC", (user_id,))


@router.get('', summary="List Patient Appointments")
async def list_appointments(
    patient_identifier: Optional[str] = None,
    user_id: Optional[int] = Depends(get_optional_patient_id),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
    doctor: Optional[Dict[str, Any]] = Depends(get_optional_doctor),
):
    if user_id is not None:
        rows = await run_in_threadpool(_list_mobile_user_appointments_sync, user_id)
    elif web_scope is not None:
        rows = await run_in_threadpool(
            fetchall,
            'SELECT * FROM appointments WHERE LOWER(patient_identifier) = LOWER(?) ORDER BY id DESC',
            (web_scope["patient_id"],)
        )
    elif doctor is not None and patient_identifier:
        doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
        rows = await run_in_threadpool(
            fetchall,
            "SELECT * FROM appointments WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND COALESCE(clinic_id, 'default-clinic') = ? ORDER BY id DESC",
            (patient_identifier.strip(), doc_clinic)
        )
    elif doctor is not None:
        doc_clinic = str(doctor.get("clinic_id") or "default-clinic").strip() or "default-clinic"
        rows = await run_in_threadpool(
            fetchall,
            "SELECT * FROM appointments WHERE COALESCE(clinic_id, 'default-clinic') = ? ORDER BY id DESC LIMIT 100",
            (doc_clinic,)
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to view appointments.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return [
        {
            'id': r['id'],
            'patientIdentifier': r['patient_identifier'] if 'patient_identifier' in r.keys() else '',
            'patientName': r['patient_name'] if 'patient_name' in r.keys() else '',
            'reason': r['reason'],
            'preferredDate': r['preferred_date'],
            'preferredTime': r['preferred_time'] if 'preferred_time' in r.keys() else '',
            'notes': r['notes'],
            'status': r['status'] if 'status' in r.keys() else 'REQUESTED',
            'createdAt': r['created_at']
        }
        for r in rows
    ]


_ALLOWED_APPOINTMENT_STATUSES = {'REQUESTED', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED'}


def _owns_appointment_sync(existing: Any, user_id: Optional[int], web_scope: Optional[Dict[str, Any]]) -> bool:
    row = dict(existing) if existing is not None else {}
    if user_id is not None:
        if row.get('user_id') is not None and int(row['user_id']) == int(user_id):
            return True
        row_pid = str(row.get('patient_identifier') or '').strip().lower()
        if row_pid:
            owned_lower = {pid.lower() for pid in get_owned_patient_identifiers(user_id)}
            if row_pid in owned_lower:
                return True
    if web_scope is not None:
        scoped_pid = str(web_scope.get('patient_id') or '').strip().lower()
        row_pid = str(row.get('patient_identifier') or '').strip().lower()
        if scoped_pid and scoped_pid == row_pid:
            return True
    return False


@router.patch('/{appointment_id}', summary="Reschedule or Update Clinical Appointment")
async def update_appointment(
    appointment_id: int,
    body: AppointmentUpdateRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    user_id: Optional[int] = Depends(get_optional_patient_id),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
    doctor: Optional[Dict[str, Any]] = Depends(get_optional_doctor),
):
    if doctor is None and user_id is None and web_scope is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    existing = await run_in_threadpool(fetchone, 'SELECT * FROM appointments WHERE id = ?', (appointment_id,))
    if not existing:
        raise HTTPException(status_code=404, detail='Appointment not found.')
    if doctor is not None:
        doc_c = str(doctor.get("clinic_id") or "default-clinic").strip()
        row_c = str(existing["clinic_id"] if "clinic_id" in existing.keys() else "default-clinic").strip() or "default-clinic"
        if doc_c != row_c:
            raise HTTPException(status_code=404, detail='Appointment not found.')
    elif not (await run_in_threadpool(_owns_appointment_sync, existing, user_id, web_scope)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='You do not have permission to modify this appointment.')

    current_status = (existing['status'] if 'status' in existing.keys() else 'REQUESTED') or 'REQUESTED'
    if current_status.upper() in ('CANCELLED', 'COMPLETED') and doctor is None:
        raise HTTPException(status_code=400, detail=f"Cannot modify an appointment that is already {current_status}.")

    new_date = body.preferred_date.strip()[:32] if body.preferred_date is not None else existing['preferred_date']
    new_time = body.preferred_time.strip()[:32] if body.preferred_time is not None else (existing['preferred_time'] if 'preferred_time' in existing.keys() else '')
    new_notes = body.notes.strip()[:1000] if body.notes is not None else existing['notes']
    if not str(new_date or '').strip():
        raise HTTPException(status_code=400, detail="Preferred date cannot be empty.")

    if body.status is not None:
        candidate = body.status.strip().upper()
        if candidate not in _ALLOWED_APPOINTMENT_STATUSES:
            raise HTTPException(status_code=400, detail=f"Invalid appointment status '{body.status}'.")
        if doctor is None and candidate not in ('CANCELLED', 'RESCHEDULED', 'REQUESTED'):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only clinicians may confirm or complete clinic appointments.")
        new_status = candidate
    else:
        new_status = 'RESCHEDULED' if (body.preferred_date is not None or body.preferred_time is not None) else current_status

    await run_in_threadpool(
        execute,
        'UPDATE appointments SET preferred_date = ?, preferred_time = ?, notes = ?, status = ? WHERE id = ?',
        (new_date, new_time, new_notes, new_status, appointment_id)
    )
    target_uid = existing['user_id'] if 'user_id' in existing.keys() else None
    target_pid = (existing['patient_identifier'] if 'patient_identifier' in existing.keys() else '') or (f"PT-{target_uid}" if target_uid else '')
    if new_status == 'COMPLETED':
        try:
            await run_in_threadpool(_resolve_referrals_for_patient_sync, target_uid, target_pid, "COMPLETED", None)
        except Exception as ref_err:
            logger.warning("Referral completion sync failed: %s", ref_err)
    target_name = existing['patient_name'] if 'patient_name' in existing.keys() else ''
    row_clinic = str(existing["clinic_id"] if "clinic_id" in existing.keys() else "default-clinic").strip() or "default-clinic"
    try:
        await event_bus.broadcast(
            'APPOINTMENT_UPDATED',
            {
                'id': appointment_id,
                'patientId': target_pid,
                'patientName': target_name,
                'status': new_status,
                'preferredDate': new_date,
                'preferredTime': new_time,
                'notes': new_notes,
            },
            clinic_id=row_clinic,
        )
    except Exception:
        pass
    if doctor is not None:
        slot_txt = f"{new_date} {new_time}".strip()
        background_tasks.add_task(
            notify_patient_clinical_update_sync,
            str(target_pid or ''),
            f"Appointment {new_status.title()}",
            f"Your clinic visit on {slot_txt} is now {new_status}.",
            {"type": "appointment", "appointmentId": appointment_id, "status": new_status},
            int(target_uid) if target_uid is not None else None,
        )
    actor_role = "doctor" if doctor else ("patient" if user_id is not None else "web_patient")
    actor_id = doctor["email"] if doctor else (str(user_id) if user_id is not None else (web_scope.get("patient_id") if web_scope else ""))
    await run_in_threadpool(
        record_audit_event,
        actor_role, str(actor_id or ""), str(doctor["name"] if doctor else target_name),
        "APPOINTMENT_UPDATED", "appointment", str(appointment_id),
        {"status": new_status, "preferredDate": new_date, "preferredTime": new_time},
        _client_ip(request),
        row_clinic,
    )
    return {'status': new_status, 'appointmentId': appointment_id, 'preferredDate': new_date, 'preferredTime': new_time}


@router.delete('/{appointment_id}', summary="Cancel Clinical Appointment")
async def cancel_appointment(
    appointment_id: int,
    request: Request,
    background_tasks: BackgroundTasks,
    user_id: Optional[int] = Depends(get_optional_patient_id),
    web_scope: Optional[Dict[str, Any]] = Depends(get_optional_web_patient_scope),
    doctor: Optional[Dict[str, Any]] = Depends(get_optional_doctor),
):
    if doctor is None and user_id is None and web_scope is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    existing = await run_in_threadpool(fetchone, 'SELECT id, user_id, patient_identifier, patient_name, clinic_id, preferred_date, preferred_time, status FROM appointments WHERE id = ?', (appointment_id,))
    if not existing:
        raise HTTPException(status_code=404, detail='Appointment not found.')
    if doctor is not None:
        doc_c = str(doctor.get("clinic_id") or "default-clinic").strip()
        row_c = str(existing["clinic_id"] if "clinic_id" in existing.keys() else "default-clinic").strip() or "default-clinic"
        if doc_c != row_c:
            raise HTTPException(status_code=404, detail='Appointment not found.')
    elif not (await run_in_threadpool(_owns_appointment_sync, existing, user_id, web_scope)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='You do not have permission to cancel this appointment.')
    current_status = (existing['status'] if 'status' in existing.keys() else 'REQUESTED') or 'REQUESTED'
    if doctor is None and current_status.upper() in ('COMPLETED', 'CANCELLED'):
        raise HTTPException(status_code=400, detail=f"Cannot cancel an appointment that is already {current_status}.")
    await run_in_threadpool(execute, "UPDATE appointments SET status = 'CANCELLED' WHERE id = ?", (appointment_id,))
    target_uid = existing['user_id'] if 'user_id' in existing.keys() else None
    target_pid = (existing['patient_identifier'] if 'patient_identifier' in existing.keys() else '') or (f"PT-{target_uid}" if target_uid else '')
    target_name = existing['patient_name'] if 'patient_name' in existing.keys() else ''
    row_clinic = str(existing["clinic_id"] if "clinic_id" in existing.keys() else "default-clinic").strip() or "default-clinic"
    try:
        await event_bus.broadcast(
            'APPOINTMENT_UPDATED',
            {
                'id': appointment_id,
                'patientId': target_pid,
                'patientName': target_name,
                'status': 'CANCELLED',
            },
            clinic_id=row_clinic,
        )
    except Exception:
        pass
    if doctor is not None:
        slot_txt = f"{existing['preferred_date']} {existing['preferred_time'] or ''}".strip()
        background_tasks.add_task(
            notify_patient_clinical_update_sync,
            str(target_pid or ''),
            "Appointment Cancelled",
            f"Your clinic visit scheduled for {slot_txt} was cancelled by the clinic. Open Heal6 to reschedule.",
            {"type": "appointment", "appointmentId": appointment_id, "status": "CANCELLED"},
            int(target_uid) if target_uid is not None else None,
        )
    actor_role = "doctor" if doctor else ("patient" if user_id is not None else "web_patient")
    actor_id = doctor["email"] if doctor else (str(user_id) if user_id is not None else (web_scope.get("patient_id") if web_scope else ""))
    await run_in_threadpool(
        record_audit_event,
        actor_role, str(actor_id or ""), str(doctor["name"] if doctor else target_name),
        "APPOINTMENT_CANCELLED", "appointment", str(appointment_id),
        {"patientId": target_pid},
        _client_ip(request),
        row_clinic,
    )
    return {'status': 'CANCELLED', 'appointmentId': appointment_id}


@router.get('/doctor', summary="List Clinic Appointments by Date/Status for Doctor")
async def list_doctor_appointments(
    response: Response,
    date: Optional[str] = None,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    clinic_id = str(doctor.get("clinic_id") or "default-clinic").strip()
    where_clauses = ["a.clinic_id = ?"]
    params: list = [clinic_id]

    if date:
        safe_date = date.strip().replace('%', '').replace('_', '')
        where_clauses.append("(a.preferred_date LIKE ? OR a.preferred_date = ?)")
        params.extend([f"{safe_date}%", safe_date])

    if status_filter and status_filter.strip().upper() != "ALL":
        where_clauses.append("UPPER(COALESCE(a.status, 'REQUESTED')) = ?")
        params.append(status_filter.strip().upper())

    if search and search.strip():
        sq = search.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like_pat = f"%{sq}%"
        where_clauses.append(
            "(LOWER(COALESCE(a.patient_name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(a.patient_identifier, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(a.reason, '')) LIKE ? ESCAPE '\\')"
        )
        params.extend([like_pat, like_pat, like_pat, like_pat])

    where_sql = " AND ".join(where_clauses)
    count_row = await run_in_threadpool(
        fetchone,
        f"SELECT COUNT(*) AS cnt FROM appointments a LEFT JOIN profiles p ON a.user_id = p.user_id WHERE {where_sql}",
        tuple(params),
    )
    total_cnt = int(count_row["cnt"]) if count_row else 0
    response.headers["X-Total-Count"] = str(total_cnt)

    rows = await run_in_threadpool(
        fetchall,
        f'''
        SELECT a.id, a.user_id, a.patient_identifier, a.patient_name, a.reason,
               a.preferred_date, a.preferred_time, a.notes, a.status, a.created_at,
               p.name, p.age, p.gender, p.diabetes_type, p.phone
        FROM appointments a
        LEFT JOIN profiles p ON a.user_id = p.user_id
        WHERE {where_sql}
        ORDER BY a.id DESC
        LIMIT ? OFFSET ?
        ''',
        (*params, limit, offset),
    )
    return [
        {
            'id': r['id'],
            'userId': r['user_id'],
            'patientId': r['patient_identifier'] or (f"PT-{r['user_id']}" if r['user_id'] else ''),
            'name': r['name'] or r['patient_name'] or (f"Patient #{r['user_id']}" if r['user_id'] else 'Walk-In Patient'),
            'age': r['age'] or '',
            'gender': r['gender'] or 'Unknown',
            'diabetesType': r['diabetes_type'] or 'Type 2',
            'phone': r['phone'] or '',
            'reason': r['reason'],
            'preferredDate': r['preferred_date'],
            'preferredTime': r['preferred_time'] if 'preferred_time' in r.keys() else '',
            'status': r['status'] if 'status' in r.keys() else 'CONFIRMED',
            'notes': r['notes'],
            'createdAt': r['created_at']
        }
        for r in rows
    ]
