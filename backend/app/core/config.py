import hmac
import json
import os
import warnings
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from pydantic import BaseModel, model_validator

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_DEFAULT_SQLITE_PATH = os.path.join(_BACKEND_DIR, "heal6_clinical.db").replace("\\", "/")

_DEV_FALLBACK_JWT_SECRET = "HEAL6_DEV_ONLY_LOCAL_JWT_SIGNING_KEY_DO_NOT_USE_IN_PROD_2026"
_DEV_DEFAULT_CORS = (
    "http://localhost:5173,http://127.0.0.1:5173,"
    "http://localhost:5174,http://127.0.0.1:5174,"
    "http://localhost:8081,http://127.0.0.1:8081,"
    "http://192.168.0.199:5173,http://192.168.0.199:5174,http://192.168.0.199:8081"
)


def _is_production() -> bool:
    env = (os.getenv("HEAL6_ENV") or os.getenv("ENVIRONMENT") or "development").strip().lower()
    return env in ("prod", "production")


def _resolve_jwt_secret() -> str:
    secret = (os.getenv("JWT_SECRET_KEY") or os.getenv("SECRET_KEY") or "").strip()
    lower = secret.lower()
    is_placeholder = (
        secret == _DEV_FALLBACK_JWT_SECRET
        or "change_me" in lower
        or "changeme" in lower
        or "heal6_clinical_jwt_secret" in lower
        or "replace_me" in lower
    )
    if secret and len(secret) >= 24 and not is_placeholder:
        return secret
    if _is_production():
        raise RuntimeError(
            "FATAL: JWT_SECRET_KEY must be set (>=24 random chars, no placeholder text) in production (ENVIRONMENT=production)."
        )
    warnings.warn(
        "JWT_SECRET_KEY not set — using local development signing key. Set JWT_SECRET_KEY before production deployment.",
        RuntimeWarning,
        stacklevel=2,
    )
    return _DEV_FALLBACK_JWT_SECRET


def _resolve_jwt_expiration_hours() -> int:
    if os.getenv("JWT_EXPIRATION_HOURS"):
        try:
            return max(1, int(os.getenv("JWT_EXPIRATION_HOURS", "24")))
        except ValueError:
            return 24
    if os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES"):
        try:
            return max(1, int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440")) // 60)
        except ValueError:
            return 24
    return 24


def _resolve_bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _resolve_int_env(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return max(minimum, int(raw.strip()))
    except ValueError:
        warnings.warn(
            f"Invalid integer env {name}={raw!r}; falling back to {default}.",
            RuntimeWarning,
            stacklevel=2,
        )
        return default


def _resolve_float_env(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw.strip())
    except ValueError:
        warnings.warn(
            f"Invalid float env {name}={raw!r}; falling back to {default}.",
            RuntimeWarning,
            stacklevel=2,
        )
        return default


def _resolve_clinic_alert_emails() -> List[str]:
    raw = (os.getenv("CLINIC_ALERT_EMAILS") or os.getenv("CLINIC_ALERT_EMAIL") or "").strip()
    if not raw:
        return []
    out: List[str] = []
    for part in raw.replace(";", ",").split(","):
        addr = part.strip()
        if addr and "@" in addr and addr not in out:
            out.append(addr)
    return out


def _is_postgres_ssl_required(raw_url: str, default_ssl_env: str = "") -> bool:
    u = (raw_url or "").strip()
    if not u.lower().startswith(("postgresql", "postgres")):
        return False
    if default_ssl_env != "":
        return default_ssl_env.strip().lower() in ("1", "true", "yes", "on")
    url_l = u.lower()
    if "sslmode=disable" in url_l:
        return False
    if "sslmode=require" in url_l or "sslmode=verify" in url_l:
        return True
    host = (urlsplit(u).hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "heal6-postgres", "postgres"):
        return False
    return True


def _resolve_cors_origins() -> List[str]:
    env_raw = (os.getenv("CORS_ORIGINS") or "").strip()
    if env_raw == "*":
        if _is_production():
            raise RuntimeError("FATAL: Wildcard CORS_ORIGINS='*' is forbidden in production.")
        return [o.strip() for o in _DEV_DEFAULT_CORS.split(",") if o.strip()]
    if not env_raw:
        if _is_production():
            warnings.warn(
                "CORS_ORIGINS is not set in production; cross-origin browser requests are disabled.",
                RuntimeWarning,
                stacklevel=2,
            )
            return []
        return [o.strip() for o in _DEV_DEFAULT_CORS.split(",") if o.strip()]
    origins = [o.strip() for o in env_raw.split(",") if o.strip()]
    if not origins and _is_production():
        warnings.warn(
            "CORS_ORIGINS parsed to empty in production; cross-origin browser requests are disabled.",
            RuntimeWarning,
            stacklevel=2,
        )
        return []
    return origins


def _resolve_doctor_invite_code() -> str:
    code = (os.getenv("HEAL6_DOCTOR_INVITE_CODE") or "").strip()
    if code:
        return code
    if _is_production():
        return ""
    return "HEAL6-CLINIC-2026"


def _strip_asyncpg_incompatible_params(url: str) -> str:
    """
    asyncpg rejects libpq query parameters like sslmode=require and channel_binding=require
    passed by Supabase, Neon, RDS, and Render connection strings. Strip them cleanly from
    the URL while preserving SSL intent via connect_args.
    """
    parts = urlsplit(url)
    if not parts.query:
        return url
    filtered = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if k.lower() not in ("sslmode", "channel_binding", "pgbouncer")
    ]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))


def _strip_psycopg2_incompatible_params(url: str) -> str:
    """Strip pooler-only query parameters like pgbouncer=true rejected by psycopg2."""
    parts = urlsplit(url)
    if not parts.query:
        return url
    filtered = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if k.lower() not in ("pgbouncer",)
    ]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))


class Settings(BaseModel):
    PROJECT_NAME: str = "Heal6 Clinical Telemetry API"
    VERSION: str = "3.2.0"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = (os.getenv("HEAL6_ENV") or os.getenv("ENVIRONMENT") or "development").strip().lower()
    IS_PRODUCTION: bool = _is_production()
    ENABLE_API_DOCS: bool = _resolve_bool_env("ENABLE_API_DOCS", default=not _is_production())
    ENABLE_RESEARCH_SIMULATION_ENDPOINTS: bool = _resolve_bool_env(
        "ENABLE_RESEARCH_SIMULATION_ENDPOINTS",
        default=not _is_production(),
    )

    # Cryptographic JWT Authentication Settings
    JWT_SECRET_KEY: str = _resolve_jwt_secret()
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM") or os.getenv("ALGORITHM") or "HS256"
    JWT_EXPIRATION_HOURS: int = _resolve_jwt_expiration_hours()
    CORS_ORIGINS: List[str] = _resolve_cors_origins()
    DOCTOR_INVITE_CODE: str = _resolve_doctor_invite_code()
    CLINIC_ADMIN_INVITE_CODE: str = (os.getenv("HEAL6_CLINIC_ADMIN_INVITE_CODE") or os.getenv("CLINIC_ADMIN_INVITE_CODE") or "").strip()
    CLINIC_INVITE_CODES_RAW: str = (os.getenv("HEAL6_CLINIC_INVITE_CODES") or os.getenv("CLINIC_INVITE_CODES") or "").strip()
    PUBLIC_BASE_URL: str = (os.getenv("PUBLIC_BASE_URL") or "").strip().rstrip("/")
    ALLOWED_PUBLIC_HOSTS: str = (os.getenv("ALLOWED_PUBLIC_HOSTS") or "").strip()
    TRUST_PROXY_HEADERS: bool = _resolve_bool_env("TRUST_PROXY_HEADERS", default=_is_production())
    TRUSTED_PROXY_COUNT: int = _resolve_int_env("TRUSTED_PROXY_COUNT", 1, minimum=1)
    CLINIC_ALERT_EMAILS: List[str] = _resolve_clinic_alert_emails()
    CLINIC_ALERT_PHONES: List[str] = [
        p.strip() for p in (os.getenv("CLINIC_ALERT_PHONES") or "").replace(";", ",").split(",") if p.strip()
    ]

    # Unified Dual-Engine Database URL (SQLite locally, PostgreSQL/Supabase in Cloud)
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        f"sqlite+aiosqlite:///{_DEFAULT_SQLITE_PATH}"
    )
    DIRECT_DATABASE_URL: str = (os.getenv("DIRECT_DATABASE_URL") or "").strip()

    # Cloud Object Storage (local | supabase | s3)
    STORAGE_BACKEND: str = (os.getenv("STORAGE_BACKEND") or "local").strip().lower()
    SUPABASE_URL: str = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    SUPABASE_SERVICE_ROLE_KEY: str = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    SUPABASE_STORAGE_BUCKET: str = (os.getenv("SUPABASE_STORAGE_BUCKET") or "heal6-clinical-media").strip()

    S3_ENDPOINT_URL: str = (os.getenv("S3_ENDPOINT_URL") or "").strip().rstrip("/")
    S3_BUCKET: str = (os.getenv("S3_BUCKET") or "").strip()
    S3_ACCESS_KEY_ID: str = (os.getenv("S3_ACCESS_KEY_ID") or "").strip()
    S3_SECRET_ACCESS_KEY: str = (os.getenv("S3_SECRET_ACCESS_KEY") or "").strip()
    S3_REGION: str = (os.getenv("S3_REGION") or "auto").strip()

    # Transactional Email, SMS & Mobile Push Notifications
    SMTP_HOST: str = (os.getenv("SMTP_HOST") or "").strip()
    SMTP_PORT: int = _resolve_int_env("SMTP_PORT", 587, minimum=1)
    SMTP_USER: str = (os.getenv("SMTP_USER") or "").strip()
    SMTP_PASS: str = (os.getenv("SMTP_PASS") or "").strip()
    SMTP_FROM: str = (os.getenv("SMTP_FROM") or "").strip()
    RESEND_API_KEY: str = (os.getenv("RESEND_API_KEY") or "").strip()
    EXPO_PUSH_ACCESS_TOKEN: str = (os.getenv("EXPO_PUSH_ACCESS_TOKEN") or "").strip()
    TWILIO_ACCOUNT_SID: str = (os.getenv("TWILIO_ACCOUNT_SID") or "").strip()
    TWILIO_AUTH_TOKEN: str = (os.getenv("TWILIO_AUTH_TOKEN") or "").strip()
    TWILIO_FROM_NUMBER: str = (os.getenv("TWILIO_FROM_NUMBER") or "").strip()
    SMS_WEBHOOK_URL: str = (os.getenv("SMS_WEBHOOK_URL") or "").strip()
    SMS_WEBHOOK_TOKEN: str = (os.getenv("SMS_WEBHOOK_TOKEN") or "").strip()

    # AI Model Provisioning, Multi-Worker Coordination & Observability
    HEAL6_MODELS_BASE_URL: str = (os.getenv("HEAL6_MODELS_BASE_URL") or "").strip().rstrip("/")
    REDIS_URL: str = (os.getenv("REDIS_URL") or "").strip()
    ALLOW_QUERY_JWT_STREAM: bool = _resolve_bool_env("ALLOW_QUERY_JWT_STREAM", default=not _is_production())
    METRICS_SCRAPE_TOKEN: str = (os.getenv("METRICS_SCRAPE_TOKEN") or "").strip()
    SENTRY_DSN: str = (os.getenv("SENTRY_DSN") or "").strip()
    SENTRY_TRACES_SAMPLE_RATE: float = _resolve_float_env("SENTRY_TRACES_SAMPLE_RATE", 0.1)

    @model_validator(mode="after")
    def _reject_weak_production_secret(self):
        if (self.ENVIRONMENT or "").strip().lower() in ("prod", "production"):
            secret = (self.JWT_SECRET_KEY or "").strip()
            if not secret or len(secret) < 24 or secret == _DEV_FALLBACK_JWT_SECRET:
                raise ValueError(
                    "JWT_SECRET_KEY must be a strong random value (>=24 chars) in production."
                )
        return self

    @property
    def is_postgres(self) -> bool:
        return self.DATABASE_URL.strip().lower().startswith(("postgresql", "postgres"))

    @property
    def postgres_ssl_required(self) -> bool:
        explicit = (os.getenv("DATABASE_SSL_REQUIRE") or "").strip()
        return _is_postgres_ssl_required(self.DATABASE_URL, explicit)

    @property
    def async_database_url(self) -> str:
        url = self.DATABASE_URL.strip()
        if url.startswith("postgresql+psycopg2://"):
            url = url.replace("postgresql+psycopg2://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+asyncpg://", 1)
        if url.startswith("postgresql+asyncpg://"):
            url = _strip_asyncpg_incompatible_params(url)
        return url

    def _to_sync_url(self, raw_url: str) -> str:
        url = raw_url.strip()
        if url.startswith("sqlite+aiosqlite://"):
            return url.replace("sqlite+aiosqlite://", "sqlite://", 1)
        if url.startswith("postgresql+asyncpg://"):
            url = url.replace("postgresql+asyncpg://", "postgresql+psycopg2://", 1)
        elif url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
        elif url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+psycopg2://", 1)
        if url.startswith("postgresql+psycopg2://"):
            url = _strip_psycopg2_incompatible_params(url)
            explicit_ssl = (os.getenv("DATABASE_SSL_REQUIRE") or "").strip()
            if _is_postgres_ssl_required(raw_url, explicit_ssl) and "sslmode=" not in url.lower():
                sep = "&" if "?" in url else "?"
                url = f"{url}{sep}sslmode=require"
        return url

    @property
    def sync_database_url(self) -> str:
        return self._to_sync_url(self.DATABASE_URL)

    @property
    def alembic_database_url(self) -> str:
        """Uses DIRECT_DATABASE_URL (session port :5432) for Alembic DDL when configured, else sync_database_url."""
        return self._to_sync_url(self.DIRECT_DATABASE_URL or self.DATABASE_URL)

    def resolve_invite_code(self, supplied_code: str) -> Optional[Tuple[str, str]]:
        """
        Resolves an invite code to `(clinic_id, clinic_role)` using constant-time comparison.
        Supports:
          - HEAL6_CLINIC_ADMIN_INVITE_CODE / CLINIC_ADMIN_INVITE_CODE -> ('default-clinic', 'clinic_admin')
          - HEAL6_CLINIC_INVITE_CODES / CLINIC_INVITE_CODES:
              * JSON {"INVITE_CODE": "clinic-a:clinic_admin"} (documented format)
              * JSON {"INVITE_CODE": {"clinic_id": "clinic-a", "role": "attending"}}
              * JSON {"clinic-a": "CODE"}
              * JSON {"clinic-a": {"code": "CODE", "role": "triage_nurse"}}
              * CSV  "clinic-a:CODE,clinic-b:triage_nurse:CODE2"
          - HEAL6_DOCTOR_INVITE_CODE -> ('default-clinic', 'attending')
        """
        clean = (supplied_code or "").strip()
        if not clean:
            return None
        admin_code = (
            self.CLINIC_ADMIN_INVITE_CODE
            or os.getenv("HEAL6_CLINIC_ADMIN_INVITE_CODE")
            or os.getenv("CLINIC_ADMIN_INVITE_CODE")
            or ""
        ).strip()
        if admin_code and hmac.compare_digest(clean, admin_code):
            return ("default-clinic", "clinic_admin")

        raw_map = (
            self.CLINIC_INVITE_CODES_RAW
            or os.getenv("HEAL6_CLINIC_INVITE_CODES")
            or os.getenv("CLINIC_INVITE_CODES")
            or ""
        ).strip()
        if raw_map:
            entries: List[Tuple[str, str, str]] = []
            valid_roles = ("clinic_admin", "attending", "triage_nurse")
            if raw_map.startswith("{"):
                try:
                    parsed = json.loads(raw_map)
                    if isinstance(parsed, dict):
                        for k, v in parsed.items():
                            key_str = str(k).strip()
                            if isinstance(v, str) and v.strip():
                                val_str = v.strip()
                                if ":" in val_str:
                                    cid_part, role_part = val_str.rsplit(":", 1)
                                    if role_part.strip() in valid_roles and cid_part.strip():
                                        entries.append((cid_part.strip()[:64], role_part.strip(), key_str))
                                        continue
                                entries.append((key_str[:64] or "default-clinic", "attending", val_str))
                            elif isinstance(v, dict):
                                if str(v.get("code") or "").strip():
                                    entries.append((
                                        key_str[:64] or "default-clinic",
                                        str(v.get("role") or "attending").strip(),
                                        str(v["code"]).strip(),
                                    ))
                                elif str(v.get("clinic_id") or v.get("clinicId") or "").strip():
                                    entries.append((
                                        str(v.get("clinic_id") or v.get("clinicId")).strip()[:64],
                                        str(v.get("role") or "attending").strip(),
                                        key_str,
                                    ))
                except Exception:
                    pass
            else:
                for token_part in raw_map.split(","):
                    bits = [b.strip() for b in token_part.split(":") if b.strip()]
                    if len(bits) == 2:
                        entries.append((bits[0][:64], "attending", bits[1]))
                    elif len(bits) >= 3:
                        entries.append((bits[0][:64], bits[1], ":".join(bits[2:])))
            for cid, role_val, code_val in entries:
                if code_val and hmac.compare_digest(clean, code_val):
                    safe_role = role_val if role_val in valid_roles else "attending"
                    return (cid, safe_role)

        default_code = (self.DOCTOR_INVITE_CODE or "").strip()
        if default_code and hmac.compare_digest(clean, default_code):
            return ("default-clinic", "attending")
        return None


settings = Settings()


def _allowed_proxy_hosts(request) -> set:
    hosts = {"localhost", "127.0.0.1", "[::1]"}
    req_host = (urlsplit(str(request.base_url)).hostname or "").lower()
    if req_host:
        hosts.add(req_host)
    for origin in (settings.CORS_ORIGINS or []):
        try:
            h = (urlsplit(origin).hostname or "").lower()
            if h:
                hosts.add(h)
        except Exception:
            pass
    raw_cfg = settings.ALLOWED_PUBLIC_HOSTS if settings.ALLOWED_PUBLIC_HOSTS else os.getenv("ALLOWED_PUBLIC_HOSTS", "")
    if isinstance(raw_cfg, (list, tuple, set)):
        parts = [str(item) for item in raw_cfg]
    else:
        parts = str(raw_cfg or "").split(",")
    for part in parts:
        p = part.strip().lower().split(":")[0]
        if p:
            hosts.add(p)
    return hosts


def resolve_public_base_url(request) -> str:
    """
    Returns externally reachable HTTPS/HTTP origin for generated signed media/PDF URLs.
    Honors configured PUBLIC_BASE_URL first, then proxy X-Forwarded-Proto/Host headers
    when TRUST_PROXY_HEADERS is enabled (or peer is loopback in dev), validating
    forwarded hosts against allowed origins to block Host-header injection.
    """
    if settings.PUBLIC_BASE_URL:
        return settings.PUBLIC_BASE_URL
    base = str(request.base_url).rstrip("/")
    parts = urlsplit(base)
    scheme = parts.scheme or "http"
    netloc = parts.netloc
    peer = request.client.host if (getattr(request, "client", None) and request.client.host) else ""
    trust_proxy = settings.TRUST_PROXY_HEADERS or (not settings.IS_PRODUCTION and peer in ("127.0.0.1", "::1"))
    if trust_proxy and hasattr(request, "headers"):
        raw_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
        if raw_proto in ("http", "https"):
            scheme = raw_proto
        raw_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
        if raw_host and "/" not in raw_host and " " not in raw_host and "@" not in raw_host:
            cand_hostname = (urlsplit(f"{scheme}://{raw_host}").hostname or "").lower()
            if cand_hostname and cand_hostname in _allowed_proxy_hosts(request):
                netloc = raw_host
    if not netloc:
        return base
    return urlunsplit((scheme, netloc, parts.path.rstrip("/"), "", "")).rstrip("/")
