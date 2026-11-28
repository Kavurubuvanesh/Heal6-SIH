"""
Heal6 Portable Clinical Object Storage Service
==============================================
Unified binary storage abstraction supporting:
  - STORAGE_BACKEND=local     -> Local filesystem under backend/storage/ (default for local dev)
  - STORAGE_BACKEND=supabase  -> Supabase Storage REST API (no heavy SDK required)
  - STORAGE_BACKEND=s3        -> AWS S3 / Cloudflare R2 / MinIO via pure SigV4 + httpx

Stores portable relative keys (e.g. `uploads/PAT-XXX/H6-2026...jpg`, `reports/H6-2026...pdf`)
while seamlessly remaining backward-compatible with legacy local absolute paths.
"""

import base64
import hashlib
import hmac
import io
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Optional
from urllib.parse import quote, urlsplit

import httpx
from PIL import Image

from app.core.config import settings

BASE_DIR = Path(__file__).resolve().parents[2]
STORAGE_ROOT = (BASE_DIR / "storage").resolve()
UPLOAD_ROOT = (STORAGE_ROOT / "uploads").resolve()
REPORT_ROOT = (STORAGE_ROOT / "reports").resolve()
UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
REPORT_ROOT.mkdir(parents=True, exist_ok=True)


def normalize_storage_key(key_or_path: str) -> Optional[str]:
    """
    Converts a relative key or legacy absolute path (Windows or Linux) inside
    `storage/uploads/` or `storage/reports/` into a portable POSIX key like
    `uploads/PAT-XXX/H6-....jpg` or `reports/H6-....pdf`.
    Rejects traversal attempts (`..`).
    """
    raw = (key_or_path or "").strip().replace("\\", "/")
    if not raw or ".." in raw.split("/"):
        return None
    for prefix in ("uploads/", "reports/", "masks/"):
        idx = raw.lower().find(f"/storage/{prefix}")
        if idx != -1:
            return raw[idx + len("/storage/"):].lstrip("/")
        if raw.lower().startswith(prefix):
            return raw.lstrip("/")
    # Fallback: check if path sits directly inside STORAGE_ROOT
    try:
        resolved = Path(key_or_path).resolve()
        rel = resolved.relative_to(STORAGE_ROOT)
        return rel.as_posix()
    except Exception:
        return None


def make_db_thumbnail_data_url(pil_image: Image.Image, max_dim: int = 640, quality: int = 74) -> str:
    """
    Creates a compact JPEG data URL (~20-45 KB) for fast Doctor Portal preview
    without bloating PostgreSQL/SQLite rows with multi-megabyte raw camera frames.
    """
    thumb = pil_image.convert("RGB").copy()
    if max(thumb.width, thumb.height) > max_dim:
        thumb.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    thumb.save(buf, format="JPEG", quality=quality, optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
    return f"data:image/jpeg;base64,{b64}"


def downscale_pil_for_inference(pil_image: Image.Image, max_dim: int = 1600) -> Image.Image:
    """
    Caps oversized 12-48MP camera images to a safe maximum dimension (preserving
    aspect ratio) so concurrent 4G/5G scans stay fast and memory-safe.
    """
    if max(pil_image.width, pil_image.height) <= max_dim:
        return pil_image
    resized = pil_image.copy()
    resized.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    return resized


def _aws_sigv4_headers(
    method: str,
    url: str,
    payload: bytes,
    region: str,
    access_key: str,
    secret_key: str,
    content_type: Optional[str] = None,
) -> Dict[str, str]:
    parsed = urlsplit(url)
    host = parsed.netloc
    canonical_uri = quote(parsed.path or "/", safe="/-_.~")
    canonical_query = parsed.query or ""

    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    payload_hash = hashlib.sha256(payload).hexdigest()

    headers_to_sign = {
        "host": host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    if content_type:
        headers_to_sign["content-type"] = content_type

    sorted_keys = sorted(headers_to_sign.keys())
    canonical_headers = "".join(f"{k}:{headers_to_sign[k]}\n" for k in sorted_keys)
    signed_headers = ";".join(sorted_keys)

    canonical_request = "\n".join([
        method.upper(),
        canonical_uri,
        canonical_query,
        canonical_headers,
        signed_headers,
        payload_hash,
    ])
    credential_scope = f"{date_stamp}/{region}/s3/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])

    def _sign(key: bytes, msg: str) -> bytes:
        return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

    k_date = _sign(f"AWS4{secret_key}".encode("utf-8"), date_stamp)
    k_region = _sign(k_date, region)
    k_service = _sign(k_region, "s3")
    k_signing = _sign(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    out = {
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
        "Authorization": (
            f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        ),
    }
    if content_type:
        out["Content-Type"] = content_type
    return out


class ClinicalObjectStorage:
    @property
    def backend(self) -> str:
        b = settings.STORAGE_BACKEND
        if b == "supabase" and settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY:
            return "supabase"
        if b in ("s3", "r2") and settings.S3_ENDPOINT_URL and settings.S3_BUCKET and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY:
            return "s3"
        return "local"

    def _local_path(self, rel_key: str) -> Path:
        target = (STORAGE_ROOT / rel_key).resolve()
        target.relative_to(STORAGE_ROOT)  # Raises ValueError on traversal
        return target

    def _s3_object_url(self, rel_key: str) -> str:
        endpoint = settings.S3_ENDPOINT_URL.rstrip("/")
        bucket = settings.S3_BUCKET.strip("/")
        encoded_key = quote(rel_key.lstrip("/"), safe="/-_.~")
        return f"{endpoint}/{bucket}/{encoded_key}"

    def _supabase_object_url(self, rel_key: str) -> str:
        encoded_key = quote(rel_key.lstrip("/"), safe="/-_.~")
        return f"{settings.SUPABASE_URL}/storage/v1/object/{settings.SUPABASE_STORAGE_BUCKET}/{encoded_key}"

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        rel_key = normalize_storage_key(key)
        if not rel_key:
            raise ValueError(f"Invalid storage key: {key}")

        mode = self.backend
        if mode == "supabase":
            url = self._supabase_object_url(rel_key)
            headers = {
                "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
                "Content-Type": content_type,
                "x-upsert": "true",
            }
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(url, content=data, headers=headers)
                if resp.status_code not in (200, 201):
                    raise RuntimeError(f"Supabase Storage upload failed ({resp.status_code}): {resp.text[:200]}")
            return rel_key

        if mode == "s3":
            url = self._s3_object_url(rel_key)
            headers = _aws_sigv4_headers(
                "PUT",
                url,
                data,
                settings.S3_REGION or "auto",
                settings.S3_ACCESS_KEY_ID,
                settings.S3_SECRET_ACCESS_KEY,
                content_type=content_type,
            )
            with httpx.Client(timeout=30.0) as client:
                resp = client.put(url, content=data, headers=headers)
                if resp.status_code not in (200, 201, 204):
                    raise RuntimeError(f"S3/R2 upload failed ({resp.status_code}): {resp.text[:200]}")
            return rel_key

        # Local filesystem backend
        local_p = self._local_path(rel_key)
        local_p.parent.mkdir(parents=True, exist_ok=True)
        local_p.write_bytes(data)
        return rel_key

    def get_bytes(self, key_or_path: str) -> Optional[bytes]:
        rel_key = normalize_storage_key(key_or_path)
        if not rel_key:
            return None

        mode = self.backend
        if mode == "supabase":
            url = self._supabase_object_url(rel_key)
            headers = {
                "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            }
            try:
                with httpx.Client(timeout=30.0) as client:
                    resp = client.get(url, headers=headers)
                    if resp.status_code == 200:
                        return resp.content
            except Exception:
                pass

        elif mode == "s3":
            url = self._s3_object_url(rel_key)
            headers = _aws_sigv4_headers(
                "GET",
                url,
                b"",
                settings.S3_REGION or "auto",
                settings.S3_ACCESS_KEY_ID,
                settings.S3_SECRET_ACCESS_KEY,
            )
            try:
                with httpx.Client(timeout=30.0) as client:
                    resp = client.get(url, headers=headers)
                    if resp.status_code == 200:
                        return resp.content
            except Exception:
                pass

        # Local disk lookup (also serves as fallback for pre-migration local files)
        try:
            local_p = self._local_path(rel_key)
            if local_p.exists():
                return local_p.read_bytes()
        except Exception:
            pass
        return None

    def delete_object(self, key_or_path: str) -> bool:
        rel_key = normalize_storage_key(key_or_path)
        if not rel_key:
            return False
        deleted = False

        mode = self.backend
        if mode == "supabase":
            url = self._supabase_object_url(rel_key)
            headers = {
                "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            }
            try:
                with httpx.Client(timeout=20.0) as client:
                    resp = client.delete(url, headers=headers)
                    if resp.status_code in (200, 204):
                        deleted = True
            except Exception:
                pass
        elif mode == "s3":
            url = self._s3_object_url(rel_key)
            headers = _aws_sigv4_headers(
                "DELETE",
                url,
                b"",
                settings.S3_REGION or "auto",
                settings.S3_ACCESS_KEY_ID,
                settings.S3_SECRET_ACCESS_KEY,
            )
            try:
                with httpx.Client(timeout=20.0) as client:
                    resp = client.delete(url, headers=headers)
                    if resp.status_code in (200, 204):
                        deleted = True
            except Exception:
                pass

        try:
            local_p = self._local_path(rel_key)
            if local_p.exists():
                local_p.unlink()
                deleted = True
        except Exception:
            pass
        return deleted

    def health_info(self) -> Dict[str, object]:
        mode = self.backend
        writable = True
        if mode == "local":
            writable = os.access(str(STORAGE_ROOT), os.W_OK)
        return {
            "backend": mode,
            "configured": settings.STORAGE_BACKEND,
            "writable": writable,
        }


object_storage = ClinicalObjectStorage()
