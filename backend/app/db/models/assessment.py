import uuid
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import String, Integer, Float, Boolean, Text, JSON, DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.base import Base


class WoundAssessment(Base):
    __tablename__ = "wound_assessments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    patient_id: Mapped[str] = mapped_column(String(64), ForeignKey("patients.id", ondelete="CASCADE"), index=True)
    timestamp: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, default=lambda: datetime.now(timezone.utc), index=True)
    location_label: Mapped[str] = mapped_column(String(128), default="Right Plantar Hindfoot / Heel")

    # Authoritative IWGDF SINBAD 6-Factor Sub-Scores (0 or 1)
    site_score: Mapped[int] = mapped_column(Integer, default=0)
    ischemia_score: Mapped[int] = mapped_column(Integer, default=0)
    neuropathy_score: Mapped[int] = mapped_column(Integer, default=0)
    bacterial_score: Mapped[int] = mapped_column(Integer, default=0)
    area_score: Mapped[int] = mapped_column(Integer, default=0)
    depth_score: Mapped[int] = mapped_column(Integer, default=0)
    sinbad_score: Mapped[int] = mapped_column(Integer, default=0, index=True)

    # Computer Vision & Metrology Telemetry
    wound_area_cm2: Mapped[float] = mapped_column(Float, default=0.0)
    aruco_calibration: Mapped[float] = mapped_column(Float, default=42.0)
    aruco_detected: Mapped[bool] = mapped_column(Boolean, default=True)
    infection_risk_percent: Mapped[float] = mapped_column(Float, default=0.0)
    convnext_confidence: Mapped[float] = mapped_column(Float, default=0.0)

    # 4-Class Sub-Tissue Composition Breakdown
    tissue_granulation_percent: Mapped[float] = mapped_column(Float, default=50.0)
    tissue_slough_percent: Mapped[float] = mapped_column(Float, default=30.0)
    tissue_necrotic_percent: Mapped[float] = mapped_column(Float, default=20.0)

    # Clinical Imagery & Heatmap Overlays
    original_image: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    mask_image: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Prognostics & Directives
    healing_estimate_weeks: Mapped[str] = mapped_column(String(64), default="8 - 12 Weeks")
    triage_level: Mapped[str] = mapped_column(String(64), default="MODERATE RISK")
    triage_color: Mapped[str] = mapped_column(String(32), default="#f59e0b")
    triage_bg: Mapped[str] = mapped_column(String(32), default="#fffbeb")

    # Structured JSON Telemetry
    radar_data: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    trajectory_data: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    action_plan: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)

    # Doctor Verification Flags
    verified_by_doctor: Mapped[bool] = mapped_column(Boolean, default=False)
    doctor_verification_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    final_verified_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Relationships
    patient: Mapped["Patient"] = relationship("Patient", back_populates="assessments", lazy="selectin")
    validation: Mapped[Optional["PhysicianValidation"]] = relationship(
        "PhysicianValidation",
        back_populates="assessment",
        uselist=False,
        cascade="all, delete-orphan",
        lazy="selectin"
    )

    def to_dict(self) -> dict:
        """Converts assessment entity into standard Heal6 clinical telemetry contract."""
        # Read only already-loaded relationships from __dict__ to never trigger sync lazy-load I/O in async sessions
        p = self.__dict__.get("patient")
        val = self.__dict__.get("validation")

        act_plan = self.action_plan if isinstance(self.action_plan, dict) else {}
        vol_metrology = act_plan.get("volumetricMetrology") or {}
        gradcam_telem = act_plan.get("gradcamTelemetry") or {}
        area = float(self.wound_area_cm2 or 0.0)
        is_intact = area <= 0.0

        vol_max = vol_metrology.get("max_depth_mm")
        vol_mean = vol_metrology.get("mean_depth_mm")
        vol_cm3 = vol_metrology.get("wound_volume_cm3")
        default_depth_class = (
            "Intact Epithelium"
            if is_intact
            else ("Probe-to-Bone / Deep Fascia" if self.depth_score == 1 else "Superficial Dermal Ulcer (2D Heuristic)")
        )

        effective_score = self.final_verified_score if (self.verified_by_doctor and self.final_verified_score is not None) else self.sinbad_score

        return {
            "id": p.id if p else "DFU-UNKNOWN",
            "clinicId": (getattr(p, "clinic_id", None) or "default-clinic") if p else "default-clinic",
            "assessmentId": self.id,
            "reportNumber": act_plan.get("reportNumber"),
            "name": p.name if p else "Anonymous",
            "age": (p.age if (p and p.age and p.age > 0) else None),
            "gender": p.gender if p else "Unknown",
            "diabetesType": (p.diabetes_type if (p and p.diabetes_type) else "Not recorded"),
            "hba1c": (p.hba1c if (p and p.hba1c) else "Not recorded"),
            "locationLabel": self.location_label,
            "siteScore": self.site_score,
            "ischemiaScore": self.ischemia_score,
            "neuropathyScore": self.neuropathy_score,
            "bacterialScore": self.bacterial_score,
            "areaScore": self.area_score,
            "depthScore": self.depth_score,
            "calculatedSinbad": effective_score,
            "sinbadScore": effective_score,
            "riskLevel": self.triage_level,
            "woundAreaCm2": self.wound_area_cm2,
            "majorAxisCm": 0.0 if is_intact else float(vol_metrology.get("major_axis_cm") or 0.0),
            "minorAxisCm": 0.0 if is_intact else float(vol_metrology.get("minor_axis_cm") or 0.0),
            "arucoCalibration": self.aruco_calibration,
            "arucoDetected": self.aruco_detected,
            "areaIsUncalibrated": not bool(self.aruco_detected),
            "depthIsHeuristic": True,
            "depthVisualAlert": bool(vol_metrology.get("depth_visual_alert", False)),
            "infectionRiskPercent": self.infection_risk_percent,
            "convnextConfidence": self.convnext_confidence,
            "tissueGranulation": self.tissue_granulation_percent,
            "tissueSlough": self.tissue_slough_percent,
            "tissueNecrotic": self.tissue_necrotic_percent,
            "tissueBreakdown": {
                "intact_epithelium": 100.0 if is_intact else 0.0,
                "granulation": 0.0 if is_intact else self.tissue_granulation_percent,
                "slough": 0.0 if is_intact else self.tissue_slough_percent,
                "necrotic": 0.0 if is_intact else self.tissue_necrotic_percent
            },
            "image": self.original_image,
            "originalImage": self.original_image,
            "maskImage": "" if is_intact else self.mask_image,
            "aiMaskImage": "" if is_intact else self.mask_image,
            "maxDepthMm": 0.0 if is_intact else (float(vol_max) if vol_max is not None else 0.0),
            "meanDepthMm": 0.0 if is_intact else (float(vol_mean) if vol_mean is not None else 0.0),
            "woundVolumeCm3": 0.0 if is_intact else (float(vol_cm3) if vol_cm3 is not None else 0.0),
            "depthClassification": "Intact Epithelium" if is_intact else (vol_metrology.get("depth_classification") or default_depth_class),
            "crossSectionProfile": [] if is_intact else vol_metrology.get("cross_section_profile", []),
            "mesh3d": {} if is_intact else vol_metrology.get("mesh_3d", {}),
            "gradcamOverlay": gradcam_telem.get("overlay", ""),
            "gradcamHeatmap": gradcam_telem.get("heatmap", ""),
            "gradcamHotspot": gradcam_telem.get("hotspot"),
            "gradcamPeakIntensity": gradcam_telem.get("peakIntensity", 0.0),
            "healingEstimateWeeks": self.healing_estimate_weeks,
            "triageLevel": self.triage_level,
            "triageColor": self.triage_color,
            "triageBg": self.triage_bg,
            "radarData": self.radar_data,
            "trajectoryData": self.trajectory_data,
            "actionPlan": self.action_plan,
            "verifiedByDoctor": self.verified_by_doctor,
            "verifiedStatus": "Physician Verified" if self.verified_by_doctor else ("Re-Verification Requested" if (p and p.reverification_requested) else "Pending Review"),
            "doctorVerificationNotes": self.doctor_verification_notes if self.verified_by_doctor else None,
            "finalVerifiedScore": self.final_verified_score if self.verified_by_doctor else None,
            "physicianName": (val.physician_name if val else "Attending Physician") if self.verified_by_doctor else None,
            "reviewStatus": (val.review_status if val else "Reviewed & Prescribed") if self.verified_by_doctor else ("Re-Verification Requested" if (p and p.reverification_requested) else "Awaiting Doctor Review"),
            "prescriptions": (val.prescriptions if (val and val.prescriptions) else []) if self.verified_by_doctor else [],
            "precautions": (val.precautions if (val and val.precautions) else []) if self.verified_by_doctor else [],
            "followUpDate": (val.follow_up_date if val else None) if self.verified_by_doctor else None,
            "callBackDays": (val.call_back_days if val else None) if self.verified_by_doctor else None,
            "verifiedAt": (val.verified_at.isoformat() if (val and val.verified_at) else None) if self.verified_by_doctor else None,
            "isArchived": bool(p.is_archived) if p else False,
            "reverificationRequested": p.reverification_requested if p else False,
            "patientNotes": p.patient_notes if p else None,
            "reverifyNotes": act_plan.get("reverifyNotes") or (p.patient_notes if p else None),
            "reverifyPhotos": act_plan.get("reverifyPhotos") or [],
            "reverifyRequestedAt": act_plan.get("reverifyRequestedAt"),
            "timestamp": self.timestamp.isoformat() if self.timestamp else None
        }