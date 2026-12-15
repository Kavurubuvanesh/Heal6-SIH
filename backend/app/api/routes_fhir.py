"""
HL7 / FHIR R4 (Release 4, v4.0.1) Clinical Interoperability API Routes.
Provides standardized, LOINC / SNOMED CT coded healthcare exchange endpoints for Heal6 DFU telemetry.
"""
import json
import re
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.rate_limit import _client_ip
from app.core.security import (
    authorize_doctor_or_patient_access,
    decode_access_token,
    extract_bearer_token,
    is_token_jti_revoked_sync,
    resolve_doctor_from_token,
)
from app.db.patient_db import fetchall, record_audit_event
from app.crud.crud_patient import get_patient_by_id
from app.crud.crud_assessment import get_assessment_by_id, get_patient_latest_assessment
from app.fhir.serializer import (
    _clean_name_parts,
    _safe_fhir_id,
    build_fhir_bundle,
    build_standalone_diagnostic_report,
)
from app.fhir.codes import SYSTEM_HEAL6

router = APIRouter()


async def _require_authenticated_fhir_caller(authorization: Optional[str]) -> Dict[str, Any]:
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to access FHIR clinical records.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    doctor = await run_in_threadpool(resolve_doctor_from_token, token)
    if doctor:
        return {"actor_role": "doctor", "actor_id": doctor["email"], "actor_name": doctor["name"]}
    payload = decode_access_token(token)
    if not payload or payload.get("typ") == "media":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if await run_in_threadpool(is_token_jti_revoked_sync, payload):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been signed out or revoked.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    role = str(payload.get("role") or "patient")
    actor_id = str(payload.get("patient_id") or payload.get("sub") or "")
    return {"actor_role": role, "actor_id": actor_id, "actor_name": str(payload.get("name") or "")}


def _fetch_patient_referrals_sync(patient_id: str) -> List[Dict[str, Any]]:
    try:
        rows = fetchall(
            """
            SELECT referral_code, department, department_label, priority, clinical_notes,
                   fhir_json, created_at
            FROM vascular_referrals
            WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?))
            ORDER BY id DESC LIMIT 20
            """,
            (str(patient_id or "").strip(),),
        )
    except Exception as exc:
        if "vascular_referrals" in str(exc).lower() and ("no such table" in str(exc).lower() or "does not exist" in str(exc).lower()):
            return []
        raise
    out: List[Dict[str, Any]] = []
    for r in rows:
        out.append({
            "referralCode": r["referral_code"],
            "department": r["department"],
            "departmentLabel": r["department_label"],
            "priority": r["priority"],
            "clinicalNotes": r["clinical_notes"],
            "fhirServiceRequest": r["fhir_json"],
            "createdAt": r["created_at"],
        })
    return out


async def _resolve_assessment_and_patient(identifier: str, db: AsyncSession):
    """
    Helper to resolve (patient, assessment) either by assessment_id or patient_id.
    """
    assessment = await get_assessment_by_id(db, identifier)
    if assessment and assessment.patient:
        return assessment.patient, assessment

    patient = await get_patient_by_id(db, identifier)
    if patient:
        assessment = await get_patient_latest_assessment(db, identifier)
        if assessment:
            return patient, assessment
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Patient '{identifier}' found, but no wound assessments have been recorded yet."
        )

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"No clinical record found for assessment or patient identifier '{identifier}'."
    )


def _actor_identity(actor: Dict[str, Any]) -> tuple[str, str, str]:
    role = str(actor.get("actor_role") or "user")
    if role == "doctor" and actor.get("doctor"):
        doc = actor["doctor"]
        return role, str(doc.get("email") or ""), str(doc.get("name") or "")
    if role == "web_patient":
        return role, str(actor.get("patient_id") or ""), ""
    return role, str(actor.get("user_id") or ""), ""


@router.get("/Patient/{patient_id}", summary="Get HL7 FHIR R4 Patient Resource")
async def get_fhir_patient(
    patient_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    actor: Dict[str, Any] = Depends(authorize_doctor_or_patient_access),
):
    """
    Returns an HL7 FHIR R4 compliant Patient resource with demographic extensions
    and MRN identifiers.
    """
    patient = await get_patient_by_id(db, patient_id)
    if not patient:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Patient '{patient_id}' not found in registry."
        )

    full_name, family_name, given_names = _clean_name_parts(patient.name)
    fhir_patient = {
        "resourceType": "Patient",
        "id": _safe_fhir_id(patient.id, "patient"),
        "identifier": [
            {
                "use": "usual",
                "system": f"{SYSTEM_HEAL6}/mrn",
                "value": str(patient.id)
            }
        ],
        "active": not patient.is_archived,
        "name": [
            {
                "use": "official",
                "text": full_name,
                "family": family_name,
                "given": given_names
            }
        ],
        "gender": (patient.gender or "unknown").lower() if (patient.gender or "").lower() in ("male", "female", "other", "unknown") else "unknown",
        "extension": [
            {
                "url": f"{SYSTEM_HEAL6}/diabetes-type",
                "valueString": patient.diabetes_type or "Type 2 DM"
            },
            *(
                [{
                    "url": f"{SYSTEM_HEAL6}/hba1c",
                    "valueString": str(patient.hba1c).strip()
                }]
                if patient.hba1c and str(patient.hba1c).strip().lower() not in ("", "not recorded", "n/a", "unknown", "none")
                else []
            )
        ]
    }
    a_role, a_id, a_name = _actor_identity(actor)
    await run_in_threadpool(
        record_audit_event,
        a_role, a_id, a_name,
        "FHIR_PATIENT_VIEWED", "patient", str(patient.id), {},
        _client_ip(request),
    )
    return JSONResponse(
        content=fhir_patient,
        media_type="application/fhir+json"
    )


@router.get("/DiagnosticReport/{identifier}", summary="Get HL7 FHIR R4 DiagnosticReport Resource")
async def get_fhir_diagnostic_report(
    identifier: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Returns a standalone HL7 FHIR R4 DiagnosticReport resource (LOINC 39135-9: Wound assessment)
    with contained Observations/author and relative Patient reference (zero dangling urn:uuid pointers).
    """
    await _require_authenticated_fhir_caller(authorization)
    patient, assessment = await _resolve_assessment_and_patient(identifier, db)
    actor = await authorize_doctor_or_patient_access(patient_id=str(patient.id), authorization=authorization)
    report = build_standalone_diagnostic_report(patient, assessment)
    a_role, a_id, a_name = _actor_identity(actor)
    await run_in_threadpool(
        record_audit_event,
        a_role, a_id, a_name,
        "FHIR_DIAGNOSTIC_REPORT_VIEWED", "patient", str(patient.id),
        {"assessmentId": str(assessment.id)},
        _client_ip(request),
    )
    return JSONResponse(
        content=report,
        media_type="application/fhir+json"
    )


@router.get("/Bundle/{identifier}", summary="Get complete HL7 FHIR R4 Document Bundle")
async def get_fhir_bundle(
    identifier: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Returns a complete, authoritative HL7 FHIR R4 Document Bundle (accessible to clinicians
    or the owning authenticated patient).
    """
    await _require_authenticated_fhir_caller(authorization)
    patient, assessment = await _resolve_assessment_and_patient(identifier, db)
    actor = await authorize_doctor_or_patient_access(patient_id=str(patient.id), authorization=authorization)
    referrals = await run_in_threadpool(_fetch_patient_referrals_sync, str(patient.id))
    bundle = build_fhir_bundle(patient, assessment, referrals=referrals)
    a_role, a_id, a_name = _actor_identity(actor)
    await run_in_threadpool(
        record_audit_event,
        a_role, a_id, a_name,
        "FHIR_BUNDLE_VIEWED", "patient", str(patient.id),
        {"assessmentId": str(assessment.id)},
        _client_ip(request),
    )
    return JSONResponse(
        content=bundle,
        media_type="application/fhir+json"
    )


@router.get("/Bundle/{identifier}/download", summary="Download FHIR R4 Document Bundle as JSON file")
async def download_fhir_bundle(
    identifier: str,
    request: Request,
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Streams the FHIR R4 Document Bundle as a downloadable `application/fhir+json` file.
    """
    await _require_authenticated_fhir_caller(authorization)
    patient, assessment = await _resolve_assessment_and_patient(identifier, db)
    actor = await authorize_doctor_or_patient_access(patient_id=str(patient.id), authorization=authorization)
    referrals = await run_in_threadpool(_fetch_patient_referrals_sync, str(patient.id))
    bundle = build_fhir_bundle(patient, assessment, referrals=referrals)
    a_role, a_id, a_name = _actor_identity(actor)
    await run_in_threadpool(
        record_audit_event,
        a_role, a_id, a_name,
        "FHIR_BUNDLE_DOWNLOADED", "patient", str(patient.id),
        {"assessmentId": str(assessment.id)},
        _client_ip(request),
    )
    payload = json.dumps(bundle, indent=2)

    safe_pid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(patient.id or "patient"))
    safe_aid = re.sub(r"[^A-Za-z0-9_.-]", "_", str(assessment.id or "asmt")[:8])
    filename = f"Heal6_FHIR_R4_{safe_pid}_{safe_aid}.json"
    return Response(
        content=payload,
        media_type="application/fhir+json",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-FHIR-Version": "4.0.1",
            "X-Standard": "HL7 FHIR Release 4"
        }
    )
