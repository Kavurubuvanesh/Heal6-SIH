"""
Heal6 Clinical Authenticity Engine
====================================
Purpose: Veto false-positive ulcer detections caused by rough/dry/dusty skin,
         bare feet, background clutter, and poor lighting artefacts.
"""

from __future__ import annotations
import logging
from typing import Tuple, Dict, Any
import cv2
import numpy as np

logger = logging.getLogger(__name__)

# Resolution-normalized rejection thresholds (canonical 512x512 coordinate space, CIE L* [0, 100])
CANONICAL_DIM          = 512
MIN_WOUND_PIXELS_512   = 110    # ~0.04% of canonical 512x512 frame (resolution-invariant across 480p to 48MP!)
MAX_FRAGMENTATION      = 8
MIN_EDGE_ENERGY        = 0.010
NECROTIC_MAX_L_STAR    = 78.0   # True CIE L* scale is 0..100
MIN_COHERENT_BLOB_FRAC = 0.45


def _normalize_mask_512(mask_array) -> np.ndarray:
    binary = (np.asarray(mask_array) > 0).astype(np.uint8)
    if binary.shape[:2] != (CANONICAL_DIM, CANONICAL_DIM):
        binary = cv2.resize(binary, (CANONICAL_DIM, CANONICAL_DIM), interpolation=cv2.INTER_NEAREST)
    return binary


def _spatial_cohesion_gate(mask_pixels: int, tissue_breakdown: Dict[str, float], mask_array=None) -> Tuple[bool, str]:
    if mask_array is not None:
        norm_bin = _normalize_mask_512(mask_array)
        norm_px = int(np.sum(norm_bin > 0))
        if norm_px < MIN_WOUND_PIXELS_512:
            return False, (
                f"Mask too small ({norm_px} canonical px < {MIN_WOUND_PIXELS_512} px minimum) -- "
                "likely surface noise/artefact, not an ulcer."
            )
        return True, "ok"
    if mask_pixels < MIN_WOUND_PIXELS_512:
        return False, (
            f"Mask too small ({mask_pixels} px < {MIN_WOUND_PIXELS_512} px minimum) -- "
            "likely surface noise/artefact, not an ulcer."
        )
    return True, "ok"


def _fragmentation_gate(mask_array=None) -> Tuple[bool, str]:
    if mask_array is None:
        return True, "skipped (no mask array)"
    try:
        # Evaluate connected components at canonical 512x512 so 12MP real ulcers aren't falsely vetoed by edge specks
        binary = _normalize_mask_512(mask_array)
        num_labels, _, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
        if num_labels <= 1:
            return False, "No connected wound blobs found in segmentation mask."
        raw_areas = stats[1:, cv2.CC_STAT_AREA]
        # Ignore tiny <16 px canonical boundary specks
        significant_areas = raw_areas[raw_areas >= 16]
        if len(significant_areas) == 0:
            significant_areas = raw_areas
        n_blobs = int(len(significant_areas))
        if n_blobs > MAX_FRAGMENTATION:
            return False, (
                f"Wound mask fragmented into {n_blobs} disconnected clusters (>{MAX_FRAGMENTATION}) -- "
                "typical of rough/dry skin texture."
            )
        sorted_areas = np.sort(significant_areas)[::-1]
        total_sig_area = max(1.0, float(np.sum(sorted_areas)))
        largest_frac = float(sorted_areas[0]) / total_sig_area
        if largest_frac < MIN_COHERENT_BLOB_FRAC:
            # Allow multi-ulcer diabetic feet (2-4 distinct substantial ulcers covering >=75% of mask area)
            coherent_lesions = sorted_areas[sorted_areas >= 180]
            top3_frac = float(np.sum(sorted_areas[:3])) / total_sig_area
            is_valid_multi_ulcer = (2 <= len(coherent_lesions) <= 4) and (top3_frac >= 0.75)
            if not is_valid_multi_ulcer:
                return False, (
                    f"Largest blob only {largest_frac:.1%} of mask area across {n_blobs} fragments -- "
                    "scattered texture, not a coherent single or multi-lesion ulcer."
                )
    except Exception as e:
        logger.debug(f"Fragmentation gate skipped: {e}")
    return True, "ok"


def _necrotic_sanity_gate(open_cv_bgr, tissue_breakdown: Dict[str, float], mask_array=None, class_map=None) -> Tuple[bool, str]:
    necrotic_pct = float(tissue_breakdown.get('necrotic', 0.0))
    if necrotic_pct < 25.0 or open_cv_bgr is None:
        return True, "ok"
    try:
        lab = cv2.cvtColor(open_cv_bgr, cv2.COLOR_BGR2Lab).astype(np.float32)
        L_channel = lab[:, :, 0] / 2.55  # True [0, 100] CIE L*

        # Prefer inspecting Class 3 (necrotic) pixels specifically so bright slough doesn't dilute true focal eschar
        if class_map is not None and class_map.shape[:2] == L_channel.shape[:2] and int(np.sum(class_map == 3)) >= 10:
            nec_vals = L_channel[class_map == 3]
            nec_l_star = float(np.percentile(nec_vals, 25))
            if nec_l_star > NECROTIC_MAX_L_STAR:
                return False, (
                    f"Necrotic region too bright (25th-pct L*={nec_l_star:.1f} > {NECROTIC_MAX_L_STAR}) "
                    "for necrotic eschar -- likely bright skin mis-classified."
                )
            return True, "ok"

        if mask_array is not None and mask_array.shape[:2] == L_channel.shape[:2] and np.any(mask_array > 0):
            mean_l_star = float(np.mean(L_channel[mask_array > 0]))
        else:
            mean_l_star = float(np.mean(L_channel))

        if mean_l_star > NECROTIC_MAX_L_STAR:
            return False, (
                f"Wound ROI too bright (L*={mean_l_star:.1f} > {NECROTIC_MAX_L_STAR}) "
                "for necrotic label -- likely bright dry skin mis-classified."
            )
    except Exception as e:
        logger.debug(f"Necrotic sanity gate skipped: {e}")
    return True, "ok"


def _periwound_skin_gamut_gate(open_cv_bgr, mask_array=None) -> Tuple[bool, str]:
    """
    Fitzpatrick I-VI inclusive check: rejects obvious non-biological backgrounds
    (saturated blue/cyan/green objects, screens, grass) in the periwound ring while
    preserving neutral sterile gauze and cool-lit dark skin tones.
    """
    if open_cv_bgr is None:
        return True, "skipped"
    try:
        bgr_512 = cv2.resize(open_cv_bgr, (CANONICAL_DIM, CANONICAL_DIM), interpolation=cv2.INTER_AREA)
        hsv_512 = cv2.cvtColor(bgr_512, cv2.COLOR_BGR2HSV)
        if mask_array is not None and np.any(mask_array > 0):
            bin_512 = _normalize_mask_512(mask_array)
            dilated = cv2.dilate(bin_512, np.ones((31, 31), np.uint8), iterations=1)
            ring = cv2.bitwise_xor(dilated, bin_512)
            mask_ring = ring > 0
            sample = bgr_512[mask_ring] if np.any(mask_ring) else bgr_512.reshape(-1, 3)
            sample_sat = hsv_512[:, :, 1][mask_ring] if np.any(mask_ring) else hsv_512[:, :, 1].reshape(-1)
        else:
            sample = bgr_512.reshape(-1, 3)
            sample_sat = hsv_512[:, :, 1].reshape(-1)

        if len(sample) < 30:
            return True, "ok"
        b = sample[:, 0].astype(np.int16)
        g = sample[:, 1].astype(np.int16)
        r = sample[:, 2].astype(np.int16)
        # Only flag genuinely saturated non-skin hues (avoids vetoing dark cool-lit skin or white gauze)
        non_skin_frac = float(np.mean((sample_sat >= 45) & ((b > r + 22) | (g > r + 18))))
        if non_skin_frac > 0.75:
            return False, (
                f"Periwound background ({non_skin_frac:.0%} non-skin chromaticity) does not match "
                "biological skin tones -- likely a non-foot object or synthetic surface."
            )
    except Exception as e:
        logger.debug(f"Skin gamut gate skipped: {e}")
    return True, "ok"


def _edge_energy_gate(open_cv_bgr, mask_pixels: int, mask_array=None) -> Tuple[bool, str]:
    if open_cv_bgr is None or mask_pixels == 0:
        return True, "skipped"
    try:
        bgr_512 = cv2.resize(open_cv_bgr, (CANONICAL_DIM, CANONICAL_DIM), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(bgr_512, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
        sobel_x = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
        sobel_y = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
        edge_mag = np.sqrt(sobel_x ** 2 + sobel_y ** 2)
        if mask_array is not None and np.any(mask_array > 0):
            norm_mask = _normalize_mask_512(mask_array)
            kernel = np.ones((11, 11), np.uint8)
            dilated = cv2.dilate(norm_mask, kernel, iterations=1)
            edge_energy_ratio = float(np.mean(edge_mag[dilated > 0]))
        else:
            edge_energy_ratio = float(np.mean(edge_mag))
        if edge_energy_ratio < MIN_EDGE_ENERGY:
            return False, (
                f"Edge energy too low ({edge_energy_ratio:.4f} < {MIN_EDGE_ENERGY}) -- "
                "no distinct wound crater boundary."
            )
    except Exception as e:
        logger.debug(f"Edge energy gate skipped: {e}")
    return True, "ok"


def verify_ulcer_authenticity(
    seg: Dict[str, Any],
    convnext_is_ulcer: bool,
    open_cv_bgr=None,
    mask_array=None,
    has_ulcer_clinical_override: bool = False,
    class_map=None,
) -> Tuple[bool, str]:
    mask_pixels = int(seg.get('mask_pixel_count', 0))
    tissue_breakdown = seg.get('tissue_breakdown', {})
    effective_mask = mask_array if mask_array is not None else seg.get('raw_mask_np')
    effective_class_map = class_map if class_map is not None else seg.get('pred_classes_full_np')

    # Never allow an unverified checkbox override to bypass physical/biological morphology gates
    ok, reason = _spatial_cohesion_gate(mask_pixels, tissue_breakdown, effective_mask)
    if not ok:
        return False, reason

    ok, reason = _periwound_skin_gamut_gate(open_cv_bgr, effective_mask)
    if not ok:
        return False, reason

    ok, reason = _fragmentation_gate(effective_mask)
    if not ok:
        return False, reason

    ok, reason = _necrotic_sanity_gate(open_cv_bgr, tissue_breakdown, effective_mask, effective_class_map)
    if not ok:
        return False, reason

    ok, reason = _edge_energy_gate(open_cv_bgr, mask_pixels, effective_mask)
    if not ok:
        return False, reason

    if not convnext_is_ulcer:
        canonical_px = (
            int(np.sum(_normalize_mask_512(effective_mask) > 0))
            if effective_mask is not None
            else mask_pixels
        )
        if has_ulcer_clinical_override and canonical_px >= MIN_WOUND_PIXELS_512:
            return True, "clinician_override_morphology_verified"
        return False, (
            "ConvNeXt classifier predicts Normal (Healthy skin). "
            "UNet++ segmentation overridden -- no active ulcer."
        )

    return True, "authentic"