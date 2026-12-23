import copy
import html
import re
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from app.db.models.patient import Patient
from app.db.models.assessment import WoundAssessment
from app.fhir.codes import (
    SYSTEM_LOINC,
    SYSTEM_SNOMED,
    SYSTEM_UCUM,
    SYSTEM_HEAL6,
    LOINC_WOUND_NOTE,
    LOINC_WOUND_AREA,
    LOINC_GRANULATION_PERCENT,
    LOINC_SLOUGH_PERCENT,
    LOINC_NECROTIC_PERCENT,
    LOINC_BACTERIAL_EVIDENCE,
    LOINC_HBA1C,
    LOINC_SINBAD_SCORE,
    HEAL6_SINBAD_METRIC,
    SNOMED_DFU,
    SNOMED_HINDFOOT,
    SNOMED_FOREFOOT,
    SNOMED_ISCHEMIA,
    SNOMED_NEUROPATHY,
    SNOMED_PROBE_TO_BONE
)

_OBS_CATEGORY_EXAM = [{
    "coding": [{
        "system": "http://terminology.hl7.org/CodeSystem/observation-category",
        "code": "exam",
        "display": "Exam"
    }]
}]

_OBS_CATEGORY_LAB = [{
    "coding": [{
        "system": "http://terminology.hl7.org/CodeSystem/observation-category",
        "code": "laboratory",
        "display": "Laboratory"
    }]
}]

_COND_CATEGORY_DX = [{
    "coding": [{
        "system": "http://terminology.hl7.org/CodeSystem/condition-category",
        "code": "encounter-diagnosis",
        "display": "Encounter Diagnosis"
    }]
}]


def _fhir_uuid_uri(resource_key: str) -> str:
    """Produces a standards-compliant RFC 4122 urn:uuid URI for FHIR R4 Bundle fullUrl references."""
    return f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, f'https://heal6.health/fhir/{resource_key}')}"


def _safe_fhir_id(raw: Any, fallback: str = "item") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9\-.]", "-", str(raw or "").strip()).strip("-.")
    return (cleaned or fallback)[:64]


def _utc_iso(dt_val: Optional[datetime], fallback_iso: str) -> str:
    if dt_val is None:
        return fallback_iso
    if dt_val.tzinfo is None:
        return dt_val.replace(tzinfo=timezone.utc).isoformat()
    return dt_val.isoformat()


def _clean_name_parts(raw_name: Any) -> tuple[str, str, List[str]]:
    clean = " ".join(str(raw_name or "").split()).strip()
    if not clean:
        clean = "Anonymous Patient"
    parts = clean.split(" ")
    if len(parts) > 1:
        return clean, parts[-1], parts[:-1]
    return clean, clean, [clean]


def build_fhir_bundle(
    patient: Patient,
    assessment: WoundAssessment,
    referrals: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Serializes relational Patient and WoundAssessment models (plus persisted ServiceRequest referrals)
    into an authoritative HL7 FHIR Release 4 (R4 v4.0.1) Document Bundle with Composition at entry[0].
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    assess_time_iso = _utc_iso(getattr(assessment, "timestamp", None), now_iso)
    patient_fhir_id = _safe_fhir_id(patient.id, "patient")
    assess_fhir_id = _safe_fhir_id(assessment.id, "assessment")
    short_aid = assess_fhir_id[:8]
    full_name, family_name, given_names = _clean_name_parts(getattr(patient, "name", ""))

    bundle_id = str(uuid.uuid4())
    composition_id = f"comp-{short_aid}"
    report_id = assess_fhir_id
    condition_id = f"cond-{short_aid}"
    area_obs_id = f"obs-area-{short_aid}"
    sinbad_obs_id = f"obs-sinbad-{short_aid}"
    tissue_gran_id = f"obs-gran-{short_aid}"
    tissue_slough_id = f"obs-slough-{short_aid}"
    tissue_necro_id = f"obs-necro-{short_aid}"
    infection_obs_id = f"obs-inf-{short_aid}"
    hba1c_obs_id = f"obs-hba1c-{short_aid}"

    patient_ref = _fhir_uuid_uri(f"Patient/{patient_fhir_id}")
    composition_ref = _fhir_uuid_uri(f"Composition/{composition_id}")
    report_ref = _fhir_uuid_uri(f"DiagnosticReport/{report_id}")
    condition_ref = _fhir_uuid_uri(f"Condition/{condition_id}")
    area_obs_ref = _fhir_uuid_uri(f"Observation/{area_obs_id}")
    sinbad_obs_ref = _fhir_uuid_uri(f"Observation/{sinbad_obs_id}")
    tissue_gran_ref = _fhir_uuid_uri(f"Observation/{tissue_gran_id}")
    tissue_slough_ref = _fhir_uuid_uri(f"Observation/{tissue_slough_id}")
    tissue_necro_ref = _fhir_uuid_uri(f"Observation/{tissue_necro_id}")
    infection_obs_ref = _fhir_uuid_uri(f"Observation/{infection_obs_id}")
    hba1c_obs_ref = _fhir_uuid_uri(f"Observation/{hba1c_obs_id}")

    entries = []

    # -------------------------------------------------------------
    # 1. FHIR Patient Resource
    # -------------------------------------------------------------
    raw_dm_type = str(getattr(patient, "diabetes_type", "") or "").strip()
    raw_hba1c_ext = str(getattr(patient, "hba1c", "") or "").strip()
    patient_extensions = []
    if raw_dm_type and raw_dm_type.lower() not in ("not recorded", "n/a", "unknown", "none"):
        patient_extensions.append({
            "url": f"{SYSTEM_HEAL6}/diabetes-type",
            "valueString": raw_dm_type
        })
    if raw_hba1c_ext and raw_hba1c_ext.lower() not in ("not recorded", "n/a", "unknown", "none"):
        patient_extensions.append({
            "url": f"{SYSTEM_HEAL6}/hba1c",
            "valueString": raw_hba1c_ext
        })

    fhir_patient = {
        "resourceType": "Patient",
        "id": patient_fhir_id,
        "identifier": [
            {
                "use": "usual",
                "system": f"{SYSTEM_HEAL6}/mrn",
                "value": str(patient.id)
            }
        ],
        "active": not bool(getattr(patient, "is_archived", False)),
        "name": [
            {
                "use": "official",
                "text": full_name,
                "family": family_name,
                "given": given_names
            }
        ],
        "gender": (patient.gender or "unknown").lower() if (patient.gender or "unknown").lower() in ("male", "female", "other", "unknown") else "unknown",
        **({"extension": patient_extensions} if patient_extensions else {}),
    }
    entries.append({"fullUrl": patient_ref, "resource": fhir_patient})

    # Determine clinical verification & active ulcer presence honestly
    is_verified = bool(assessment.verified_by_doctor)
    obs_status = "final" if is_verified else "preliminary"
    effective_sinbad = int(
        assessment.final_verified_score
        if (is_verified and assessment.final_verified_score is not None)
        else (assessment.sinbad_score or 0)
    )
    has_verified_ulcer_flag = bool(
        is_verified and (
            int(assessment.area_score or 0) == 1
            or int(assessment.depth_score or 0) == 1
            or int(assessment.site_score or 0) == 1
            or int(assessment.bacterial_score or 0) == 1
        )
    )
    action_plan = assessment.action_plan if isinstance(assessment.action_plan, dict) else {}
    doctor_cleared = bool(is_verified and action_plan.get("doctorClearedUlcer"))
    doctor_confirmed_override = bool(is_verified and action_plan.get("doctorConfirmedUlcerOverride"))
    has_active_ulcer = (
        False
        if doctor_cleared
        else (bool(float(assessment.wound_area_cm2 or 0.0) > 0.0) or has_verified_ulcer_flag or doctor_confirmed_override)
    )

    # Distinguish Midfoot vs Heel/Hindfoot SNOMED bodySite
    loc_lower = str(getattr(assessment, "location_label", "") or "").lower()
    is_midfoot_only = ("midfoot" in loc_lower) and ("heel" not in loc_lower) and ("hindfoot" not in loc_lower)
    if is_midfoot_only:
        resolved_site_snomed = SNOMED_FOREFOOT
    elif int(assessment.site_score or 0) == 1:
        resolved_site_snomed = SNOMED_HINDFOOT
    else:
        resolved_site_snomed = SNOMED_FOREFOOT

    # -------------------------------------------------------------
    # 2. FHIR Condition Resource (ONLY when an active ulcer is present; provisional until doctor signs off)
    # -------------------------------------------------------------
    if has_active_ulcer:
        body_site = resolved_site_snomed
        fhir_condition = {
            "resourceType": "Condition",
            "id": condition_id,
            "clinicalStatus": {
                "coding": [{
                    "system": "http://terminology.hl7.org/CodeSystem/condition-clinical",
                    "code": "active",
                    "display": "Active"
                }]
            },
            "verificationStatus": {
                "coding": [{
                    "system": "http://terminology.hl7.org/CodeSystem/condition-ver-status",
                    "code": "confirmed" if is_verified else "provisional",
                    "display": "Confirmed" if is_verified else "Provisional (AI Screening — Awaiting Physician Verification)"
                }]
            },
            "category": _COND_CATEGORY_DX,
            "code": {
                "coding": [
                    {
                        "system": SNOMED_DFU["system"],
                        "code": SNOMED_DFU["code"],
                        "display": SNOMED_DFU["display"]
                    }
                ],
                "text": f"Diabetic Foot Ulcer: {assessment.location_label}"
            },
            "bodySite": [
                {
                    "coding": [{
                        "system": body_site["system"],
                        "code": body_site["code"],
                        "display": body_site["display"]
                    }],
                    "text": assessment.location_label
                }
            ],
            "subject": {"reference": patient_ref, "display": patient.name},
            "recordedDate": assess_time_iso
        }
        entries.append({"fullUrl": condition_ref, "resource": fhir_condition})

    # -------------------------------------------------------------
    # 3. Observation: Wound Surface Area (LOINC 89260-4)
    # -------------------------------------------------------------
    fhir_area_obs = {
        "resourceType": "Observation",
        "id": area_obs_id,
        "status": obs_status,
        "category": [{
            "coding": [{
                "system": "http://terminology.hl7.org/CodeSystem/observation-category",
                "code": "exam",
                "display": "Exam"
            }]
        }],
        "code": {
            "coding": [{
                "system": LOINC_WOUND_AREA["system"],
                "code": LOINC_WOUND_AREA["code"],
                "display": LOINC_WOUND_AREA["display"]
            }],
            "text": "Calibrated Wound Surface Area" if assessment.aruco_detected else "Estimated Wound Surface Area (Uncalibrated — No ArUco Marker)"
        },
        "subject": {"reference": patient_ref},
        "effectiveDateTime": assess_time_iso,
        "valueQuantity": {
            "value": round(float(assessment.wound_area_cm2 or 0.0), 2),
            "unit": "cm2",
            "system": SYSTEM_UCUM,
            "code": "cm2"
        },
        "component": [
            {
                "code": {"text": "ArUco Optical Scale ({pixels}/cm)" if assessment.aruco_detected else "Estimated Scale ({pixels}/cm — Uncalibrated)"},
                "valueQuantity": {
                    "value": round(float(assessment.aruco_calibration or 42.0), 1),
                    "unit": "{pixels}/cm",
                    "system": SYSTEM_UCUM,
                    "code": "{pixels}/cm"
                }
            }
        ]
    }
    entries.append({"fullUrl": area_obs_ref, "resource": fhir_area_obs})

    # -------------------------------------------------------------
    # 4. Observation: IWGDF SINBAD Scoring Matrix (LOINC 39135-9 + Heal6 Metric)
    # -------------------------------------------------------------
    fhir_sinbad_obs = {
        "resourceType": "Observation",
        "id": sinbad_obs_id,
        "status": obs_status,
        "category": _OBS_CATEGORY_EXAM,
        "code": {
            "coding": [
                {
                    "system": LOINC_SINBAD_SCORE["system"],
                    "code": LOINC_SINBAD_SCORE["code"],
                    "display": LOINC_SINBAD_SCORE["display"]
                },
                {
                    "system": HEAL6_SINBAD_METRIC["system"],
                    "code": HEAL6_SINBAD_METRIC["code"],
                    "display": HEAL6_SINBAD_METRIC["display"]
                }
            ],
            "text": "IWGDF SINBAD 6-Factor Clinical Score"
        },
        "subject": {"reference": patient_ref},
        "effectiveDateTime": assess_time_iso,
        "valueInteger": effective_sinbad,
            "component": [
            {
                "code": {
                    "coding": [{
                        "system": resolved_site_snomed["system"],
                        "code": resolved_site_snomed["code"],
                        "display": resolved_site_snomed["display"],
                    }],
                    "text": "Site (Hindfoot=1, Forefoot=0)",
                },
                "valueInteger": int(assessment.site_score or 0),
            },
            {
                "code": {
                    "coding": [{
                        "system": SNOMED_ISCHEMIA["system"],
                        "code": SNOMED_ISCHEMIA["code"],
                        "display": SNOMED_ISCHEMIA["display"],
                    }],
                    "text": "Ischemia (Reduced=1, Normal=0)",
                },
                "valueInteger": int(assessment.ischemia_score or 0),
            },
            {
                "code": {
                    "coding": [{
                        "system": SNOMED_NEUROPATHY["system"],
                        "code": SNOMED_NEUROPATHY["code"],
                        "display": SNOMED_NEUROPATHY["display"],
                    }],
                    "text": "Neuropathy (Loss=1, Intact=0)",
                },
                "valueInteger": int(assessment.neuropathy_score or 0),
            },
            {
                "code": {
                    "coding": [{
                        "system": LOINC_BACTERIAL_EVIDENCE["system"],
                        "code": LOINC_BACTERIAL_EVIDENCE["code"],
                        "display": LOINC_BACTERIAL_EVIDENCE["display"],
                    }],
                    "text": "Bacterial Infection (Present=1, None=0)",
                },
                "valueInteger": int(assessment.bacterial_score or 0),
            },
            {"code": {"text": "Area >= 1cm2 (Yes=1, No=0)"}, "valueInteger": int(assessment.area_score or 0)},
            {
                "code": {
                    "coding": [{
                        "system": SNOMED_PROBE_TO_BONE["system"],
                        "code": SNOMED_PROBE_TO_BONE["code"],
                        "display": SNOMED_PROBE_TO_BONE["display"],
                    }],
                    "text": "Depth to Bone/Capsule (Yes=1, No=0)",
                },
                "valueInteger": int(assessment.depth_score or 0),
            },
        ]
    }
    entries.append({"fullUrl": sinbad_obs_ref, "resource": fhir_sinbad_obs})

    # -------------------------------------------------------------
    # 5-7. Wound Bed Tissue Composition Observations (emit ONLY for active ulcers, never intact skin)
    # -------------------------------------------------------------
    if has_active_ulcer:
        fhir_gran_obs = {
            "resourceType": "Observation",
            "id": tissue_gran_id,
            "status": obs_status,
            "category": _OBS_CATEGORY_EXAM,
            "code": {
                "coding": [{
                    "system": LOINC_GRANULATION_PERCENT["system"],
                    "code": LOINC_GRANULATION_PERCENT["code"],
                    "display": LOINC_GRANULATION_PERCENT["display"]
                }]
            },
            "subject": {"reference": patient_ref},
            "effectiveDateTime": assess_time_iso,
            "valueQuantity": {
                "value": round(float(assessment.tissue_granulation_percent or 0.0), 1),
                "unit": "%",
                "system": SYSTEM_UCUM,
                "code": "%"
            }
        }
        entries.append({"fullUrl": tissue_gran_ref, "resource": fhir_gran_obs})

        fhir_slough_obs = {
            "resourceType": "Observation",
            "id": tissue_slough_id,
            "status": obs_status,
            "category": _OBS_CATEGORY_EXAM,
            "code": {
                "coding": [{
                    "system": LOINC_SLOUGH_PERCENT["system"],
                    "code": LOINC_SLOUGH_PERCENT["code"],
                    "display": LOINC_SLOUGH_PERCENT["display"]
                }]
            },
            "subject": {"reference": patient_ref},
            "effectiveDateTime": assess_time_iso,
            "valueQuantity": {
                "value": round(float(assessment.tissue_slough_percent or 0.0), 1),
                "unit": "%",
                "system": SYSTEM_UCUM,
                "code": "%"
            }
        }
        entries.append({"fullUrl": tissue_slough_ref, "resource": fhir_slough_obs})

        fhir_necro_obs = {
            "resourceType": "Observation",
            "id": tissue_necro_id,
            "status": obs_status,
            "category": _OBS_CATEGORY_EXAM,
            "code": {
                "coding": [{
                    "system": LOINC_NECROTIC_PERCENT["system"],
                    "code": LOINC_NECROTIC_PERCENT["code"],
                    "display": LOINC_NECROTIC_PERCENT["display"]
                }]
            },
            "subject": {"reference": patient_ref},
            "effectiveDateTime": assess_time_iso,
            "valueQuantity": {
                "value": round(float(assessment.tissue_necrotic_percent or 0.0), 1),
                "unit": "%",
                "system": SYSTEM_UCUM,
                "code": "%"
            }
        }
        entries.append({"fullUrl": tissue_necro_ref, "resource": fhir_necro_obs})

    # -------------------------------------------------------------
    # 8. Observation: Visual Ulcer / Infection Screening Signal
    # -------------------------------------------------------------
    fhir_inf_obs = {
        "resourceType": "Observation",
        "id": infection_obs_id,
        "status": obs_status,
        "category": _OBS_CATEGORY_EXAM,
        "code": {
            "coding": [{
                "system": LOINC_BACTERIAL_EVIDENCE["system"],
                "code": LOINC_BACTERIAL_EVIDENCE["code"],
                "display": LOINC_BACTERIAL_EVIDENCE["display"]
            }],
            "text": "AI Visual Ulcer / Infection Risk Screening Signal (Requires Clinical Confirmation)"
        },
        "subject": {"reference": patient_ref},
        "effectiveDateTime": assess_time_iso,
        "valueQuantity": {
            "value": round(float(assessment.infection_risk_percent or 0.0), 1),
            "unit": "%",
            "system": SYSTEM_UCUM,
            "code": "%"
        }
    }
    entries.append({"fullUrl": infection_obs_ref, "resource": fhir_inf_obs})

    # -------------------------------------------------------------
    # 9. Observation: Blood HbA1c (LOINC 4548-4) — ONLY emit if real numeric value recorded (never fabricate 8.5%)
    # -------------------------------------------------------------
    result_refs = [
        {"reference": area_obs_ref, "display": "Wound Area"},
        {"reference": sinbad_obs_ref, "display": "SINBAD Clinical Score"},
        *(
            [
                {"reference": tissue_gran_ref, "display": "Granulation Tissue %"},
                {"reference": tissue_slough_ref, "display": "Slough Tissue %"},
                {"reference": tissue_necro_ref, "display": "Necrotic Tissue %"},
            ]
            if has_active_ulcer
            else []
        ),
        {"reference": infection_obs_ref, "display": "Visual Ulcer / Infection Screening Signal"},
    ]

    hba1c_val = None
    raw_hba1c = str(patient.hba1c or "").replace("%", "").strip()
    if raw_hba1c and raw_hba1c.lower() not in ("not recorded", "none", "n/a", "unknown"):
        try:
            parsed = float(raw_hba1c)
            if 3.0 <= parsed <= 20.0:
                hba1c_val = parsed
        except ValueError:
            hba1c_val = None

    if hba1c_val is not None:
        fhir_hba1c_obs = {
            "resourceType": "Observation",
            "id": hba1c_obs_id,
            "status": obs_status,
            "category": _OBS_CATEGORY_LAB,
            "code": {
                "coding": [{
                    "system": LOINC_HBA1C["system"],
                    "code": LOINC_HBA1C["code"],
                    "display": LOINC_HBA1C["display"]
                }]
            },
            "subject": {"reference": patient_ref},
            "issued": assess_time_iso,
            "valueQuantity": {
                "value": hba1c_val,
                "unit": "%",
                "system": SYSTEM_UCUM,
                "code": "%"
            },
            "note": [{
                "text": "Chart-recorded / patient-reported baseline HbA1c; laboratory draw timestamp not measured by Heal6."
            }],
        }
        entries.append({"fullUrl": hba1c_obs_ref, "resource": fhir_hba1c_obs})
        result_refs.append({"reference": hba1c_obs_ref, "display": "Hemoglobin A1c"})

    # -------------------------------------------------------------
    # 10. Resolvable Author / Performer Resource (Practitioner when verified, Organization otherwise)
    # -------------------------------------------------------------
    val_obj = assessment.__dict__.get("validation")
    if is_verified and val_obj and getattr(val_obj, "physician_name", None):
        author_id = f"prac-{short_aid}"
        author_ref = _fhir_uuid_uri(f"Practitioner/{author_id}")
        author_display = str(val_obj.physician_name).strip()
        author_resource = {
            "resourceType": "Practitioner",
            "id": author_id,
            "active": True,
            "name": [{"use": "official", "text": author_display}],
        }
        entries.append({"fullUrl": author_ref, "resource": author_resource})
        performers = [{"reference": author_ref, "display": author_display}]
    else:
        author_id = "org-heal6-screening"
        author_ref = _fhir_uuid_uri(f"Organization/{author_id}")
        author_display = "Heal6 Automated Diabetic Foot Screening Service (Pending Physician Sign-Off)"
        author_resource = {
            "resourceType": "Organization",
            "id": author_id,
            "active": True,
            "name": author_display,
        }
        entries.append({"fullUrl": author_ref, "resource": author_resource})
        performers = [{"reference": author_ref, "display": author_display}]

    # -------------------------------------------------------------
    # 11. Physician-Verified Prescriptions (MedicationRequest) & CarePlan
    # -------------------------------------------------------------
    directive_refs: List[Dict[str, Any]] = []
    if is_verified and val_obj:
        raw_rx = getattr(val_obj, "prescriptions", None) or []
        if isinstance(raw_rx, list):
            for idx, item in enumerate(raw_rx, start=1):
                if isinstance(item, dict):
                    parts = [
                        str(item.get("name") or item.get("drug") or item.get("medication") or "").strip(),
                        str(item.get("dosage") or item.get("dose") or "").strip(),
                        str(item.get("frequency") or item.get("instructions") or "").strip(),
                    ]
                    rx_text = " — ".join(p for p in parts if p)
                else:
                    rx_text = str(item or "").strip()
                if not rx_text:
                    continue
                med_id = f"medrx-{short_aid}-{idx}"
                med_ref = _fhir_uuid_uri(f"MedicationRequest/{med_id}")
                med_req = {
                    "resourceType": "MedicationRequest",
                    "id": med_id,
                    "status": "active",
                    "intent": "order",
                    "medicationCodeableConcept": {"text": rx_text},
                    "subject": {"reference": patient_ref, "display": full_name},
                    "authoredOn": _utc_iso(getattr(val_obj, "verified_at", None), now_iso),
                    "requester": {"reference": author_ref, "display": author_display},
                }
                entries.append({"fullUrl": med_ref, "resource": med_req})
                directive_refs.append({"reference": med_ref, "display": rx_text[:80]})

        doc_notes = str(getattr(val_obj, "doctor_notes", "") or "").strip()
        precautions = getattr(val_obj, "precautions", None) or []
        follow_up = str(getattr(val_obj, "follow_up_date", "") or "").strip()
        if doc_notes or precautions or follow_up:
            careplan_id = f"careplan-{short_aid}"
            careplan_ref = _fhir_uuid_uri(f"CarePlan/{careplan_id}")
            activities = []
            for p_item in (precautions if isinstance(precautions, list) else []):
                p_txt = str(p_item or "").strip()
                if p_txt:
                    activities.append({"detail": {"status": "scheduled", "description": p_txt}})
            if follow_up:
                activities.append({"detail": {"status": "scheduled", "description": f"Follow-up visit: {follow_up}"}})
            careplan = {
                "resourceType": "CarePlan",
                "id": careplan_id,
                "status": "active",
                "intent": "plan",
                "title": "Physician-Verified Diabetic Foot Care Plan",
                "description": doc_notes or "Diabetic foot management and surveillance plan.",
                "subject": {"reference": patient_ref, "display": full_name},
                "author": {"reference": author_ref, "display": author_display},
                **({"activity": activities} if activities else {}),
            }
            entries.append({"fullUrl": careplan_ref, "resource": careplan})
            directive_refs.append({"reference": careplan_ref, "display": "Physician CarePlan"})

    # Persisted Specialist / Vascular ServiceRequest Referrals
    for r_idx, ref_row in enumerate(referrals or [], start=1):
        if not isinstance(ref_row, dict):
            continue
        raw_sr = ref_row.get("fhirServiceRequest")
        if isinstance(raw_sr, str):
            try:
                import json as _json
                raw_sr = _json.loads(raw_sr)
            except Exception:
                raw_sr = None
        sr_id = _safe_fhir_id(ref_row.get("referralCode") or f"ref-{short_aid}-{r_idx}")
        sr_ref = _fhir_uuid_uri(f"ServiceRequest/{sr_id}")
        if isinstance(raw_sr, dict):
            sr_res = copy.deepcopy(raw_sr)
            sr_res["id"] = sr_id
            sr_res["subject"] = {"reference": patient_ref, "display": full_name}
        else:
            sr_res = {
                "resourceType": "ServiceRequest",
                "id": sr_id,
                "status": "active",
                "intent": "order",
                "priority": "stat" if ref_row.get("priority") == "stat" else "routine",
                "code": {"text": str(ref_row.get("departmentLabel") or ref_row.get("department") or "Specialist Referral")},
                "subject": {"reference": patient_ref, "display": full_name},
                "authoredOn": str(ref_row.get("createdAt") or now_iso),
                **({"note": [{"text": str(ref_row["clinicalNotes"])}]} if ref_row.get("clinicalNotes") else {}),
            }
        entries.append({"fullUrl": sr_ref, "resource": sr_res})
        directive_refs.append({
            "reference": sr_ref,
            "display": f"Referral: {ref_row.get('departmentLabel') or sr_id}",
        })

    # -------------------------------------------------------------
    # 12. FHIR DiagnosticReport Resource (LOINC 39135-9)
    # -------------------------------------------------------------
    presented_form = []
    if assessment.mask_image:
        mask_str = str(assessment.mask_image)
        is_jpeg = mask_str.startswith("data:image/jpeg") or mask_str.startswith("data:image/jpg")
        seg_arch = ""
        if isinstance(assessment.action_plan, dict):
            seg_arch = str(assessment.action_plan.get("segmentationModel") or "")
        mask_title = (
            "Attention U-Net + CIELAB Semantic Tissue Segmentation Mask"
            if seg_arch == "attention_unet"
            else "PyTorch UNet++ Semantic Tissue Segmentation Mask"
        )
        presented_form.append({
            "contentType": "image/jpeg" if is_jpeg else "image/png",
            "data": mask_str.replace("data:image/png;base64,", "").replace("data:image/jpeg;base64,", "").replace("data:image/jpg;base64,", ""),
            "title": mask_title
        })

    conclusion_text = (
        f"Triage Level: {assessment.triage_level}. SINBAD Score: {effective_sinbad}/6. "
        f"Status: {'Physician Verified' if is_verified else 'Preliminary AI Screening — Not a Standalone Diagnosis'}. "
        f"Estimated Healing Time: {assessment.healing_estimate_weeks}."
    )
    if has_active_ulcer and not bool(assessment.aruco_detected):
        conclusion_text += " Uncalibrated surface area estimate (no 25mm ArUco fiducial marker detected; confirm physically)."
    if assessment.action_plan and isinstance(assessment.action_plan, dict):
        headline = assessment.action_plan.get("headline", "")
        if headline:
            conclusion_text += f" {headline}"

    fhir_report = {
        "resourceType": "DiagnosticReport",
        "id": report_id,
        "status": obs_status,
        "category": [{
            "coding": [{
                "system": "http://terminology.hl7.org/CodeSystem/v2-0074",
                "code": "OTH",
                "display": "Other (Clinical Wound Assessment)"
            }]
        }],
        "code": {
            "coding": [{
                "system": LOINC_WOUND_NOTE["system"],
                "code": LOINC_WOUND_NOTE["code"],
                "display": LOINC_WOUND_NOTE["display"]
            }],
            "text": "Heal6 Diabetic Foot Screening & Decision-Support Report"
        },
        "subject": {"reference": patient_ref, "display": full_name},
        "effectiveDateTime": assess_time_iso,
        "issued": now_iso,
        "performer": performers,
        "result": result_refs,
        **({"presentedForm": presented_form} if presented_form else {}),
        "conclusion": conclusion_text
    }
    entries.insert(0, {"fullUrl": report_ref, "resource": fhir_report})

    # -------------------------------------------------------------
    # 13. Mandatory HL7 FHIR R4 Document Composition at entry[0]
    # -------------------------------------------------------------
    section_entries = [{"reference": report_ref, "display": "DiagnosticReport"}] + list(result_refs)
    if has_active_ulcer:
        section_entries.append({"reference": condition_ref, "display": "Diabetic Foot Ulcer Condition"})

    sections = [
        {
            "title": "Wound Assessment & Clinical Observations",
            "entry": section_entries
        }
    ]
    if directive_refs:
        sections.append({
            "title": "Physician-Verified Prescriptions, Care Plan & Referrals",
            "entry": directive_refs
        })

    fhir_composition = {
        "resourceType": "Composition",
        "id": composition_id,
        "status": obs_status,
        "text": {
            "status": "generated",
            "div": f'<div xmlns="http://www.w3.org/1999/xhtml">{html.escape(conclusion_text)}</div>'
        },
        "type": {
            "coding": [{
                "system": LOINC_WOUND_NOTE["system"],
                "code": LOINC_WOUND_NOTE["code"],
                "display": LOINC_WOUND_NOTE["display"]
            }],
            "text": "Heal6 Diabetic Foot Ulcer Clinical Assessment Document"
        },
        "subject": {"reference": patient_ref, "display": full_name},
        "date": assess_time_iso,
        "author": performers,
        "title": f"Heal6 DFU Assessment — {patient.id}",
        "section": sections
    }
    entries.insert(0, {"fullUrl": composition_ref, "resource": fhir_composition})

    # Return full HL7 FHIR R4 Document Bundle (including mandatory Bundle.identifier per invariant bdl-9)
    return {
        "resourceType": "Bundle",
        "id": bundle_id,
        "identifier": {
            "system": f"{SYSTEM_HEAL6}/bundles",
            "value": f"heal6-doc-{assess_fhir_id}"
        },
        "type": "document",
        "timestamp": now_iso,
        "entry": entries
    }


def build_standalone_diagnostic_report(patient: Patient, assessment: WoundAssessment) -> Dict[str, Any]:
    """
    Produces a standalone HL7 FHIR R4 DiagnosticReport resource with zero dangling urn:uuid
    references: Patient is referenced relatively (`Patient/{id}`), while Observation and
    Practitioner/Organization targets are embedded in `contained` and referenced via `#<id>`.
    """
    bundle = build_fhir_bundle(patient, assessment)
    url_to_res: Dict[str, Dict[str, Any]] = {}
    report_resource: Dict[str, Any] = {}

    for entry in bundle.get("entry", []):
        res = entry.get("resource", {})
        full_url = entry.get("fullUrl", "")
        if full_url:
            url_to_res[full_url] = res
        if res.get("resourceType") == "DiagnosticReport":
            report_resource = copy.deepcopy(res)

    if not report_resource:
        raise ValueError("DiagnosticReport resource could not be constructed.")

    patient_rel_ref = f"Patient/{_safe_fhir_id(patient.id, 'patient')}"
    clean_patient_name, _, _ = _clean_name_parts(getattr(patient, "name", ""))
    report_resource["subject"] = {"reference": patient_rel_ref, "display": clean_patient_name}

    contained: List[Dict[str, Any]] = []
    contained_ids = set()

    def _contain(ref_obj: Dict[str, Any]) -> Dict[str, Any]:
        target_url = ref_obj.get("reference", "")
        target_res = url_to_res.get(target_url)
        if not target_res:
            return ref_obj
        res_copy = copy.deepcopy(target_res)
        local_id = str(res_copy.get("id") or "item")
        if "subject" in res_copy and isinstance(res_copy["subject"], dict):
            res_copy["subject"] = {"reference": patient_rel_ref, "display": patient.name}
        if local_id not in contained_ids:
            contained_ids.add(local_id)
            contained.append(res_copy)
        out = {"reference": f"#{local_id}"}
        if ref_obj.get("display"):
            out["display"] = ref_obj["display"]
        return out

    report_resource["performer"] = [_contain(p) for p in report_resource.get("performer", [])]
    report_resource["result"] = [_contain(r) for r in report_resource.get("result", [])]
    if contained:
        report_resource["contained"] = contained

    return report_resource
