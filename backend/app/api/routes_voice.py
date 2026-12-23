"""
Routes for Autonomous Multilingual Voice Telemetry
Phase 12: Agentic AI Voice Engine
"""

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any

from app.core.security import get_current_doctor, require_research_simulations_enabled
from app.ml_engine.voice_agent import clinical_voice_agent
from app.core.event_bus import event_bus

router = APIRouter(
    prefix="/api/v1/voice",
    tags=["Voice Telemetry"],
    dependencies=[Depends(get_current_doctor), Depends(require_research_simulations_enabled)],
)

class CallSimulationRequest(BaseModel):
    patient_id: str = Field(..., json_schema_extra={"example": "PT-8841"})
    patient_name: str = Field(..., json_schema_extra={"example": "Ramesh Patel"})
    language: str = Field("hi", description="Language code: hi, mr, or, bn, ta, en (or BCP-47 like hi-IN)")
    sinbad_score: Optional[int] = Field(None, ge=0, le=6)
    current_sinbad_score: Optional[int] = Field(None, ge=0, le=6)
    scenario: str = Field("infection_spike", description="infection_spike or stable")
    patient_transcript: Optional[str] = None


class DirectSpeechAnalysisRequest(BaseModel):
    patient_id: str = Field(..., json_schema_extra={"example": "PT-8841"})
    transcript: str = Field(..., json_schema_extra={"example": "मुझे पैर में तेज दर्द और बुखार लग रहा है"})
    language: str = Field("hi")
    sinbad_score: int = Field(3, ge=0, le=6)


def _normalize_lang(code: str) -> str:
    return (code or "en").strip().lower().split("-")[0]


@router.post("/simulate-call")
async def simulate_outbound_call(request: CallSimulationRequest, background_tasks: BackgroundTasks):
    """
    Executes an outbound agentic voice consultation in chosen regional language,
    analyzes patient verbal responses (including custom transcripts), generates FHIR resources,
    and emits real-time alerts.
    """
    try:
        lang = _normalize_lang(request.language)
        effective_sinbad = request.sinbad_score if request.sinbad_score is not None else (
            request.current_sinbad_score if request.current_sinbad_score is not None else 4
        )
        call_record = clinical_voice_agent.simulate_call(
            patient_id=request.patient_id,
            patient_name=request.patient_name,
            language=lang,
            sinbad_score=effective_sinbad,
            scenario=request.scenario,
            custom_transcript=request.patient_transcript
        )

        analysis = call_record["analysis"]
        # Broadcast critical alert over WebSocket if infection or high distress is flagged
        if analysis["urgency"] in ["HIGH", "CRITICAL"]:
            alert_payload = {
                "type": "VOICE_TELEMETRY_ALERT",
                "simulation_mode": True,
                "patient_id": request.patient_id,
                "patient_name": request.patient_name,
                "urgency": analysis["urgency"],
                "triage_level": analysis["triage_level"],
                "symptoms": analysis["detected_symptoms"],
                "distress_score": analysis["distress_score"],
                "timestamp": call_record["timestamp"]
            }
            background_tasks.add_task(event_bus.broadcast, "VOICE_TELEMETRY_ALERT", alert_payload)

        escalation_level = (
            "URGENT_ESCALATION" if analysis["urgency"] in ["HIGH", "CRITICAL"] else "ROUTINE_MONITORING"
        )
        closing_reply = call_record["dialogue"][-1]["text"] if call_record.get("dialogue") else ""
        return {
            "success": True,
            "simulation_mode": True,
            "clinical_disclaimer": (
                "Simulated outreach call / keyword triage sandbox only — no live PSTN phone call was placed."
            ),
            "call_record": call_record,
            "escalation_level": escalation_level,
            "triage_status": analysis["triage_level"],
            "nlp_confidence": round(min(99.2, 82.0 + analysis["distress_score"] * 16.0), 1),
            "translated_transcript": analysis["transcript"],
            "extracted_symptoms": analysis["detected_symptoms"],
            "agent_voice_reply_native": closing_reply,
            "clinical_summary": (
                f"Detected {', '.join(analysis['detected_symptoms'])} (distress {int(analysis['distress_score'] * 100)}%). "
                f"Urgency: {analysis['urgency']}."
                if analysis["detected_symptoms"]
                else f"No acute sepsis or infection symptoms detected (distress {int(analysis['distress_score'] * 100)}%)."
            ),
            "sinbad_delta": 1 if analysis["urgency"] == "CRITICAL" else 0
        }
    except Exception:
        raise HTTPException(status_code=500, detail="Voice call simulation failed.")


@router.post("/analyze-speech")
async def analyze_speech(request: DirectSpeechAnalysisRequest):
    """
    Analyzes raw transcribed speech for distress, throbbing pain, and infection indicators.
    """
    lang = _normalize_lang(request.language)
    analysis = clinical_voice_agent.analyze_patient_speech(
        transcript_text=request.transcript,
        language=lang,
        sinbad_score=request.sinbad_score
    )
    fhir_data = clinical_voice_agent.generate_fhir_telemetry_resources(
        patient_id=request.patient_id,
        analysis=analysis
    )
    return {
        "analysis": analysis,
        "fhir_telemetry": fhir_data
    }


@router.get("/logs")
async def get_call_logs():
    """Returns recent voice telemetry calls and transcript histories"""
    history = clinical_voice_agent.get_call_history(limit=20)
    recent = history[:20]
    logs = [
        {
            "id": c.get("call_id"),
            "patientId": c.get("patient_id"),
            "patientName": c.get("patient_name"),
            "language": c.get("language_name") or c.get("language"),
            "status": c.get("analysis", {}).get("triage_level", "ROUTINE_MONITORING"),
            "urgency": c.get("analysis", {}).get("urgency", "STABLE"),
            "timestamp": c.get("timestamp")
        }
        for c in recent
    ]
    return {
        "total_calls": len(history),
        "calls": recent,
        "logs": logs
    }

@router.get("/scripts/{language}")
async def get_scripts_for_language(language: str = "en"):
    """Fetches prompt trees and clinical queries for target regional language"""
    script = clinical_voice_agent.get_prompt_script(language=language)
    return {
        "language": language,
        "script": script
    }
