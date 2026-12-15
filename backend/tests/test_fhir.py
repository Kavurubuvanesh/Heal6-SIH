"""
Production Test Suite for Pillar 3: HL7 / FHIR R4 Interoperability.
Validates:
1. Pydantic FHIR R4 Schema compliance.
2. LOINC / SNOMED CT / UCUM standard coding across all Observation entries.
3. Serialization of relational models to FHIR R4 Document Bundle.
4. FastAPI FHIR Endpoints:
   - GET /api/v1/fhir/Patient/{id}
   - GET /api/v1/fhir/DiagnosticReport/{id}
   - GET /api/v1/fhir/Bundle/{id}
   - GET /api/v1/fhir/Bundle/{id}/download
"""
import sys
import os
import asyncio
from httpx import AsyncClient, ASGITransport

# Ensure UTF-8 output on Windows console
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

# Add backend directory to sys.path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

# Ensure isolated test database when executed directly
if "DATABASE_URL" not in os.environ:
    import tempfile as _tf
    _tmp_db = os.path.join(_tf.mkdtemp(prefix="heal6_fhir_test_"), "test.db").replace("\\", "/")
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_tmp_db}"
    os.environ["HEAL6_PATIENT_DB_PATH"] = _tmp_db
    os.environ["HEAL6_FORCE_SQLITE_PATIENT_DB"] = "1"

from app.main import app
from app.core.security import create_access_token
from app.core.database import init_db, AsyncSessionLocal, engine as _fhir_engine
from app.db.patient_db import init_patient_db
from app.crud.crud_patient import get_patient_by_id
from app.api.routes_patients import add_or_update_patient_in_db
from app.crud.crud_assessment import get_patient_latest_assessment
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.db.models.validation import PhysicianValidation
from sqlalchemy import delete, select
from app.fhir.serializer import build_fhir_bundle
from app.fhir.schemas import FHIRBundle
from app.fhir.codes import (
    SYSTEM_LOINC,
    SYSTEM_SNOMED,
    SYSTEM_UCUM,
    LOINC_WOUND_AREA,
    LOINC_SINBAD_SCORE,
    SNOMED_DFU
)

TEST_PATIENT_PAYLOAD = {
    "id": "DFU-TEST-8842",
    "name": "Test Robert Vance",
    "age": 62,
    "gender": "Male",
    "diabetesType": "Type 2 DM (14 yrs)",
    "hba1c": "8.8%",
    "locationLabel": "Right Plantar Hindfoot / Heel",
    "siteScore": 1,
    "ischemiaScore": 1,
    "neuropathyScore": 1,
    "depthScore": 1,
    "calculatedSinbad": 4,
    "woundAreaCm2": 3.45,
    "arucoCalibration": 42.0,
    "arucoDetected": True,
    "infectionRiskPercent": 78.4,
    "convnextConfidence": 89.5,
    "triageLevel": "URGENT CLINICAL TRIAGE",
    "triageColor": "#f43f5e",
    "tissueBreakdown": {"granulation": 45, "slough": 35, "necrotic": 20},
    "healingEstimateWeeks": "12 - 16 Weeks",
    "dateAssessed": "2026-09-18",
    "findings": ["Active ulceration", "ConvNeXt 89.5%"],
    "actionPlan": {"protocol": {}}
}

async def _cleanup_test_patient():
    async with AsyncSessionLocal() as db:
        await db.execute(delete(PhysicianValidation).where(PhysicianValidation.assessment_id.in_(
            select(WoundAssessment.id).where(WoundAssessment.patient_id == "DFU-TEST-8842")
        )))
        await db.execute(delete(WoundAssessment).where(WoundAssessment.patient_id == "DFU-TEST-8842"))
        await db.execute(delete(Patient).where(Patient.id == "DFU-TEST-8842"))
        await db.commit()

async def test_fhir_bundle_serializer():
    """Test standard FHIR Bundle generation from relational models."""
    await init_db()
    async with AsyncSessionLocal() as db:
        await add_or_update_patient_in_db(db, TEST_PATIENT_PAYLOAD)

    try:
        async with AsyncSessionLocal() as db:
            patient = await get_patient_by_id(db, "DFU-TEST-8842")
            assert patient is not None, "Baseline patient DFU-TEST-8842 must exist"

            assessment = await get_patient_latest_assessment(db, "DFU-TEST-8842")
            assert assessment is not None, "Baseline assessment must exist for DFU-TEST-8842"

            # Serialize to FHIR Bundle
            bundle_dict = build_fhir_bundle(patient, assessment)

            # 1. Structural Validation (including mandatory FHIR R4 bdl-9 Bundle.identifier)
            assert bundle_dict["resourceType"] == "Bundle"
            assert bundle_dict["type"] == "document"
            assert bundle_dict.get("identifier", {}).get("value"), "Document Bundle MUST carry Bundle.identifier (bdl-9)"
            assert len(bundle_dict["entry"]) >= 10, f"Expected >=10 entries, got {len(bundle_dict['entry'])}"

            # 2. Schema Validation via Pydantic FHIR Model
            validated_bundle = FHIRBundle(**bundle_dict)
            assert validated_bundle.resourceType == "Bundle"
            assert len(validated_bundle.entry) == len(bundle_dict["entry"])

            # 3. HL7 FHIR R4 Document Bundle Composition, References & Terminology Validation
            full_urls = {e["fullUrl"] for e in bundle_dict["entry"]}
            resource_types = [e["resource"]["resourceType"] for e in bundle_dict["entry"]]
            assert resource_types[0] == "Composition", "FHIR R4 document Bundle entry[0] MUST be Composition"
            assert "DiagnosticReport" in resource_types
            assert "Patient" in resource_types
            assert "Condition" in resource_types
            assert ("Organization" in resource_types or "Practitioner" in resource_types)
            assert resource_types.count("Observation") >= 7
            # Verify all fullUrl entries are valid RFC 4122 urn:uuid URIs
            import uuid as _uuid_mod
            for e in bundle_dict["entry"]:
                assert e["fullUrl"].startswith("urn:uuid:")
                _uuid_mod.UUID(e["fullUrl"].replace("urn:uuid:", ""))

            # Verify ZERO dangling Composition.author or DiagnosticReport.performer references
            comp = bundle_dict["entry"][0]["resource"]
            for auth in comp.get("author", []):
                assert auth["reference"] in full_urls, f"Dangling Composition.author ref: {auth}"

            # Verify verified SNOMED CT codes (371087003 DFU, 76853006 Heel) & Condition.category
            cond = next(e["resource"] for e in bundle_dict["entry"] if e["resource"]["resourceType"] == "Condition")
            assert cond["code"]["coding"][0]["code"] == "371087003"
            assert cond["bodySite"][0]["coding"][0]["code"] == "76853006"
            assert cond.get("category"), "Condition MUST include category"

            # Check LOINC Wound Area, valid UCUM {pixels}/cm (never invalid px/cm), and Observation.category on EVERY Observation
            obs_codes = []
            for e in bundle_dict["entry"]:
                res = e["resource"]
                if res.get("resourceType") == "Observation":
                    assert res.get("category"), f"Observation {res.get('id')} missing category"
                    codings = res.get("code", {}).get("coding", [])
                    for c in codings:
                        obs_codes.append((c.get("system"), c.get("code")))
                    for comp_item in res.get("component", []):
                        vq = comp_item.get("valueQuantity")
                        if vq:
                            assert vq.get("code") != "px/cm", "Invalid UCUM code 'px/cm' must not be emitted"
                            if "pixels" in str(vq.get("unit", "")):
                                assert vq.get("code") == "{pixels}/cm"

            assert (SYSTEM_LOINC, LOINC_WOUND_AREA["code"]) in obs_codes
            assert (SYSTEM_LOINC, LOINC_SINBAD_SCORE["code"]) in obs_codes
    finally:
        await _cleanup_test_patient()

async def test_fhir_endpoints():
    """Test all FastAPI FHIR R4 HTTP endpoints."""
    await init_db()
    init_patient_db()
    async with AsyncSessionLocal() as db:
        await add_or_update_patient_in_db(db, TEST_PATIENT_PAYLOAD)

    try:
        doc_token = create_access_token(
            data={"sub": "dr.sharma@heal6.health", "name": "Dr. Sharma", "role": "Attending Specialist"}
        )
        hdrs = {"Authorization": f"Bearer {doc_token}"}
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Test FHIR Patient Resource
            resp_patient = await client.get("/api/v1/fhir/Patient/DFU-TEST-8842", headers=hdrs)
            assert resp_patient.status_code == 200
            patient_data = resp_patient.json()
            assert patient_data["resourceType"] == "Patient"
            assert patient_data["id"] == "DFU-TEST-8842"
            assert "Robert Vance" in patient_data["name"][0]["text"]

            # 2. Test Standalone FHIR DiagnosticReport Resource (ZERO dangling urn:uuid pointers!)
            resp_report = await client.get("/api/v1/fhir/DiagnosticReport/DFU-TEST-8842", headers=hdrs)
            assert resp_report.status_code == 200
            report_data = resp_report.json()
            assert report_data["resourceType"] == "DiagnosticReport"
            assert report_data["code"]["coding"][0]["code"] == "39135-9"
            assert "SINBAD Score" in report_data["conclusion"]
            assert report_data["subject"]["reference"] == "Patient/DFU-TEST-8842"
            assert "urn:uuid:" not in str(report_data), "Standalone DiagnosticReport must not leak dangling urn:uuid refs"
            contained_ids = {f"#{c['id']}" for c in report_data.get("contained", [])}
            for r in report_data.get("result", []):
                assert r["reference"] in contained_ids
            for p in report_data.get("performer", []):
                assert p["reference"] in contained_ids

            # 3. Verify physician sign-off emits Practitioner, MedicationRequest & CarePlan inside Bundle
            from app.crud.crud_assessment import verify_patient_assessment
            async with AsyncSessionLocal() as db:
                await verify_patient_assessment(
                    db,
                    patient_id="DFU-TEST-8842",
                    final_score=5,
                    doctor_notes="Sharp debridement and offloading walker prescribed.",
                    physician_name="Dr. Ananya Sharma, MD",
                    prescriptions=["Amoxicillin-Clavulanate 625mg PO TID x 10d", "Hydrofiber Silver Dressing q48h"],
                    precautions=["Strict non-weight bearing on right heel"],
                    follow_up_date="2026-10-05",
                )
                await db.commit()

            # 4. Test Full FHIR Bundle Endpoint (post-verification)
            resp_bundle = await client.get("/api/v1/fhir/Bundle/DFU-TEST-8842", headers=hdrs)
            assert resp_bundle.status_code == 200
            assert resp_bundle.headers["content-type"].startswith("application/fhir+json")
            bundle_data = resp_bundle.json()
            assert bundle_data["resourceType"] == "Bundle"
            assert bundle_data["type"] == "document"
            assert bundle_data.get("identifier", {}).get("value")
            assert bundle_data["entry"][0]["resource"]["resourceType"] == "Composition"
            b_types = [e["resource"]["resourceType"] for e in bundle_data["entry"]]
            assert "Practitioner" in b_types
            assert b_types.count("MedicationRequest") == 2
            assert "CarePlan" in b_types
            # Ensure no dangling Practitioner/HEAL6-ATTENDING anywhere
            assert "Practitioner/HEAL6-ATTENDING" not in str(bundle_data)

            # 5. Test FHIR Bundle Download Endpoint
            resp_dl = await client.get("/api/v1/fhir/Bundle/DFU-TEST-8842/download", headers=hdrs)
            assert resp_dl.status_code == 200
            assert "attachment" in resp_dl.headers.get("content-disposition", "")
    finally:
        await _cleanup_test_patient()


if __name__ == "__main__":
    async def _run_all():
        try:
            print("================================================================")
            print("🔬 RUNNING HEAL6 HL7 / FHIR R4 INTEROPERABILITY TEST SUITE")
            print("================================================================")
            await test_fhir_bundle_serializer()
            await test_fhir_endpoints()
            print("================================================================")
            print("🎉 ALL HL7 / FHIR R4 TESTS PASSED PERFECTLY!")
            print("================================================================")
        finally:
            await _fhir_engine.dispose()
    asyncio.run(_run_all())
