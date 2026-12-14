import os
import cv2
import numpy as np
from typing import Tuple, Optional, Union

# Standard dictionary for clinical markers
DEFAULT_ARUCO_DICT = cv2.aruco.DICT_4X4_50
# Official Heal6 fiducial physical size: 25mm = 2.5cm square
DEFAULT_MARKER_SIZE_CM = 2.5


def get_detector(dictionary_id: int = DEFAULT_ARUCO_DICT) -> cv2.aruco.ArucoDetector:
    """Initializes and returns the ArUco detector object tuned for varying clinical lighting."""
    aruco_dict = cv2.aruco.getPredefinedDictionary(dictionary_id)
    detector_params = cv2.aruco.DetectorParameters()

    detector_params.adaptiveThreshWinSizeMin = 3
    detector_params.adaptiveThreshWinSizeMax = 35
    detector_params.adaptiveThreshWinSizeStep = 8
    detector_params.minMarkerPerimeterRate = 0.02
    detector_params.polygonalApproxAccuracyRate = 0.05

    return cv2.aruco.ArucoDetector(aruco_dict, detector_params)


def detect_marker_and_calculate_ratio(
    image_input: Union[str, np.ndarray],
    marker_real_size_cm: float = DEFAULT_MARKER_SIZE_CM,
    dictionary_id: int = DEFAULT_ARUCO_DICT
) -> Tuple[Optional[float], Optional[np.ndarray], Optional[dict]]:
    """
    Detects a 25mm (2.5 cm) ArUco marker in the image and calculates the pixels-per-centimeter ratio.
    Includes CLAHE contrast normalization fallback for dim/glare smartphone captures.
    """
    if isinstance(image_input, str):
        image = cv2.imread(image_input)
        if image is None:
            raise FileNotFoundError(f"Could not load image from path: {image_input}")
    elif isinstance(image_input, np.ndarray):
        image = image_input.copy()
    else:
        raise TypeError("image_input must be a file path string or a numpy ndarray")

    if len(image.shape) == 3 and image.shape[2] == 4:
        image = cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)
    if len(image.shape) == 3:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    else:
        gray = image

    detector = get_detector(dictionary_id)
    corners, ids, _ = detector.detectMarkers(gray)

    # Fallback: If glare or shadow prevented detection, apply CLAHE local contrast enhancement
    if corners is None or len(corners) == 0 or ids is None or len(ids) == 0:
        clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8))
        enhanced_gray = clahe.apply(gray)
        corners, ids, _ = detector.detectMarkers(enhanced_gray)

    if corners is None or len(corners) == 0 or ids is None or len(ids) == 0:
        return None, None, None

    # Validate candidate markers rigorously to eliminate phantom ArUco detections (e.g. fabric/tiles/logos)
    img_h, img_w = gray.shape[:2]
    min_img_dim = float(min(img_h, img_w))
    valid_candidates = []
    for idx, c in enumerate(corners):
        pts = np.squeeze(c).reshape(4, 2)
        edges = [
            float(np.linalg.norm(pts[1] - pts[0])),
            float(np.linalg.norm(pts[2] - pts[1])),
            float(np.linalg.norm(pts[3] - pts[2])),
            float(np.linalg.norm(pts[0] - pts[3])),
        ]
        min_edge, max_edge = min(edges), max(edges)
        if min_edge < 18.0 or max_edge > min_img_dim * 0.45:
            continue
        if (min_edge / max(max_edge, 1e-5)) < 0.72:
            continue
        diag1 = float(np.linalg.norm(pts[2] - pts[0]))
        diag2 = float(np.linalg.norm(pts[3] - pts[1]))
        if min(diag1, diag2) / max(diag1, diag2, 1e-5) < 0.72:
            continue
        avg_width = sum(edges) / 4.0
        px_per_cm = avg_width / float(marker_real_size_cm)
        # Physical sanity bounds scaled to high-res camera sensors (up to ~820 px/cm at 4K close-up)
        max_px_per_cm = max(350.0, max(img_w, img_h) * 0.20)
        if not (12.0 <= px_per_cm <= max_px_per_cm):
            continue
        valid_candidates.append((sum(edges), idx, pts, avg_width, px_per_cm))

    if not valid_candidates:
        return None, None, None

    # Pick the largest valid square marker candidate
    valid_candidates.sort(key=lambda item: item[0], reverse=True)
    _, best_idx, primary_corners, average_marker_pixel_width, pixels_per_cm = valid_candidates[0]

    annotated_image = image.copy()
    cv2.aruco.drawDetectedMarkers(annotated_image, [corners[best_idx]], np.array([[int(np.array(ids).ravel()[best_idx])]]))

    marker_id = int(np.array(ids).ravel()[best_idx])

    marker_info = {
        "marker_id": marker_id,
        "marker_size_mm": round(float(marker_real_size_cm) * 10.0, 1),
        "corners": primary_corners.tolist(),
        "avg_pixel_width": round(float(average_marker_pixel_width), 2),
        "pixels_per_cm": round(float(pixels_per_cm), 2),
    }

    return float(pixels_per_cm), annotated_image, marker_info


def calculate_real_world_area(segmented_pixel_count: int, pixels_per_cm: float) -> float:
    """
    Converts total segmented pixel area into physical square centimeters:
        Area (cm^2) = Pixel Count / (pixels_per_cm ^ 2)
    """
    if pixels_per_cm <= 0:
        raise ValueError("pixels_per_cm must be greater than zero.")

    area_cm2 = segmented_pixel_count / (pixels_per_cm ** 2)
    # Cap against impossible phantom-scale outputs while preserving valid large ulcer measurements
    area_cm2 = min(float(area_cm2), 150.0)
    return round(area_cm2, 3)


def get_fallback_pixels_per_cm(image_width: int, image_height: Optional[int] = None) -> float:
    """
    Resolution-normalized fallback calibration ratio (pixels per cm)
    when no physical ArUco fiducial marker is detected in the frame.
    """
    dim = max(float(image_width), float(image_height or image_width))
    scale_factor = max(1.0, dim / 640.0)
    return round(42.0 * scale_factor, 1)