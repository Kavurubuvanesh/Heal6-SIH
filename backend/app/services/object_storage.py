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
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Optional
from urllib.parse import quote, unquote, urlsplit

import httpx
from PIL import Image

from app.core.config import settings

logger = logging.getLogger("heal6.object_storage")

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
    canonical_uri = quote(unquote(parsed.path or "/"), safe="/-_.~")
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
    def __init__(self):
        self._http_client: Optional[httpx.Client] = None
        self._client_lock = threading.Lock()
        self._health_lock = threading.Lock()
        self._health_cache_ts: float = 0.0
        self._health_cache_writable: bool = True

    def _client(self) -> httpx.Client:
        with self._client_lock:
            if self._http_client is None or self._http_client.is_closed:
                self._http_client = httpx.Client(
                    timeout=30.0,
                    limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
                )
            return self._http_client

    def close(self) -> None:
        with self._client_lock:
            if self._http_client is not None and not self._http_client.is_closed:
                try:
                    self._http_client.close()
                except Exception:
                    pass
            self._http_client = None

    def _request_with_retry(self, method: str, url: str, **kwargs) -> httpx.Response:
        import time as _t
        last_exc: Optional[Exception] = None
        for attempt in range(2):
            try:
                resp = self._client().request(method, url, **kwargs)
                if resp.status_code >= 500 and attempt == 0:
                    _t.sleep(0.3)
                    continue
                return resp
            except httpx.HTTPError as exc:
                last_exc = exc
                if attempt == 0:
                    _t.sleep(0.3)
                    continue
                raise
        raise last_exc  # pragma: no cover

    @property
    def is_misconfigured(self) -> bool:
        b = (settings.STORAGE_BACKEND or "local").strip().lower()
        if b in ("", "local"):
            return False
        if b == "supabase":
            return not (settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY)
        if b in ("s3", "r2"):
            return not (settings.S3_ENDPOINT_URL and settings.S3_BUCKET and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY)
        return True

    @property
    def backend(self) -> str:
        b = (settings.STORAGE_BACKEND or "local").strip().lower()
        is_prod = settings.IS_PRODUCTION or (settings.ENVIRONMENT or "").strip().lower() in ("prod", "production")
        if b in ("", "local"):
            return "local"
        if b == "supabase":
            if settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY:
                return "supabase"
            return "misconfigured" if is_prod else "local"
        if b in ("s3", "r2"):
            if settings.S3_ENDPOINT_URL and settings.S3_BUCKET and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY:
                return "s3"
            return "misconfigured" if is_prod else "local"
        return "misconfigured" if is_prod else "local"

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
        if mode == "misconfigured":
            raise RuntimeError(
                f"Cloud object storage backend '{settings.STORAGE_BACKEND}' is invalid or missing required credentials in production."
            )

        if mode == "supabase":
            url = self._supabase_object_url(rel_key)
            headers = {
                "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
                "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
                "Content-Type": content_type,
                "x-upsert": "true",
            }
            resp = self._request_with_retry("POST", url, content=data, headers=headers)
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
            resp = self._request_with_retry("PUT", url, content=data, headers=headers)
            if resp.status_code not in (200, 201, 204):
                raise RuntimeError(f"S3/R2 upload failed ({resp.status_code}): {resp.text[:200]}")
            return rel_key

        # Local filesystem backend (atomic temp write + os.replace)
        local_p = self._local_path(rel_key)
        local_p.parent.mkdir(parents=True, exist_ok=True)
        import uuid as _uuid
        tmp_p = local_p.with_name(f".{local_p.name}.{_uuid.uuid4().hex[:8]}.tmp")
        try:
            tmp_p.write_bytes(data)
            os.replace(str(tmp_p), str(local_p))
        except Exception:
            try:
                if tmp_p.exists():
                    tmp_p.unlink()
            except Exception:
                pass
            raise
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
                resp = self._request_with_retry("GET", url, headers=headers)
                if resp.status_code == 200:
                    return resp.content
                if resp.status_code != 404:
                    logger.warning("Supabase Storage get_bytes failed (%s) for %s", resp.status_code, rel_key)
            except Exception as exc:
                logger.warning("Supabase Storage get_bytes error for %s: %s", rel_key, exc)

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
                resp = self._request_with_retry("GET", url, headers=headers)
                if resp.status_code == 200:
                    return resp.content
                if resp.status_code != 404:
                    logger.warning("S3/R2 get_bytes failed (%s) for %s", resp.status_code, rel_key)
            except Exception as exc:
                logger.warning("S3/R2 get_bytes error for %s: %s", rel_key, exc)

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
                resp = self._request_with_retry("DELETE", url, headers=headers)
                if resp.status_code in (200, 204):
                    deleted = True
                elif resp.status_code != 404:
                    logger.warning("Supabase Storage delete failed (%s) for %s", resp.status_code, rel_key)
            except Exception as exc:
                logger.warning("Supabase Storage delete error for %s: %s", rel_key, exc)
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
                resp = self._request_with_retry("DELETE", url, headers=headers)
                if resp.status_code in (200, 204):
                    deleted = True
                elif resp.status_code != 404:
                    logger.warning("S3/R2 delete failed (%s) for %s", resp.status_code, rel_key)
            except Exception as exc:
                logger.warning("S3/R2 delete error for %s: %s", rel_key, exc)

        try:
            local_p = self._local_path(rel_key)
            if local_p.exists():
                local_p.unlink()
                deleted = True
        except Exception:
            pass
        return deleted

    def _probe_remote_bucket(self, mode: str) -> bool:
        import time as _t
        with self._health_lock:
            now = _t.monotonic()
            if (now - self._health_cache_ts) < 30.0:
                return self._health_cache_writable
            ok = False
            try:
                if mode == "supabase":
                    url = f"{settings.SUPABASE_URL}/storage/v1/bucket/{settings.SUPABASE_STORAGE_BUCKET}"
                    headers = {
                        "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
                        "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
                    }
                    resp = self._client().get(url, headers=headers, timeout=5.0)
                    ok = resp.status_code == 200
                elif mode == "s3":
                    url = f"{settings.S3_ENDPOINT_URL.rstrip('/')}/{settings.S3_BUCKET.strip('/')}"
                    headers = _aws_sigv4_headers(
                        "HEAD",
                        url,
                        b"",
                        settings.S3_REGION or "auto",
                        settings.S3_ACCESS_KEY_ID,
                        settings.S3_SECRET_ACCESS_KEY,
                    )
                    resp = self._client().head(url, headers=headers, timeout=5.0)
                    if resp.status_code in (200, 204):
                        ok = True
                    elif resp.status_code == 403:
                        # Object-scoped R2/S3 credentials without s3:ListBucket return 403 on HEAD /{bucket};
                        # verify read/object auth against a non-existent probe key (404 = valid object access, 403 = denied).
                        probe_url = f"{url}/.heal6-health-probe"
                        probe_headers = _aws_sigv4_headers(
                            "HEAD",
                            probe_url,
                            b"",
                            settings.S3_REGION or "auto",
                            settings.S3_ACCESS_KEY_ID,
                            settings.S3_SECRET_ACCESS_KEY,
                        )
                        probe_resp = self._client().head(probe_url, headers=probe_headers, timeout=5.0)
                        ok = probe_resp.status_code in (200, 204, 404)
                    else:
                        ok = False
            except Exception as exc:
                logger.warning("Remote object storage probe failed (%s): %s", mode, exc)
                ok = False
            self._health_cache_ts = now
            self._health_cache_writable = ok
            return ok

    def health_info(self) -> Dict[str, object]:
        mode = self.backend
        if mode == "misconfigured":
            writable = False
        elif mode == "local":
            writable = os.access(str(STORAGE_ROOT), os.W_OK)
        else:
            writable = self._probe_remote_bucket(mode)
        return {
            "backend": mode,
            "configured": settings.STORAGE_BACKEND,
            "writable": writable,
        }


object_storage = ClinicalObjectStorage()
