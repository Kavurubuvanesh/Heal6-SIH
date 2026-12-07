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

# Verified SNOMED CT International Diagnostic & Anatomical Concepts
# (Every SCTID verified against SNOMED CT International; custom Heal6 metrics used where no exact SCTID exists)
SNOMED_DFU = {
    "system": SYSTEM_SNOMED,
    "code": "371087003",
    "display": "Ulcer of foot due to diabetes mellitus"
}

SNOMED_FOOT = {
    "system": SYSTEM_SNOMED,
    "code": "56459004",
    "display": "Foot structure"
}

SNOMED_HINDFOOT = {
    "system": SYSTEM_SNOMED,
    "code": "76853006",
    "display": "Heel structure"
}

# Forefoot anatomical region is encoded via verified parent Foot structure (56459004) + exact location text
SNOMED_FOREFOOT = SNOMED_FOOT

SNOMED_ISCHEMIA = {
    "system": SYSTEM_SNOMED,
    "code": "840580004",
    "display": "Peripheral arterial disease"
}

SNOMED_NEUROPATHY = {
    "system": SYSTEM_SNOMED,
    "code": "230572002",
    "display": "Neuropathy due to diabetes mellitus"
}

HEAL6_PROBE_TO_BONE = {
    "system": SYSTEM_HEAL6_METRICS,
    "code": "PROBE-TO-BONE-POSITIVE",
    "display": "Ulcer probing to deep tissue / bone (IWGDF SINBAD Depth=1)"
}

# Backwards-compatible alias (replaces misassigned SNOMED 426177001 which meant Sinus bradycardia)
SNOMED_PROBE_TO_BONE = HEAL6_PROBE_TO_BONE
