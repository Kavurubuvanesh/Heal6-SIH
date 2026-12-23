"""
Heal6 Shared Clinical Quality Gate & IWGDF SINBAD Triage Utility
================================================================
Single authoritative source of truth for:
1. Pre-inference photo quality & non-photographic graphic/screenshot rejection.
2. Consistent IWGDF SINBAD scoring, uncalibrated area guardrails, and honest
   separation of visual biofilm signal vs. clinician/patient-reported bacterial infection.
3. Unified risk tiering, urgency categories, and healing time estimates across
   screening submission, clinic intake, physician sign-off, and FHIR/PDF exports.
"""

from __future__ import annotations

from typing import Any, Dict, Tuple
import cv2
import numpy as np


def validate_clinical_photo_quality(bgr_img: np.ndarray) -> None:
    """
    Pre-inference quality and non-photographic graphic/screenshot gate.
    Raises ValueError (HTTP 422) with clear, actionable guidance when unsafe to screen.
    """
    gray_check = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2GRAY)
    # Apply 3x3 Gaussian smoothing before Laplacian so high-ISO sensor noise on blurry
    # out-of-focus photos does not artificially inflate edge sharpness variance.
    denoised_gray = cv2.GaussianBlur(gray_check, (3, 3), 0)
    laplacian_var = float(cv2.Laplacian(denoised_gray, cv2.CV_64F).var())
    mean_luma = float(np.mean(gray_check))
    std_luma = float(np.std(gray_check))

    if mean_luma < 12.0 or mean_luma > 252.0 or std_luma < 7.5:
        raise ValueError(
            "Photo is too dark, overexposed, or blank/uniform to screen safely. Please photograph the foot in bright, even lighting."
        )
    if laplacian_var < 9.0:
        raise ValueError(
            "Photo is too blurry to evaluate safely. Hold the camera steady and tap to focus before capturing."
        )

    # 2D near-zero gradient check catches UI screenshots, vector art, solid walls & compression graphics
    dx = np.abs(np.diff(gray_check.astype(np.int16), axis=1))
    dy = np.abs(np.diff(gray_check.astype(np.int16), axis=0))
    flat_2d = (dx[:-1, :] <= 2) & (dy[:, :-1] <= 2)
    flat_ratio = float(np.mean(flat_2d))
    if flat_ratio > 0.80:
        raise ValueError(
            "Image appears to be a graphic, screenshot, or flat surface rather than a real clinical foot photograph. Please capture a clear photo of the foot."
        )

    # Reject predominantly neon/saturated synthetic non-biological images (e.g. blue/green UI backgrounds)
    small_bgr = cv2.resize(bgr_img, (256, 256), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small_bgr, cv2.COLOR_BGR2HSV)
    b = small_bgr[:, :, 0].astype(np.int16)
    g = small_bgr[:, :, 1].astype(np.int16)
    r = small_bgr[:, :, 2].astype(np.int16)
    sat = hsv[:, :, 1]
    non_bio_saturated = (sat >= 65) & ((b > r + 26) | (g > r + 22))
    if float(np.mean(non_bio_saturated)) > 0.78:
        raise ValueError(
            "Uploaded image appears to be a non-foot object or synthetic graphic rather than a clinical foot photograph. Please retake the photo showing the foot clearly."
        )


def compute_sinbad_and_triage(
    *,
    wound_present: bool,
    is_hindfoot: bool,
    has_ischemia: bool,
    has_neuropathy: bool,
    has_bacterial_override: bool,
    is_deep_clinical: bool,
    area_cm2: float,
    aruco_detected: bool,
    necrotic_pct: float = 0.0,
    slough_pct: float = 0.0,
) -> Dict[str, Any]:
    """
    Computes authoritative IWGDF SINBAD sub-scores and clinical triage tier:
    - SINBAD Bacterial (B=1) follows IWGDF-2023-INF-01: requires documented/reported
      clinical infection signs rather than pure dry necrotic color alone.
      Elevated visual necrotic/slough burden raises a visible biofilm warning instead.
    - SINBAD Area (A=1) and >=5.0 cm2 High-Risk area escalation require a calibrated
      25mm ArUco fiducial marker; without calibration, area estimation is marked uncalibrated
      and avoids blind false escalation from phone distance assumptions.
    """
    biofilm_signal = min(92.0, round((float(necrotic_pct) * 0.85) + (float(slough_pct) * 0.55), 1)) if wound_present else 0.0
    infection_risk_percent = biofilm_signal

    site_pt = 1 if (wound_present and is_hindfoot) else 0
    ischemia_pt = 1 if has_ischemia else 0
    neuropathy_pt = 1 if has_neuropathy else 0
    infection_pt = 1 if has_bacterial_override else 0
    area_pt = 1 if (wound_present and aruco_detected and float(area_cm2) >= 1.0) else 0
    depth_pt = 1 if (wound_present and is_deep_clinical) else 0

    sinbad_score = site_pt + ischemia_pt + neuropathy_pt + infection_pt + area_pt + depth_pt

    calibrated_high_area = bool(aruco_detected and float(area_cm2) >= 5.0)
    is_high_risk = bool(
        (sinbad_score >= 4)
        or (wound_present and (float(necrotic_pct) >= 30.0 or calibrated_high_area))
    )
    is_moderate_risk = (not is_high_risk) and bool((sinbad_score >= 2) or wound_present)

    if is_high_risk:
        risk_level = "High Risk"
        tier_label = "CRITICAL SURGICAL EMERGENCY"
        triage_category = "URGENT_ATTENTION"
        triage_color = "#f43f5e"
        triage_bg = "#fff1f2"
        healing_estimate = "20 - 28 Weeks" if wound_present else "Immediate Vascular / Clinical Assessment"
    elif is_moderate_risk:
        risk_level = "Moderate Risk"
        tier_label = "MODERATE RISK"
        triage_category = "ATTENTION_RECOMMENDED"
        triage_color = "#f59e0b"
        triage_bg = "#fffbeb"
        healing_estimate = "8 - 12 Weeks" if wound_present else "Intact Skin (Elevated Risk)"
    else:
        risk_level = "Low Risk"
        tier_label = "LOW RISK"
        triage_category = "LOW_CONCERN"
        triage_color = "#10b981"
        triage_bg = "#ecfdf5"
        healing_estimate = "3 - 4 Weeks" if wound_present else "Intact Skin (Routine Surveillance)"

    area_uncalibrated_warning = bool(wound_present and not aruco_detected)
    devitalized_tissue_warning = bool(
        wound_present and not has_bacterial_override and (float(necrotic_pct) >= 30.0 or biofilm_signal >= 60.0)
    )
    intact_infection_warning = bool((not wound_present) and has_bacterial_override)

    return {
        "siteScore": site_pt,
        "ischemiaScore": ischemia_pt,
        "neuropathyScore": neuropathy_pt,
        "infectionScore": infection_pt,
        "areaScore": area_pt,
        "depthScore": depth_pt,
        "totalScore": sinbad_score,
        "biofilmSignalPercent": biofilm_signal,
        "infectionRiskPercent": infection_risk_percent,
        "clinicalInfectionReported": bool(has_bacterial_override),
        "riskLevel": risk_level,
        "triageLevel": tier_label,
        "triageCategory": triage_category,
        "triageColor": triage_color,
        "triageBg": triage_bg,
        "healingEstimateWeeks": healing_estimate,
        "isHighRisk": is_high_risk,
        "isModerateRisk": is_moderate_risk,
        "areaUncalibratedWarning": area_uncalibrated_warning,
        "devitalizedTissueWarning": devitalized_tissue_warning,
        "intactInfectionWarning": intact_infection_warning,
    }


def compute_verified_triage_metadata(
    score: int,
    wound_present: bool = True,
    necrotic_pct: float = 0.0,
    area_cm2: float = 0.0,
    aruco_detected: bool = True,
) -> Tuple[str, str, str, str]:
    """
    Shared triage tiering for physician sign-off / verification overrides across CRUD and API layers.
    """
    if score >= 5:
        return (
            "CRITICAL SURGICAL EMERGENCY",
            "#f43f5e",
            "#fff1f2",
            "20 - 28 Weeks" if wound_present else "Immediate Vascular / Clinical Assessment",
        )
    if score >= 4 or (wound_present and (float(necrotic_pct) >= 30.0 or (aruco_detected and float(area_cm2) >= 5.0))):
        return (
            "URGENT SURGICAL TRIAGE",
            "#f43f5e",
            "#fff1f2",
            "12 - 16 Weeks" if wound_present else "Urgent Specialist Assessment",
        )
    if score >= 2 or wound_present:
        return (
            "MODERATE RISK",
            "#f59e0b",
            "#fffbeb",
            "8 - 12 Weeks" if wound_present else "Intact Skin (Elevated Risk)",
        )
    return (
        "LOW RISK",
        "#10b981",
        "#ecfdf5",
        "3 - 4 Weeks" if wound_present else "Intact Skin (Routine Surveillance)",
    )
