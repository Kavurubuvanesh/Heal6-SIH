"""
Standardized Medical Terminology & Coding Systems for Heal6 DFU Platform.
Compliant with HL7 FHIR R4 (v4.0.1), LOINC, SNOMED CT, and UCUM.
"""

# Terminology Systems URIs
SYSTEM_LOINC = "http://loinc.org"
SYSTEM_SNOMED = "http://snomed.info/sct"
SYSTEM_UCUM = "http://unitsofmeasure.org"
SYSTEM_ICD10 = "http://hl7.org/fhir/sid/icd-10"
SYSTEM_HEAL6 = "https://heal6.health/identifiers"
SYSTEM_HEAL6_METRICS = "https://heal6.health/fhir/CodeSystem/wound-metrics"

# Verified LOINC & Heal6 Clinical Observation Codes (zero misassigned lab LOINC codes)
LOINC_WOUND_NOTE = {
    "system": SYSTEM_LOINC,
    "code": "39135-9",
    "display": "Wound assessment"
}

LOINC_WOUND_AREA = {
    "system": SYSTEM_LOINC,
    "code": "89260-4",
    "display": "Area of wound"
}

LOINC_GRANULATION_PERCENT = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "TISSUE-GRANULATION-PCT",
    "display": "Granulation tissue percentage in wound bed (UNet++ estimate)"
}

LOINC_SLOUGH_PERCENT = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "TISSUE-SLOUGH-PCT",
    "display": "Slough tissue percentage in wound bed (UNet++ estimate)"
}

LOINC_NECROTIC_PERCENT = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "TISSUE-NECROTIC-PCT",
    "display": "Necrotic eschar tissue percentage in wound bed (UNet++ estimate)"
}

LOINC_BACTERIAL_EVIDENCE = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "VISUAL-ULCER-SIGNAL-PCT",
    "display": "AI visual ulcer / infection screening signal (requires clinical confirmation)"
}

LOINC_HBA1C = {
    "system": SYSTEM_LOINC,
    "code": "4548-4",
    "display": "Hemoglobin A1c/Hemoglobin.total in Blood"
}

LOINC_SINBAD_SCORE = {
    "system": SYSTEM_LOINC,
    "code": "39135-9",
    "display": "Wound assessment (IWGDF SINBAD composite score)"
}

HEAL6_SINBAD_METRIC = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "IWGDF-SINBAD-TOTAL",
    "display": "IWGDF SINBAD 6-Factor Clinical Score (0-6)"
}

# SNOMED CT Diagnostic & Anatomical Concepts
SNOMED_DFU = {
    "system": SYSTEM_SNOMED,
    "code": "280137004",
    "display": "Diabetic foot ulcer"
}

SNOMED_HINDFOOT = {
    "system": SYSTEM_SNOMED,
    "code": "76505004",
    "display": "Structure of hindfoot"
}

SNOMED_FOREFOOT = {
    "system": SYSTEM_SNOMED,
    "code": "362846001",
    "display": "Structure of forefoot"
}

SNOMED_ISCHEMIA = {
    "system": SYSTEM_SNOMED,
    "code": "18155000",
    "display": "Peripheral arterial ischemia"
}

SNOMED_NEUROPATHY = {
    "system": SYSTEM_SNOMED,
    "code": "84628003",
    "display": "Diabetic peripheral neuropathy"
}

SNOMED_PROBE_TO_BONE = {
    "system": SYSTEM_SNOMED,
    "code": "426177001",
    "display": "Ulcer probing to bone"
}
