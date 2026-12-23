"""
In-memory sliding-window per-IP rate limiter middleware for Heal6 FastAPI.
Protects authentication endpoints against brute-force attacks and ML/benchmark
endpoints against denial-of-service floods.
"""

import hashlib
import ipaddress
import os
import time
import threading
from collections import defaultdict, deque
from typing import Optional, Tuple
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

_MAX_TRACKED_KEYS = 10_000


class SlidingWindowRateLimiter:
    def __init__(self):
        self._buckets = defaultdict(deque)
        self._lock = threading.Lock()
        self._redis_lock = threading.Lock()
        self._last_evict = time.monotonic()
        self._redis = None
        self._redis_retry_after: float = 0.0
        self._async_redis = None
        self._async_redis_retry_after: float = 0.0

    def _get_redis(self):
        if not settings.REDIS_URL:
            return None
        now = time.monotonic()
        with self._redis_lock:
            if self._redis is not None:
                return self._redis
            if now < self._redis_retry_after:
                return None
            try:
                import redis
                self._redis = redis.from_url(
                    settings.REDIS_URL,
                    decode_responses=True,
                    socket_connect_timeout=0.5,
                    socket_timeout=0.5,
                )
            except Exception:
                self._redis = None
                self._redis_retry_after = now + 30.0
            return self._redis

    def _get_async_redis(self):
        if not settings.REDIS_URL:
            return None
        now = time.monotonic()
        if self._async_redis is not None:
            return self._async_redis
        if now < self._async_redis_retry_after:
            return None
        try:
            import redis.asyncio as aioredis
            self._async_redis = aioredis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=0.5,
                socket_timeout=0.5,
            )
        except Exception:
            self._async_redis = None
            self._async_redis_retry_after = now + 30.0
        return self._async_redis

    def _evict_stale_locked(self, now: float, max_age: float = 120.0):
        if len(self._buckets) < 500 and (now - self._last_evict) < 60.0:
            return
        self._last_evict = now
        stale_keys = [
            k for k, q in self._buckets.items()
            if not q or (now - q[-1]) > max_age
        ]
        for k in stale_keys:
            self._buckets.pop(k, None)
        # Hard cap to prevent OOM DoS under spoofed/distributed IP floods
        if len(self._buckets) > _MAX_TRACKED_KEYS:
            ordered = sorted(self._buckets.items(), key=lambda kv: kv[1][-1] if kv[1] else 0.0)
            for k, _ in ordered[: len(self._buckets) - (_MAX_TRACKED_KEYS // 2)]:
                self._buckets.pop(k, None)

    def _check_memory(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            self._evict_stale_locked(now, max_age=max(120.0, float(window_seconds) * 2))
            q = self._buckets[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                return False, retry_after
            q.append(now)
            return True, 0

    def check(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        # Shared multi-worker Redis atomic counter when REDIS_URL is configured
        r_client = self._get_redis()
        if r_client is not None:
            try:
                win_bucket = int(time.time() // max(1, window_seconds))
                r_key = f"heal6:rl:{key}:{win_bucket}"
                pipe = r_client.pipeline()
                pipe.incr(r_key)
                pipe.expire(r_key, window_seconds + 2)
                count = int(pipe.execute()[0])
                if count > limit:
                    ttl = int(r_client.ttl(r_key) or window_seconds)
                    return False, max(1, ttl)
                return True, 0
            except Exception:
                with self._redis_lock:
                    self._redis = None
                    self._redis_retry_after = time.monotonic() + 30.0
        return self._check_memory(key, limit, window_seconds)

    async def check_async(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        """Non-blocking async rate-limit check using redis.asyncio with 30s circuit-breaker cooldown."""
        r_client = self._get_async_redis()
        if r_client is not None:
            try:
                win_bucket = int(time.time() // max(1, window_seconds))
                r_key = f"heal6:rl:{key}:{win_bucket}"
                pipe = r_client.pipeline()
                pipe.incr(r_key)
                pipe.expire(r_key, window_seconds + 2)
                res = await pipe.execute()
                count = int(res[0])
                if count > limit:
                    ttl = int(await r_client.ttl(r_key) or window_seconds)
                    return False, max(1, ttl)
                return True, 0
            except Exception:
                try:
                    await r_client.aclose()
                except Exception:
                    pass
                self._async_redis = None
                self._async_redis_retry_after = time.monotonic() + 30.0
        return self._check_memory(key, limit, window_seconds)

    def _is_limited_memory(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        """Read-only sliding-window check that never increments or appends a hit."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            q = self._buckets.get(key)
            if not q:
                return False, 0
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                return True, retry_after
            return False, 0

    async def is_limited_async(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        """Read-only lockout check before verifying secrets (never increments the counter)."""
        r_client = self._get_async_redis()
        if r_client is not None:
            try:
                win_bucket = int(time.time() // max(1, window_seconds))
                r_key = f"heal6:rl:{key}:{win_bucket}"
                raw_cnt = await r_client.get(r_key)
                if raw_cnt is not None and int(raw_cnt) >= limit:
                    ttl = int(await r_client.ttl(r_key) or window_seconds)
                    return True, max(1, ttl)
                return False, 0
            except Exception:
                try:
                    await r_client.aclose()
                except Exception:
                    pass
                self._async_redis = None
                self._async_redis_retry_after = time.monotonic() + 30.0
        return self._is_limited_memory(key, limit, window_seconds)

    def reset(self):
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def _validate_ip(raw: str) -> Optional[str]:
    candidate = (raw or "").strip()
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def _client_ip(request: Request) -> str:
    peer = request.client.host if (request.client and request.client.host) else "unknown"
    # Extract real client IP cleanly behind 1..N trusted reverse proxies (Render/Railway/Cloudflare/Nginx)
    trust_proxy = settings.TRUST_PROXY_HEADERS or (not settings.IS_PRODUCTION and peer in ("127.0.0.1", "::1"))
    if trust_proxy:
        fwd = request.headers.get("x-forwarded-for", "")
        if fwd:
            hops = [h.strip() for h in fwd.split(",") if h.strip()]
            if hops:
                idx = max(0, len(hops) - max(1, settings.TRUSTED_PROXY_COUNT))
                valid_hop = _validate_ip(hops[idx])
                if valid_hop:
                    return valid_hop
        valid_real = _validate_ip(request.headers.get("x-real-ip") or "")
        if valid_real:
            return valid_real
    return peer


def _rate_limit_subject(request: Request, bucket: str) -> str:
    """
    CGNAT-safe key: authenticated endpoints key by cryptographically verified JWT
    actor ID (ignoring unverified/fake Authorization strings), while public/auth/lookup
    buckets ALWAYS key strictly by proxy-validated client IP so rotating fake Bearer
    headers can never bypass brute-force throttling.
    """
    if bucket in ("auth", "lookup"):
        return f"ip:{_client_ip(request)}"

    auth = (request.headers.get("authorization") or "").strip()
    if auth.lower().startswith("bearer ") and len(auth) > 20:
        from app.core.security import decode_access_token
        payload = decode_access_token(auth[7:].strip())
        if payload and payload.get("typ") != "media":
            actor = payload.get("patient_id") or payload.get("sub")
            if actor:
                role = str(payload.get("role") or "auth").strip()[:24]
                return f"usr:{role}:{actor}"
    return f"ip:{_client_ip(request)}"


def _policy_for_path(path: str, method: str) -> Tuple[str, int, int]:
    """Returns (bucket_name, max_requests, window_seconds)."""
    if method == "OPTIONS":
        return ("exempt", 0, 0)
    if path in ("/health", "/api/v1/health", "/ready", "/api/v1/ready"):
        return ("health", 300, 60)
    if path.startswith("/api/v1/auth/") and method == "POST":
        # CGNAT-safe burst ceiling for shared carrier/clinic IPs while still blocking brute force
        return ("auth", 30, 60)
    if path == "/api/v1/screenings/lookup" and method == "POST":
        return ("lookup", 20, 60)
    if path.endswith("/reverify") and method == "POST":
        return ("reverify", 15, 60)
    if (path == "/api/v1/auth/account" or path.startswith("/api/v1/screenings/walkin/")) and method == "DELETE":
        return ("delete_phi", 10, 60)
    if path in (
        "/api/v1/screenings",
        "/api/v1/sinbad/analyze-wound",
        "/api/v1/telemetry/benchmark",
        "/api/v1/thermal/predict",
        "/api/v1/thermal/predict-base64",
    ) and method == "POST":
        return ("ml_heavy", 30, 60)
    return ("general", 300, 60)


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        bucket, limit, window = _policy_for_path(request.url.path, request.method)
        if bucket != "exempt" and limit > 0:
            subject = _rate_limit_subject(request, bucket)
            allowed, retry_after = await rate_limiter.check_async(f"{bucket}:{subject}", limit, window)
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": "Too many requests. Please slow down and try again shortly.",
                        "retryAfterSeconds": retry_after,
                    },
                    headers={"Retry-After": str(retry_after)},
                )
        return await call_next(request)
