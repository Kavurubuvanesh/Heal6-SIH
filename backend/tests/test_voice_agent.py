"""
Automated Unit Tests for Autonomous Multilingual Voice Telemetry (Phase 12)
"""

import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.ml_engine.voice_agent import clinical_voice_agent

def test_prompt_script_multilingual():
    """Verify script bank returns correct regional translations"""
    hi_script = clinical_voice_agent.get_prompt_script("hi", "Ramesh")
    assert "Ramesh" in hi_script["greeting"]
    assert "पैर" in hi_script["question_pain_fever"]

    mr_script = clinical_voice_agent.get_prompt_script("mr", "Sunita")
    assert "Sunita" in mr_script["greeting"]
    assert "ठसठस" in mr_script["question_pain_fever"]

    en_script = clinical_voice_agent.get_prompt_script("en", "John")
    assert "throbbing pain" in en_script["question_pain_fever"]

def test_speech_nlp_distress_extraction():
    """Verify NLP correctly flags fever, throbbing pain, and high distress"""
    speech_text = "Doctor, I have severe throbbing pain since night and high fever with chills."
    analysis = clinical_voice_agent.analyze_patient_speech(speech_text, language="en", sinbad_score=4)

    assert "fever" in analysis["detected_symptoms"]
    assert "throbbing_pain" in analysis["detected_symptoms"]
    assert analysis["distress_score"] >= 0.65
    assert analysis["urgency"] in ["HIGH", "CRITICAL"]
    assert analysis["requires_physician_callback"] is True

def test_fhir_resource_generation():
    """Verify valid HL7 FHIR Condition and Observation structures are built"""
    analysis = {
        "transcript": "Severe throbbing pain and fever",
        "detected_symptoms": ["fever", "throbbing_pain"],
        "distress_score": 0.85,
        "urgency": "CRITICAL",
        "triage_level": "EMERGENCY_SEPSIS_ALERT"
    }
    fhir_data = clinical_voice_agent.generate_fhir_telemetry_resources("PT-9901", analysis)

    assert fhir_data["observation"]["resourceType"] == "Observation"
    assert fhir_data["observation"]["code"]["coding"][0]["code"] == "80352-8"
    assert fhir_data["condition"] is not None
    assert fhir_data["condition"]["resourceType"] == "Condition"
    assert fhir_data["condition"]["code"]["coding"][0]["code"] == "128045006"

def test_simulated_call_end_to_end():
    """Verify complete simulated call detects native Indic scripts and handles negation cleanly"""
    for lang in ("hi", "mr", "or", "bn", "ta", "en"):
        spike = clinical_voice_agent.simulate_call(
            patient_id="PT-1234",
            patient_name="Aarav Sharma",
            language=lang,
            sinbad_score=4,
            scenario="infection_spike"
        )
        assert spike["patient_id"] == "PT-1234"
        assert len(spike["dialogue"]) == 4
        assert len(spike["analysis"]["detected_symptoms"]) >= 1, f"Expected symptoms for {lang}"
        assert spike["analysis"]["urgency"] in ["HIGH", "CRITICAL"], f"Expected HIGH/CRITICAL for {lang}"
        assert "observation" in spike["fhir_telemetry"]

        stable = clinical_voice_agent.simulate_call(
            patient_id="PT-1234",
            patient_name="Aarav Sharma",
            language=lang,
            sinbad_score=3,
            scenario="stable"
        )
        assert stable["analysis"]["detected_symptoms"] == [], f"Negated symptoms leaked for {lang}: {stable['analysis']}"
        assert stable["analysis"]["urgency"] == "STABLE", f"Expected STABLE for {lang}"

    # Verify Hindi closing uses actual patient name instead of hardcoded Ramesh
    hi_script = clinical_voice_agent.get_prompt_script("hi", "Priya")
    assert "Priya" in hi_script["closing_safe"]
    assert "रमेश" not in hi_script["closing_safe"]


def test_negation_clause_isolation_safety():
    """
    Wave 3.1 clinical safety regression:
    - 'No fever and severe throbbing pain' MUST detect throbbing_pain (NOT negate it into STABLE!).
    - 'Severe throbbing pain and no fever' MUST detect throbbing_pain (NOT negate via trailing 'no ').
    - 'No fever or throbbing pain' MUST still negate both over 'or'.
    - Mixed Hindi 'बुखार नहीं है और पैर में तेज दर्द है' MUST detect throbbing_pain while negating fever.
    """
    res1 = clinical_voice_agent.analyze_patient_speech("No fever and severe throbbing pain", language="en", sinbad_score=3)
    assert "fever" not in res1["detected_symptoms"]
    assert "throbbing_pain" in res1["detected_symptoms"]
    assert res1["urgency"] in ["HIGH", "CRITICAL"]

    res2 = clinical_voice_agent.analyze_patient_speech("Severe throbbing pain and no fever", language="en", sinbad_score=3)
    assert "fever" not in res2["detected_symptoms"]
    assert "throbbing_pain" in res2["detected_symptoms"]
    assert res2["urgency"] in ["HIGH", "CRITICAL"]

    res3 = clinical_voice_agent.analyze_patient_speech("No fever or throbbing pain today", language="en", sinbad_score=2)
    assert res3["detected_symptoms"] == []
    assert res3["urgency"] == "STABLE"

    res4 = clinical_voice_agent.analyze_patient_speech("बुखार नहीं है और पैर में तेज दर्द है", language="hi", sinbad_score=3)
    assert "fever" not in res4["detected_symptoms"]
    assert "throbbing_pain" in res4["detected_symptoms"]
    assert res4["urgency"] in ["HIGH", "CRITICAL"]


if __name__ == "__main__":
    print("Running Multilingual Voice Telemetry Tests...")
    test_prompt_script_multilingual()
    test_speech_nlp_distress_extraction()
    test_fhir_resource_generation()
    test_simulated_call_end_to_end()
    test_negation_clause_isolation_safety()
    print("ALL VOICE AGENT TESTS PASSED!")
