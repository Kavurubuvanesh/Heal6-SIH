from typing import List, Optional, Any, Dict
from pydantic import BaseModel, Field

class FHIRCoding(BaseModel):
    system: str
    code: str
    display: Optional[str] = None

class FHIRCodeableConcept(BaseModel):
    coding: Optional[List[FHIRCoding]] = None
    text: Optional[str] = None

class FHIRQuantity(BaseModel):
    value: float
    unit: str
    system: str = "http://unitsofmeasure.org"
    code: str

class FHIRReference(BaseModel):
    reference: str
    display: Optional[str] = None

class FHIRAttachment(BaseModel):
    contentType: str
    data: Optional[str] = None
    title: Optional[str] = None

class FHIRObservationComponent(BaseModel):
    code: FHIRCodeableConcept
    valueInteger: Optional[int] = None
    valueQuantity: Optional[FHIRQuantity] = None
    valueString: Optional[str] = None

class FHIRObservation(BaseModel):
    resourceType: str = "Observation"
    id: str
    status: str = "final"
    category: Optional[List[FHIRCodeableConcept]] = None
    code: FHIRCodeableConcept
    subject: FHIRReference
    effectiveDateTime: Optional[str] = None
    issued: Optional[str] = None
    valueQuantity: Optional[FHIRQuantity] = None
    valueInteger: Optional[int] = None
    valueString: Optional[str] = None
    note: Optional[List[Dict[str, Any]]] = None
    component: Optional[List[FHIRObservationComponent]] = None


class FHIRCondition(BaseModel):
    resourceType: str = "Condition"
    id: str
    clinicalStatus: FHIRCodeableConcept
    verificationStatus: FHIRCodeableConcept
    category: Optional[List[FHIRCodeableConcept]] = None
    code: FHIRCodeableConcept
    bodySite: Optional[List[FHIRCodeableConcept]] = None
    subject: FHIRReference
    recordedDate: Optional[str] = None


class FHIRPatient(BaseModel):
    resourceType: str = "Patient"
    id: str
    identifier: List[Dict[str, Any]]
    active: bool = True
    name: List[Dict[str, Any]]
    gender: str
    extension: Optional[List[Dict[str, Any]]] = None


class FHIRDiagnosticReport(BaseModel):
    resourceType: str = "DiagnosticReport"
    id: str
    status: str = "final"
    category: Optional[List[FHIRCodeableConcept]] = None
    code: FHIRCodeableConcept
    subject: FHIRReference
    effectiveDateTime: str
    issued: str
    performer: Optional[List[FHIRReference]] = None
    result: List[FHIRReference]
    presentedForm: Optional[List[FHIRAttachment]] = None
    conclusion: Optional[str] = None
    contained: Optional[List[Dict[str, Any]]] = None


class FHIRComposition(BaseModel):
    resourceType: str = "Composition"
    id: str
    status: str = "preliminary"
    text: Optional[Dict[str, Any]] = None
    type: FHIRCodeableConcept
    subject: FHIRReference
    date: str
    author: Optional[List[FHIRReference]] = None
    title: str
    section: List[Dict[str, Any]]

class FHIRBundleEntry(BaseModel):
    fullUrl: str
    resource: Dict[str, Any]

class FHIRBundle(BaseModel):
    resourceType: str = "Bundle"
    id: str
    identifier: Optional[Dict[str, Any]] = None
    type: str = "document"
    timestamp: str
    entry: List[FHIRBundleEntry]
