"""
Upload Safety & Image Sanitization Utilities for Heal6
====================================================
Protects screening, SINBAD, and re-verification upload handlers against:
- Memory exhaustion (chunked streaming reads aborting above MAX_UPLOAD_BYTES)
- Polyglot / non-raster uploads disguised with spoofed Content-Type headers
- Decompression bombs (Image.MAX_IMAGE_PIXELS cap)
- Privacy leaks from camera EXIF / GPS metadata (strips EXIF by re-encoding)
"""

import io
from typing import Tuple
from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps


class InvalidImageUploadError(Exception):
    """Raised when an uploaded payload fails binary magic, decode, or pixel-bomb checks."""

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_REVERIFY_PHOTO_BYTES = 10 * 1024 * 1024
MAX_SAFE_IMAGE_PIXELS = 40_000_000
_READ_CHUNK_BYTES = 1024 * 1024

Image.MAX_IMAGE_PIXELS = MAX_SAFE_IMAGE_PIXELS

_DISALLOWED_MAGIC_PREFIXES = (
    b"<svg",
    b"<?xml",
    b"<!doctype",
    b"<html",
    b"<script",
    b"%pdf-",
    b"pk\x03\x04",
    b"mz",
    b"\x7felf",
)


async def read_upload_bounded(
    upload_file: UploadFile,
    max_bytes: int = MAX_UPLOAD_BYTES,
) -> bytes:
    """
    Reads an uploaded file in 1 MB chunks, failing fast with HTTP 413 as soon
    as the byte limit is exceeded instead of buffering arbitrary payloads in RAM.
    """
    chunks = []
    total = 0
    while True:
        chunk = await upload_file.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"Uploaded image exceeds the {max_bytes // (1024 * 1024)} MB size limit.",
            )
        chunks.append(chunk)

    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    return raw


def _has_valid_image_magic(raw: bytes) -> bool:
    if not raw or len(raw) < 12:
        return False

    leading = raw[:64].lstrip().lower()
    for bad_prefix in _DISALLOWED_MAGIC_PREFIXES:
        if leading.startswith(bad_prefix):
            return False

    # JPEG, PNG, WebP, GIF, TIFF, BMP, ISO-BMFF (HEIC/AVIF)
    if raw[:3] == b"\xff\xd8\xff":
        return True
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return True
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return True
    if raw[:4] in (b"II*\x00", b"MM\x00*"):
        return True
    if raw[:2] == b"BM":
        return True
    if raw[4:8] == b"ftyp":
        return True
    return False


def validate_and_sanitize_image_bytes(
    raw: bytes,
    max_dim: int = 2400,
    jpeg_quality: int = 90,
) -> Tuple[Image.Image, bytes]:
    """
    Verifies binary magic headers and raster image integrity, enforces a 40 MP
    decompression-bomb ceiling, applies EXIF orientation transposition, caps max
    dimension, and returns (RGB PIL Image, sanitized EXIF-stripped JPEG bytes).
    """
    if not _has_valid_image_magic(raw):
        raise InvalidImageUploadError("Uploaded file is not a supported raster image (JPEG, PNG, WebP, or TIFF).")

    Image.MAX_IMAGE_PIXELS = MAX_SAFE_IMAGE_PIXELS
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()

        with Image.open(io.BytesIO(raw)) as src:
            transposed = ImageOps.exif_transpose(src)
            rgb = transposed.convert("RGB")
            if max(rgb.width, rgb.height) > max_dim:
                rgb.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
            out_buf = io.BytesIO()
            rgb.save(out_buf, format="JPEG", quality=jpeg_quality)
            clean_bytes = out_buf.getvalue()
            clean_img = Image.open(io.BytesIO(clean_bytes)).convert("RGB")
            return clean_img, clean_bytes
    except Image.DecompressionBombError as bomb_err:
        raise InvalidImageUploadError("Uploaded image dimensions exceed safe processing limits.") from bomb_err
    except InvalidImageUploadError:
        raise
    except Exception as exc:
        raise InvalidImageUploadError("Uploaded file could not be decoded as a valid image.") from exc
