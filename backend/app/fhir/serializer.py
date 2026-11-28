import uuid
from datetime import datetime, timezone
from typing import Dict, Any, List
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


def _fhir_uuid_uri(resource_key: str) -> str:
    """Produces a standards-compliant RFC 4122 urn:uuid URI for FHIR R4 Bundle fullUrl references."""
    return f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, f'https://heal6.health/fhir/{resource_key}')}"


def build_fhir_bundle(patient: Patient, assessment: WoundAssessment) -> Dict[str, Any]:
    """
    Serializes relational Patient and WoundAssessment models into an
    authoritative, standards-compliant HL7 FHIR Release 4 (R4 v4.0.1) Document Bundle
    with a mandatory Composition resource at entry[0] and valid RFC 4122 urn:uuid URIs.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    assess_time_iso = assessment.timestamp.isoformat() if assessment.timestamp else now_iso

    bundle_id = str(uuid.uuid4())
    composition_id = f"comp-{assessment.id[:8]}"
    report_id = assessment.id
    condition_id = f"cond-{assessment.id[:8]}"
    area_obs_id = f"obs-area-{assessment.id[:8]}"
    sinbad_obs_id = f"obs-sinbad-{assessment.id[:8]}"
    tissue_gran_id = f"obs-gran-{assessment.id[:8]}"
    tissue_slough_id = f"obs-slough-{assessment.id[:8]}"
    tissue_necro_id = f"obs-necro-{assessment.id[:8]}"
    infection_obs_id = f"obs-inf-{assessment.id[:8]}"
    hba1c_obs_id = f"obs-hba1c-{assessment.id[:8]}"

    patient_ref = _fhir_uuid_uri(f"Patient/{patient.id}")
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
    fhir_patient = {
        "resourceType": "Patient",
        "id": patient.id,
        "identifier": [
            {
                "use": "usual",
                "system": f"{SYSTEM_HEAL6}/mrn",
                "value": patient.id
            }
        ],
        "active": not bool(getattr(patient, "is_archived", False)),
        "name": [
            {
                "use": "official",
                "text": patient.name or "Anonymous",
                "family": (patient.name or "Anonymous").split()[-1] if len((patient.name or "Anonymous").split()) > 1 else (patient.name or "Anonymous"),
                "given": (patient.name or "Anonymous").split()[:-1] if len((patient.name or "Anonymous").split()) > 1 else [patient.name or "Anonymous"]
            }
        ],
        "gender": (patient.gender or "unknown").lower() if (patient.gender or "unknown").lower() in ("male", "female", "other", "unknown") else "unknown",
        "extension": [
            {
                "url": f"{SYSTEM_HEAL6}/diabetes-type",
                "valueString": patient.diabetes_type or "Type 2 DM"
            }
        ]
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
    has_active_ulcer = bool(float(assessment.wound_area_cm2 or 0.0) > 0.0)

    # -------------------------------------------------------------
    # 2. FHIR Condition Resource (ONLY when an active ulcer is present; provisional until doctor signs off)
    # -------------------------------------------------------------
    if has_active_ulcer:
        body_site = SNOMED_HINDFOOT if assessment.site_score == 1 else SNOMED_FOREFOOT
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
            "value": round(assessment.wound_area_cm2, 2),
            "unit": "cm2",
            "system": SYSTEM_UCUM,
            "code": "cm2"
        },
        "component": [
            {
                "code": {"text": "ArUco Optical Scale (px/cm)" if assessment.aruco_detected else "Estimated Scale (px/cm — Uncalibrated)"},
                "valueQuantity": {
                    "value": round(assessment.aruco_calibration, 1),
                    "unit": "px/cm",
                    "system": SYSTEM_UCUM,
                    "code": "px/cm"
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
            {"code": {"text": "Site (Hindfoot=1, Forefoot=0)"}, "valueInteger": assessment.site_score},
            {"code": {"text": "Ischemia (Reduced=1, Normal=0)"}, "valueInteger": assessment.ischemia_score},
            {"code": {"text": "Neuropathy (Loss=1, Intact=0)"}, "valueInteger": assessment.neuropathy_score},
            {"code": {"text": "Bacterial Infection (Present=1, None=0)"}, "valueInteger": assessment.bacterial_score},
            {"code": {"text": "Area >= 1cm2 (Yes=1, No=0)"}, "valueInteger": assessment.area_score},
            {"code": {"text": "Depth to Bone/Capsule (Yes=1, No=0)"}, "valueInteger": assessment.depth_score},
        ]
    }
    entries.append({"fullUrl": sinbad_obs_ref, "resource": fhir_sinbad_obs})

    # -------------------------------------------------------------
    # 5. Observation: Granulation Tissue % (LOINC 72372-6)
    # -------------------------------------------------------------
    fhir_gran_obs = {
        "resourceType": "Observation",
        "id": tissue_gran_id,
        "status": obs_status,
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
            "value": round(assessment.tissue_granulation_percent, 1),
            "unit": "%",
            "system": SYSTEM_UCUM,
            "code": "%"
        }
    }
    entries.append({"fullUrl": tissue_gran_ref, "resource": fhir_gran_obs})

    # -------------------------------------------------------------
    # 6. Observation: Slough Tissue %
    # -------------------------------------------------------------
    fhir_slough_obs = {
        "resourceType": "Observation",
        "id": tissue_slough_id,
        "status": obs_status,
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
            "value": round(assessment.tissue_slough_percent, 1),
            "unit": "%",
            "system": SYSTEM_UCUM,
            "code": "%"
        }
    }
    entries.append({"fullUrl": tissue_slough_ref, "resource": fhir_slough_obs})

    # -------------------------------------------------------------
    # 7. Observation: Necrotic Tissue %
    # -------------------------------------------------------------
    fhir_necro_obs = {
        "resourceType": "Observation",
        "id": tissue_necro_id,
        "status": obs_status,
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
            "value": round(assessment.tissue_necrotic_percent, 1),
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
            "value": round(assessment.infection_risk_percent, 1),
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
        {"reference": tissue_gran_ref, "display": "Granulation Tissue %"},
        {"reference": tissue_slough_ref, "display": "Slough Tissue %"},
        {"reference": tissue_necro_ref, "display": "Necrotic Tissue %"},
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
            "code": {
                "coding": [{
                    "system": LOINC_HBA1C["system"],
                    "code": LOINC_HBA1C["code"],
                    "display": LOINC_HBA1C["display"]
                }]
            },
            "subject": {"reference": patient_ref},
            "effectiveDateTime": assess_time_iso,
            "valueQuantity": {
                "value": hba1c_val,
                "unit": "%",
                "system": SYSTEM_UCUM,
                "code": "%"
            }
        }
        entries.append({"fullUrl": hba1c_obs_ref, "resource": fhir_hba1c_obs})
        result_refs.append({"reference": hba1c_obs_ref, "display": "Hemoglobin A1c"})

    # -------------------------------------------------------------
    # 10. FHIR DiagnosticReport Resource (LOINC 72230-6)
    # -------------------------------------------------------------
    presented_form = []
    if assessment.mask_image:
        presented_form.append({
            "contentType": "image/png",
            "data": assessment.mask_image.replace("data:image/png;base64,", "").replace("data:image/jpeg;base64,", ""),
            "title": "PyTorch UNet++ Semantic Tissue Segmentation Mask"
        })

    conclusion_text = (
        f"Triage Level: {assessment.triage_level}. SINBAD Score: {effective_sinbad}/6. "
        f"Status: {'Physician Verified' if is_verified else 'Preliminary AI Screening — Not a Standalone Diagnosis'}. "
        f"Estimated Healing Time: {assessment.healing_estimate_weeks}."
    )
    if assessment.action_plan and isinstance(assessment.action_plan, dict):
        headline = assessment.action_plan.get("headline", "")
        if headline:
            conclusion_text += f" {headline}"

    val_obj = assessment.__dict__.get("validation")
    performers = []
    if is_verified and val_obj and getattr(val_obj, "physician_name", None):
        performers.append({
            "reference": "Practitioner/HEAL6-ATTENDING",
            "display": val_obj.physician_name
        })
    else:
        performers.append({
            "display": "Heal6 Automated Screening Support (Pending Physician Sign-Off)"
        })

    fhir_report = {
        "resourceType": "DiagnosticReport",
        "id": report_id,
        "status": obs_status,
        "category": [{
            "coding": [{
                "system": "http://terminology.hl7.org/CodeSystem/v2-0074",
                "code": "RAD",
                "display": "Radiology / Imaging Telemetry"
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
        "subject": {"reference": patient_ref, "display": patient.name},
        "effectiveDateTime": assess_time_iso,
        "issued": now_iso,
        "performer": performers,
        "result": result_refs,
        "presentedForm": presented_form,
        "conclusion": conclusion_text
    }
    entries.insert(0, {"fullUrl": report_ref, "resource": fhir_report})

    # -------------------------------------------------------------
    # 11. Mandatory HL7 FHIR R4 Document Composition at entry[0]
    # -------------------------------------------------------------
    section_entries = [{"reference": report_ref, "display": "DiagnosticReport"}] + list(result_refs)
    if has_active_ulcer:
        section_entries.append({"reference": condition_ref, "display": "Diabetic Foot Ulcer Condition"})

    fhir_composition = {
        "resourceType": "Composition",
        "id": composition_id,
        "status": obs_status,
        "type": {
            "coding": [{
                "system": LOINC_WOUND_NOTE["system"],
                "code": LOINC_WOUND_NOTE["code"],
                "display": LOINC_WOUND_NOTE["display"]
            }],
            "text": "Heal6 Diabetic Foot Ulcer Clinical Assessment Document"
        },
        "subject": {"reference": patient_ref, "display": patient.name},
        "date": now_iso,
        "author": performers,
        "title": f"Heal6 DFU Assessment — {patient.id}",
        "section": [
            {
                "title": "Wound Assessment & Clinical Observations",
                "entry": section_entries
            }
        ]
    }
    entries.insert(0, {"fullUrl": composition_ref, "resource": fhir_composition})

    # Return full HL7 FHIR R4 Document Bundle
    return {
        "resourceType": "Bundle",
        "id": bundle_id,
        "type": "document",
        "timestamp": now_iso,
        "entry": entries
    }
