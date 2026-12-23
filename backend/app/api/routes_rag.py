"""
Heal6 Clinical RAG Agent & IWGDF Scribe API Routes (Phase 9)
=============================================================
"""

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict
from typing import Dict, Any, Optional

from app.core.security import get_current_doctor
from app.ml_engine.clinical_rag import (
    generate_autonomous_clinical_note,
    query_clinical_guidelines_rag,
    IWGDF_GUIDELINES_CORPUS
)

router = APIRouter(dependencies=[Depends(get_current_doctor)])


class ScribeNoteRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    # Support both camelCase (Doctor UI state) and snake_case (api.js payload)
    patient_id: Optional[str] = "DFU-SAMPLE"
    name: Optional[str] = None
    patient_name: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = "Unknown"
    diabetesType: Optional[str] = None
    diabetes_type: Optional[str] = None
    hba1c: Optional[str] = "Not recorded"
    locationLabel: Optional[str] = None
    wound_location: Optional[str] = None
    calculatedSinbad: Optional[int] = None
    siteScore: Optional[int] = None
    is_hindfoot: Optional[bool] = None
    ischemiaScore: Optional[int] = None
    has_ischemia: Optional[bool] = None
    neuropathyScore: Optional[int] = None
    has_neuropathy: Optional[bool] = None
    depthScore: Optional[int] = None
    is_deep: Optional[bool] = None
    bacterialScore: Optional[int] = None
    has_infection: Optional[bool] = None
    areaScore: Optional[int] = None
    woundAreaCm2: Optional[float] = None
    wound_area_cm2: Optional[float] = None
    infectionRiskPercent: Optional[float] = None
    infection_risk_percent: Optional[float] = None
    maxDepthMm: Optional[float] = None
    max_depth_mm: Optional[float] = None
    meanDepthMm: Optional[float] = None
    woundVolumeCm3: Optional[float] = None
    crater_volume_mm3: Optional[float] = None
    arucoCalibration: Optional[float] = 42.0
    tissueBreakdown: Optional[Dict[str, float]] = None


class GuidelineQueryRequest(BaseModel):
    query: str
    patient_context: Optional[Dict[str, Any]] = None


@router.post("/generate-scribe-note", summary="Synthesize Autonomous IWGDF SOAP Clinical Note")
async def generate_scribe_note(payload: ScribeNoteRequest):
    try:
        raw = payload.model_dump()

        # Normalize snake_case and camelCase fields so clinical_rag receives exact patient values
        site_score = raw.get("siteScore") if raw.get("siteScore") is not None else (1 if raw.get("is_hindfoot") else 0)
        ischemia_score = raw.get("ischemiaScore") if raw.get("ischemiaScore") is not None else (1 if raw.get("has_ischemia") else 0)
        if raw.get("neuropathyScore") is not None:
            neuropathy_score = int(raw.get("neuropathyScore"))
        elif raw.get("has_neuropathy") is not None:
            neuropathy_score = 1 if raw.get("has_neuropathy") else 0
        else:
            neuropathy_score = 0
        depth_score = raw.get("depthScore") if raw.get("depthScore") is not None else (1 if raw.get("is_deep") else 0)
        area_cm2 = raw.get("woundAreaCm2") if raw.get("woundAreaCm2") is not None else (raw.get("wound_area_cm2") if raw.get("wound_area_cm2") is not None else 0.0)
        inf_risk = raw.get("infectionRiskPercent") if raw.get("infectionRiskPercent") is not None else (raw.get("infection_risk_percent") if raw.get("infection_risk_percent") is not None else 0.0)
        if raw.get("bacterialScore") is not None:
            bacterial_score = int(raw.get("bacterialScore"))
        elif raw.get("has_infection") is not None:
            bacterial_score = 1 if raw.get("has_infection") else 0
        else:
            bacterial_score = None

        is_intact = float(area_cm2) <= 0.0
        aruco_det = raw.get("arucoDetected") if raw.get("arucoDetected") is not None else raw.get("aruco_detected")
        if is_intact:
            max_depth = 0.0
            mean_depth = 0.0
            vol_cm3 = 0.0
            site_score = 0
            depth_score = 0
            if bacterial_score is None:
                bacterial_score = 0
        else:
            max_depth = raw.get("maxDepthMm") if raw.get("maxDepthMm") is not None else (raw.get("max_depth_mm") if raw.get("max_depth_mm") is not None else 0.0)
            mean_depth = raw.get("meanDepthMm") if raw.get("meanDepthMm") is not None else 0.0
            vol_cm3 = raw.get("woundVolumeCm3")
            if vol_cm3 is None:
                vol_mm3 = raw.get("crater_volume_mm3")
                vol_cm3 = round(float(vol_mm3) / 1000.0, 3) if vol_mm3 is not None else 0.0

        if raw.get("areaScore") is not None:
            area_score = int(raw.get("areaScore"))
        elif aruco_det is False:
            area_score = 0
        else:
            area_score = 1 if (not is_intact and float(area_cm2) >= 1.0) else 0

        calc_sinbad = raw.get("calculatedSinbad")
        if calc_sinbad is None:
            eff_bact = bacterial_score if bacterial_score is not None else (1 if float(inf_risk) >= 60.0 and not is_intact else 0)
            calc_sinbad = site_score + ischemia_score + neuropathy_score + depth_score + area_score + eff_bact

        patient_dict = {
            "id": payload.patient_id or "DFU-SAMPLE",
            "name": raw.get("name") or raw.get("patient_name") or "Walk-In Patient",
            "age": raw.get("age"),
            "gender": raw.get("gender") or "Unknown",
            "diabetesType": raw.get("diabetesType") or raw.get("diabetes_type") or "Not recorded",
            "hba1c": raw.get("hba1c") or "Not recorded",
            "locationLabel": raw.get("locationLabel") or raw.get("wound_location") or "Plantar Foot (site to confirm)",
            "calculatedSinbad": calc_sinbad,
            "siteScore": site_score,
            "ischemiaScore": ischemia_score,
            "neuropathyScore": neuropathy_score,
            "depthScore": depth_score,
            "bacterialScore": bacterial_score,
            "areaScore": area_score,
            "woundAreaCm2": float(area_cm2),
            "infectionRiskPercent": float(inf_risk),
            "maxDepthMm": float(max_depth),
            "meanDepthMm": float(mean_depth),
            "woundVolumeCm3": float(vol_cm3),
            "arucoCalibration": float(raw.get("arucoCalibration") or 42.0),
            "arucoDetected": aruco_det,
            "tissueBreakdown": raw.get("tissueBreakdown")
        }

        note_report = generate_autonomous_clinical_note(patient_dict)
        return {
            "status": "success",
            "data": note_report,
            **note_report  # Also spread top-level keys so api.js works with or without .data unwrapping
        }
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Clinical scribe note generation failed."
        )


@router.post("/query-guidelines", summary="Physician IWGDF Guidelines Query Assistant")
async def query_guidelines(payload: GuidelineQueryRequest):
    try:
        result = query_clinical_guidelines_rag(
            query=payload.query,
            patient_context=payload.patient_context
        )
        return {
            "status": "success",
            "data": result,
            **result  # Spread top-level keys so both Modal and Workspace components work seamlessly
        }
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Guideline query failed."
        )


@router.get("/guideline-catalog", summary="Get IWGDF 2023 Guidelines Catalog")
async def get_guideline_catalog():
    return {
        "edition": "IWGDF Guidelines on the Prevention and Management of Diabetic Foot Disease (2023 Update)",
        "total_recommendations": len(IWGDF_GUIDELINES_CORPUS),
        "guidelines": [
            {**g, "category": g.get("section", "Clinical Protocol")}
            for g in IWGDF_GUIDELINES_CORPUS
        ]
    }