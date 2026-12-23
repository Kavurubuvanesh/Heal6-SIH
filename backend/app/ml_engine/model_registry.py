"""
Heal6 AI Model Weight Registry & Cloud Provisioning
===================================================
Because trained `.pth` weights (~196 MB) are excluded from Git, fresh cloud
deployments can automatically fetch them at container build or startup from
Cloudflare R2, Supabase Storage, AWS S3, or Hugging Face using environment
variables:
  - HEAL6_MODELS_BASE_URL=https://models.your-bucket.com/heal6
  - Optional per-file overrides: HEAL6_CONVNEXT_URL, HEAL6_UNETPP_URL
  - Optional SHA-256 verification: HEAL6_CONVNEXT_SHA256, HEAL6_UNETPP_SHA256
"""

import hashlib
import logging
import os
from pathlib import Path
from typing import Any, Dict, List

import httpx

from app.core.config import settings

logger = logging.getLogger("heal6.models")

BACKEND_DIR = Path(__file__).resolve().parents[2]
ML_WEIGHTS_DIR = BACKEND_DIR / "app" / "ml_engine" / "weights"
MODELS_DIR = BACKEND_DIR / "models"

MODEL_MANIFEST = [
    {
        "key": "convnext",
        "filename": "wound_detect_convnext.pth",
        "target_path": ML_WEIGHTS_DIR / "wound_detect_convnext.pth",
        "url_env": "HEAL6_CONVNEXT_URL",
        "sha256_env": "HEAL6_CONVNEXT_SHA256",
        "required": True,
    },
    {
        "key": "unetpp_sota",
        "filename": "heal6_tissue_sota_best.pth",
        "target_path": MODELS_DIR / "heal6_tissue_sota_best.pth",
        "url_env": "HEAL6_UNETPP_URL",
        "sha256_env": "HEAL6_UNETPP_SHA256",
        "required": True,
    },
    {
        "key": "attention_unet",
        "filename": "wound_segment_attention_unet.pth",
        "target_path": ML_WEIGHTS_DIR / "wound_segment_attention_unet.pth",
        "url_env": "HEAL6_ATT_UNET_URL",
        "sha256_env": "HEAL6_ATT_UNET_SHA256",
        "required": False,
    },
]


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _download_file(url: str, target: Path, expected_sha256: str = "") -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    # Per-PID temp file avoids collisions when multiple workers boot concurrently
    tmp_path = target.with_suffix(target.suffix + f".{os.getpid()}.downloading")
    logger.info(f"Downloading model weight {target.name} from {url}")
    headers = {}
    bearer = (os.getenv("HEAL6_MODELS_AUTH_TOKEN") or "").strip()
    if bearer:
        headers["Authorization"] = f"Bearer {bearer}"

    try:
        with httpx.Client(timeout=300.0, follow_redirects=True) as client:
            with client.stream("GET", url, headers=headers) as resp:
                if resp.status_code != 200:
                    raise RuntimeError(f"Failed to download {target.name} (HTTP {resp.status_code})")
                ctype = (resp.headers.get("content-type") or "").lower()
                if "text/html" in ctype or "application/json" in ctype:
                    raise RuntimeError(f"Unexpected content-type '{ctype}' downloading {target.name} (likely auth/404 page)")
                with tmp_path.open("wb") as out:
                    for chunk in resp.iter_bytes(chunk_size=1024 * 1024):
                        out.write(chunk)

        if tmp_path.stat().st_size < 1_000_000:
            raise RuntimeError(f"Downloaded weight {target.name} is suspiciously small ({tmp_path.stat().st_size} bytes)")

        if expected_sha256:
            actual = _sha256_file(tmp_path)
            if actual.lower() != expected_sha256.strip().lower():
                raise RuntimeError(f"SHA-256 mismatch for {target.name}: expected {expected_sha256}, got {actual}")

        tmp_path.replace(target)
        logger.info(f"Provisioned model weight {target.name} ({target.stat().st_size:,} bytes)")
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def ensure_models_present() -> Dict[str, Any]:
    """
    Ensures required `.pth` weights exist on disk, fetching any missing files
    from HEAL6_MODELS_BASE_URL or per-file URL overrides if configured.
    """
    downloaded: List[str] = []
    missing: List[str] = []
    errors: List[str] = []
    base_url = settings.HEAL6_MODELS_BASE_URL

    for entry in MODEL_MANIFEST:
        target: Path = entry["target_path"]
        explicit_url = (os.getenv(entry["url_env"]) or "").strip()
        download_url = explicit_url or (f"{base_url}/{entry['filename']}" if base_url else "")
        expected_sha = (os.getenv(entry["sha256_env"]) or "").strip()

        if target.exists() and target.stat().st_size > 1_000_000:
            if expected_sha:
                actual_sha = _sha256_file(target)
                if actual_sha.lower() != expected_sha.lower():
                    msg = f"{entry['filename']}: SHA-256 mismatch on pre-existing weight (expected {expected_sha}, got {actual_sha})"
                    logger.error(msg)
                    errors.append(msg)
                    target.unlink(missing_ok=True)
                else:
                    continue
            else:
                continue

        if download_url:
            try:
                _download_file(download_url, target, expected_sha256=expected_sha)
                downloaded.append(entry["filename"])
                continue
            except Exception as exc:
                errors.append(f"{entry['filename']}: {exc}")

        if entry["required"]:
            missing.append(entry["filename"])

    return {
        "downloaded": downloaded,
        "missing": missing,
        "errors": errors,
        "ready": len(missing) == 0,
    }


def get_models_status() -> Dict[str, Any]:
    from app.ml_engine.inference import is_model_loaded as convnext_loaded
    from app.ml_engine.segmentation_inference import (
        is_segmentation_loaded,
        get_segmentation_model_type,
    )

    missing_on_disk = [
        entry["filename"]
        for entry in MODEL_MANIFEST
        if entry["required"] and not (entry["target_path"].exists() and entry["target_path"].stat().st_size > 1_000_000)
    ]
    c_ok = convnext_loaded()
    s_ok = is_segmentation_loaded()
    return {
        "convnextLoaded": c_ok,
        "segmentationLoaded": s_ok,
        "segmentationArchitecture": get_segmentation_model_type(),
        "missingWeights": missing_on_disk,
        "allModelsReady": bool(c_ok and s_ok),
    }
