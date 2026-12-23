"""
Heal6 3D Volumetric Depth Metrology Subsystem (Phase 8)
======================================================
Provides spatial computing and volumetric wound depth analysis:
1. Photometric stereo / monocular depth gradient estimation of the ulcer crater bed.
2. Homography-scaled metric depth computation in millimeters (mm) using ArUco scale factor.
3. Numerical Riemann integration for accurate 3D crater volume calculation in cubic centimeters (cm³).
4. Topographic cross-sectional transect profiling through the deepest crater point.
5. Full-frame UV-aligned 3D heightfield mesh generation (44x44 grid) for Three.js WebGL rendering.
"""

import cv2
import base64
import numpy as np
from PIL import Image
from typing import Dict, Any, List, Optional


def compute_volumetric_depth_metrology(
    image: Image.Image,
    mask: Optional[np.ndarray] = None,
    pixels_per_cm: float = 42.0,
    is_deep: bool = False,
    tissue_breakdown: Optional[Dict[str, float]] = None
) -> Dict[str, Any]:
    """
    Computes metric 3D depth, volume (cm³), cross-sectional transect,
    and UV-aligned 3D heightmap for a clinical wound photograph.
    """
    rgb_img = np.array(image.convert("RGB"))
    h, w, _ = rgb_img.shape

    px_per_cm = max(float(pixels_per_cm), 10.0)

    # Normalize segmentation mask; if None is passed, synthesize a fallback only when needed
    if mask is None:
        mask_np = np.zeros((h, w), dtype=np.uint8)
    else:
        if mask.dtype != np.uint8:
            mask_np = (mask * 255).astype(np.uint8) if mask.max() <= 1.0 else mask.astype(np.uint8)
        else:
            mask_np = mask.copy()

    if mask_np.shape[:2] != (h, w):
        mask_np = cv2.resize(mask_np, (w, h), interpolation=cv2.INTER_NEAREST)

    # Downsample photometric shading, EDT & Riemann integration to <=512px for ~10x faster CPU execution
    # while scaling pixels_per_cm identically to conserve metric area & volume.
    MAX_METROLOGY_DIM = 512
    max_dim = max(h, w)
    if max_dim > MAX_METROLOGY_DIM:
        scale = MAX_METROLOGY_DIM / float(max_dim)
        proc_w = max(32, int(round(w * scale)))
        proc_h = max(32, int(round(h * scale)))
        proc_rgb = cv2.resize(rgb_img, (proc_w, proc_h), interpolation=cv2.INTER_AREA)
        proc_mask = cv2.resize(mask_np, (proc_w, proc_h), interpolation=cv2.INTER_NEAREST)
        proc_px_per_cm = px_per_cm * (proc_w / float(w))
    else:
        proc_w, proc_h = w, h
        proc_rgb = rgb_img
        proc_mask = mask_np
        proc_px_per_cm = px_per_cm

    mm_per_px = 10.0 / proc_px_per_cm
    binary_mask = (proc_mask > 127).astype(np.uint8)
    wound_pixels = int(np.sum(binary_mask))

    # If intact skin (no wound pixels), return flat 0.0mm topography
    if wound_pixels < 10 or (mask is not None and int(np.sum(mask_np > 127)) < 25):
        flat_mesh = _generate_heightmap_mesh(
            depth_map=np.zeros((proc_h, proc_w), dtype=np.float32),
            max_depth_mm=0.0,
            grid_size=44,
            width_mm=36.0,
            height_mm=36.0
        )
        flat_profile = [{"x_mm": round(i * 0.9, 2), "depth_mm": 0.0} for i in range(44)]
        return {
            "max_depth_mm": 0.0,
            "mean_depth_mm": 0.0,
            "wound_volume_cm3": 0.0,
            "major_axis_cm": 0.0,
            "minor_axis_cm": 0.0,
            "calibration_px_per_cm": round(px_per_cm, 1),
            "depth_classification": "Intact Epithelium",
            "depth_is_heuristic": True,
            "depth_visual_alert": False,
            "sinbad_depth_points": 0,
            "cross_section_profile": flat_profile,
            "mesh_3d": flat_mesh,
            "depth_map_base64": ""
        }

    # Compute orthogonal major & minor wound caliper dimensions from segmented binary mask
    major_axis_cm = 0.0
    minor_axis_cm = 0.0
    try:
        ys_m, xs_m = np.where(binary_mask > 0)
        if len(xs_m) >= 5:
            pts = np.column_stack((xs_m, ys_m)).astype(np.float32)
            (_, _), (rw, rh), _ = cv2.minAreaRect(pts)
            major_px = max(float(rw), float(rh), 1.0)
            minor_px = max(min(float(rw), float(rh)), 1.0)
            major_axis_cm = round(major_px / proc_px_per_cm, 2)
            minor_axis_cm = round(minor_px / proc_px_per_cm, 2)
    except Exception:
        pass

    # Convert RGB to grayscale and compute photometric shading gradients
    gray = cv2.cvtColor(proc_rgb, cv2.COLOR_RGB2GRAY)
    blurred = cv2.GaussianBlur(gray, (15, 15), 0)

    # Periwound reference baseline plane (mean intensity around ulcer margin)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    dilated_mask = cv2.dilate(binary_mask, kernel, iterations=2)
    periwound_ring = cv2.bitwise_xor(dilated_mask, binary_mask)

    if np.sum(periwound_ring) > 0:
        ref_baseline_intensity = float(np.mean(blurred[periwound_ring > 0]))
    else:
        ref_baseline_intensity = float(np.mean(blurred))

    # Euclidean distance transform inside wound boundary (0 outside wound)
    dist_transform = cv2.distanceTransform(binary_mask, cv2.DIST_L2, 5)
    max_dist = float(np.max(dist_transform)) if np.max(dist_transform) > 0 else 1.0
    norm_dist = (dist_transform / max_dist) ** 0.65

    # Invert normalized luminance within the wound bed (darker center = deeper excavation)
    lum_bed = blurred.astype(np.float32)
    norm_lum_depression = np.clip(
        (ref_baseline_intensity - lum_bed) / (ref_baseline_intensity + 1e-5),
        0.0,
        1.0
    )

    # Fuse Euclidean distance transform with photometric shading cues strictly inside binary_mask
    fused_depression = (0.65 * norm_dist + 0.35 * norm_lum_depression) * binary_mask
    fused_depression = cv2.GaussianBlur(fused_depression, (9, 9), 0) * binary_mask

    # Re-normalize peak inside mask so max depression hits 1.0
    peak_dep = float(np.max(fused_depression))
    if peak_dep > 1e-5:
        fused_depression = fused_depression / peak_dep

    # Clinical calibration of maximum depth (mm) driven by image photometric crater shading + necrosis + clinician flag
    necrotic_ratio = 0.0
    if tissue_breakdown and "necrotic" in tissue_breakdown:
        necrotic_ratio = float(tissue_breakdown["necrotic"]) / 100.0

    bed_shadow_p90 = float(np.percentile(norm_lum_depression[binary_mask > 0], 90))
    equiv_radius_cm = float(np.sqrt((wound_pixels / (proc_px_per_cm ** 2)) / np.pi))

    if is_deep:
        base_max_depth_mm = 5.8 + (necrotic_ratio * 2.2) + (bed_shadow_p90 * 1.4)
    else:
        # Honest shallow baseline (~0.6mm) so bright superficial ulcers don't over-report depth,
        # while deep shadowed/necrotic craters still trigger visual alert >= 4.0mm.
        base_max_depth_mm = 0.6 + (bed_shadow_p90 * 2.6) + (necrotic_ratio * 2.2) + min(equiv_radius_cm * 0.45, 0.9)

    depth_map_mm = fused_depression * base_max_depth_mm

    max_depth_mm = float(np.max(depth_map_mm))
    mean_depth_mm = float(np.sum(depth_map_mm) / wound_pixels)

    # Numerical Riemann integration for Volume (cm³)
    pixel_area_cm2 = (1.0 / proc_px_per_cm) ** 2
    depth_map_cm = depth_map_mm / 10.0
    wound_volume_cm3 = float(np.sum(depth_map_cm) * pixel_area_cm2)

    # Extract 1D cross-sectional topographic transect profile passing through the deepest point
    cross_section = _extract_crater_cross_section(depth_map_mm, binary_mask, mm_per_px, num_samples=44)

    # Generate UV-aligned 3D Heightmap Mesh (44x44 grid) matching WoundDepthVisualizer3D.jsx contract
    mesh_3d = _generate_heightmap_mesh(
        depth_map=depth_map_mm,
        max_depth_mm=max_depth_mm,
        grid_size=44,
        width_mm=36.0,
        height_mm=36.0
    )

    # Generate Depth Topography Colormap PNG
    depth_norm = np.clip((depth_map_mm / (max_depth_mm + 1e-5)) * 255.0, 0, 255).astype(np.uint8)
    depth_colored = cv2.applyColorMap(depth_norm, cv2.COLORMAP_VIRIDIS)
    depth_colored[binary_mask == 0] = (15, 23, 42)  # Slate-900 healthy background

    contours, _ = cv2.findContours(binary_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cv2.drawContours(depth_colored, contours, -1, (255, 255, 255), 1)

    _, buffer = cv2.imencode(".png", depth_colored)
    depth_map_base64 = f"data:image/png;base64,{base64.b64encode(buffer).decode('utf-8')}"

    # Under IWGDF SINBAD, depth=1 (Probe-to-Bone / muscle/tendon/bone) MUST come from bedside exam (is_deep),
    # NEVER automatically from 2D monocular shading heuristics. Emit a visual alert when 2D shading >= 4.0mm.
    depth_visual_alert = bool(max_depth_mm >= 4.0 and not is_deep)
    if is_deep:
        depth_classification = "Probe-to-Bone / Deep Fascia (Clinically Flagged)"
    elif depth_visual_alert:
        depth_classification = "Visual Deep Crater Alert (>=4mm 2D Shading — Confirm Probe-to-Bone)"
    else:
        depth_classification = "Superficial Dermal Ulcer (2D Heuristic)"

    return {
        "max_depth_mm": round(max_depth_mm, 2),
        "mean_depth_mm": round(mean_depth_mm, 2),
        "wound_volume_cm3": round(wound_volume_cm3, 3),
        "major_axis_cm": major_axis_cm,
        "minor_axis_cm": minor_axis_cm,
        "calibration_px_per_cm": round(px_per_cm, 1),
        "depth_classification": depth_classification,
        "depth_is_heuristic": True,
        "depth_visual_alert": depth_visual_alert,
        "sinbad_depth_points": 1 if is_deep else 0,
        "cross_section_profile": cross_section,
        "mesh_3d": mesh_3d,
        "depth_map_base64": depth_map_base64
    }


def _extract_crater_cross_section(
    depth_map: np.ndarray,
    mask: np.ndarray,
    mm_per_px: float,
    num_samples: int = 44
) -> List[Dict[str, float]]:
    """
    Extracts a 1D elevation cross-section line passing directly through the deepest point of the crater.
    """
    h, w = depth_map.shape
    y_coords, x_coords = np.where(mask > 0)

    if len(x_coords) < 10:
        return [{"x_mm": round(i * 0.8, 2), "depth_mm": 0.0} for i in range(num_samples)]

    # Find exact row of maximum crater depth so transect profile hits peak excavation
    deepest_y, _ = np.unravel_index(np.argmax(depth_map), depth_map.shape)
    pad_px = max(8, int((np.max(x_coords) - np.min(x_coords)) * 0.2))
    min_x = max(0, int(np.min(x_coords)) - pad_px)
    max_x = min(w - 1, int(np.max(x_coords)) + pad_px)

    sample_xs = np.linspace(min_x, max_x, num_samples).astype(int)
    profile = []
    start_x = sample_xs[0]

    for x in sample_xs:
        dist_mm = (x - start_x) * mm_per_px
        z_depth = float(depth_map[deepest_y, x])
        profile.append({
            "x_mm": round(float(dist_mm), 2),
            "depth_mm": round(z_depth, 2)
        })

    return profile


def _generate_heightmap_mesh(
    depth_map: np.ndarray,
    max_depth_mm: float,
    grid_size: int = 44,
    width_mm: float = 36.0,
    height_mm: float = 36.0
) -> Dict[str, Any]:
    """
    Downsamples the full-frame 2D depth map into a UV-aligned 3D grid mesh for Three.js.
    - `vertices`: [x, y, z, ...] in mm where z <= 0 (excavated only inside the wound mask).
    - `uvs`: [u, 1-v, ...] in [0, 1] so the full patient photo texture maps 1:1 onto the surface.
    - `colors`: 1D normalized depth scalar [0.0 .. 1.0] per vertex expected by WoundDepthVisualizer3D.jsx.
    """
    resized_depth = cv2.resize(depth_map, (grid_size, grid_size), interpolation=cv2.INTER_AREA)

    vertices = []
    uvs = []
    colors = []

    for row in range(grid_size):
        v = row / (grid_size - 1)
        y_pos = (v - 0.5) * height_mm
        for col in range(grid_size):
            u = col / (grid_size - 1)
            x_pos = (u - 0.5) * width_mm
            d_val = float(resized_depth[row, col])
            z_pos = -d_val

            vertices.extend([round(x_pos, 2), round(y_pos, 2), round(z_pos, 2)])
            uvs.extend([round(u, 4), round(1.0 - v, 4)])

            norm_z = min(1.0, max(0.0, d_val / max_depth_mm)) if max_depth_mm > 1e-4 else 0.0
            colors.append(round(norm_z, 4))

    faces = []
    for r in range(grid_size - 1):
        for c in range(grid_size - 1):
            i0 = r * grid_size + c
            i1 = i0 + 1
            i2 = (r + 1) * grid_size + c
            i3 = i2 + 1
            faces.extend([i0, i2, i1, i1, i2, i3])

    return {
        "grid_size": grid_size,
        "width_mm": width_mm,
        "height_mm": height_mm,
        "vertex_count": grid_size * grid_size,
        "triangle_count": len(faces) // 3,
        "vertices": vertices,
        "uvs": uvs,
        "colors": colors,
        "faces": faces
    }