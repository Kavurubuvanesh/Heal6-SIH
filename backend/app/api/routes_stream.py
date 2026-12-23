import asyncio
import json
import logging
import secrets
import threading
import time
from typing import Dict, Any, Optional
from fastapi import APIRouter, Depends, Header, WebSocket, WebSocketDisconnect, Request, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from app.core.config import settings
from app.core.event_bus import event_bus
from app.core.security import (
    decode_access_token,
    extract_bearer_token,
    get_current_doctor,
    is_issued_before_cutoff,
    is_token_jti_revoked_sync,
    resolve_doctor_from_token,
    _is_missing_table_error,
)

logger = logging.getLogger("heal6.stream")
router = APIRouter()

# Short-lived (60s) single-use opaque stream tickets so 24h clinician JWTs never appear in WS/SSE URLs
_STREAM_TICKETS: Dict[str, tuple[Dict[str, Any], float]] = {}
_TICKET_TTL_SECONDS = 60.0
_TICKET_LOCK = threading.Lock()
_REDIS_SYNC_CLIENT = None
_REDIS_RETRY_AFTER = 0.0
_LUA_GETDEL = "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]) end; return v"


def _get_redis_ticket_client():
    global _REDIS_SYNC_CLIENT, _REDIS_RETRY_AFTER
    if not settings.REDIS_URL:
        return None
    if time.monotonic() < _REDIS_RETRY_AFTER:
        return None
    with _TICKET_LOCK:
        if _REDIS_SYNC_CLIENT is not None:
            return _REDIS_SYNC_CLIENT
        try:
            import redis
            client = redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=0.5,
                socket_timeout=0.5,
            )
            client.ping()
            _REDIS_SYNC_CLIENT = client
            return _REDIS_SYNC_CLIENT
        except Exception as err:
            logger.warning(f"Redis stream ticket client unavailable, falling back to local memory: {err}")
            _REDIS_SYNC_CLIENT = None
            _REDIS_RETRY_AFTER = time.monotonic() + 30.0
            return None


def _purge_expired_tickets_locked(now: float) -> None:
    expired = [k for k, (_, exp) in _STREAM_TICKETS.items() if exp < now]
    for k in expired:
        _STREAM_TICKETS.pop(k, None)


def _store_stream_ticket_sync(ticket: str, actor_info: Dict[str, Any]) -> None:
    global _REDIS_SYNC_CLIENT, _REDIS_RETRY_AFTER
    client = _get_redis_ticket_client()
    if client is not None:
        try:
            client.setex(f"heal6:stream_ticket:{ticket}", int(_TICKET_TTL_SECONDS), json.dumps(actor_info))
            return
        except Exception as err:
            logger.warning(f"Redis ticket store failed, using local memory fallback: {err}")
            with _TICKET_LOCK:
                _REDIS_SYNC_CLIENT = None
                _REDIS_RETRY_AFTER = time.monotonic() + 30.0
    now = time.monotonic()
    with _TICKET_LOCK:
        _purge_expired_tickets_locked(now)
        _STREAM_TICKETS[ticket] = (actor_info, now + _TICKET_TTL_SECONDS)


def _consume_stream_ticket_sync(ticket: str) -> Optional[Dict[str, Any]]:
    global _REDIS_SYNC_CLIENT, _REDIS_RETRY_AFTER
    client = _get_redis_ticket_client()
    if client is not None:
        key = f"heal6:stream_ticket:{ticket}"
        raw = None
        try:
            if hasattr(client, "getdel"):
                try:
                    raw = client.getdel(key)
                except Exception as getdel_err:
                    # Redis < 6.2 rejects GETDEL with ResponseError: unknown command 'GETDEL'
                    if "getdel" in str(getdel_err).lower() or "unknown command" in str(getdel_err).lower():
                        raw = client.eval(_LUA_GETDEL, 1, key)
                    else:
                        raise
            else:
                raw = client.eval(_LUA_GETDEL, 1, key)
            if raw:
                return json.loads(raw)
        except Exception as err:
            logger.warning(f"Redis ticket consume failed, checking local fallback: {err}")
            with _TICKET_LOCK:
                _REDIS_SYNC_CLIENT = None
                _REDIS_RETRY_AFTER = time.monotonic() + 30.0
    now = time.monotonic()
    with _TICKET_LOCK:
        _purge_expired_tickets_locked(now)
        entry = _STREAM_TICKETS.pop(ticket, None)
        if entry and entry[1] >= now:
            return entry[0]
    return None


def _is_stream_session_still_valid_sync(actor_info: Optional[Dict[str, Any]]) -> bool:
    """Re-validates active WS/SSE stream session against expiry, JTI revocation, and password reset."""
    if not actor_info:
        return False
    claims = actor_info.get("_session_claims") if isinstance(actor_info, dict) else None
    if not isinstance(claims, dict):
        return True
    exp = claims.get("exp")
    if exp is not None:
        try:
            if float(exp) < time.time():
                return False
        except Exception:
            return False
    if is_token_jti_revoked_sync(claims):
        return False
    email_key = str(claims.get("sub") or actor_info.get("email") or "").strip().lower()
    if email_key:
        try:
            from app.db.patient_db import fetchone
            u_row = fetchone(
                "SELECT tokens_invalidated_before, is_active FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?)) AND auth_provider = 'doctor' LIMIT 1",
                (email_key,),
            )
            if u_row:
                if u_row["is_active"] is not None and int(u_row["is_active"]) == 0:
                    return False
                if u_row["tokens_invalidated_before"]:
                    if is_issued_before_cutoff(claims, str(u_row["tokens_invalidated_before"])):
                        return False
        except Exception as exc:
            if not _is_missing_table_error(exc):
                return False
    return True


@router.post("/ticket", summary="Mint short-lived single-use stream ticket for WebSocket/SSE")
async def create_stream_ticket(
    authorization: Optional[str] = Header(default=None),
    doctor: Dict[str, Any] = Depends(get_current_doctor),
):
    ticket = secrets.token_urlsafe(32)
    bearer = extract_bearer_token(authorization)
    claims = decode_access_token(bearer) if bearer else None
    ticket_payload = dict(doctor)
    if isinstance(claims, dict):
        ticket_payload["_session_claims"] = {
            "sub": claims.get("sub"),
            "jti": claims.get("jti"),
            "exp": claims.get("exp"),
            "iat": claims.get("iat"),
            "iat_ms": claims.get("iat_ms"),
        }
    await run_in_threadpool(_store_stream_ticket_sync, ticket, ticket_payload)
    return {"ticket": ticket, "expiresInSeconds": int(_TICKET_TTL_SECONDS)}


async def _authenticate_stream_token(
    ticket_param: Optional[str],
    token_param: Optional[str],
    auth_header: Optional[str],
):
    raw_ticket = (ticket_param or "").strip()
    if raw_ticket:
        actor = await run_in_threadpool(_consume_stream_ticket_sync, raw_ticket)
        if actor and not await run_in_threadpool(_is_stream_session_still_valid_sync, actor):
            return None
        return actor
    header_token = extract_bearer_token(auth_header)
    if header_token:
        doc = await run_in_threadpool(resolve_doctor_from_token, header_token)
        if doc:
            claims = decode_access_token(header_token) or {}
            doc["_session_claims"] = claims
        return doc
    raw_query_token = (token_param or "").strip()
    if raw_query_token and settings.ALLOW_QUERY_JWT_STREAM:
        doc = await run_in_threadpool(resolve_doctor_from_token, raw_query_token)
        if doc:
            claims = decode_access_token(raw_query_token) or {}
            doc["_session_claims"] = claims
        return doc
    return None


# ------------------------------------------------------------------
# 1. WEBSOCKET ENDPOINT: /api/v1/stream/ws/triage (Clinician Ticket/JWT Required)
# ------------------------------------------------------------------
@router.websocket("/ws/triage")
async def websocket_triage_stream(websocket: WebSocket):
    """
    Authenticated bidirectional WebSocket connection for clinician command centers.
    Rejects unauthenticated clients before attaching to the clinical EventBus and
    periodically re-validates session revocation/expiration while connected.
    """
    doctor = await _authenticate_stream_token(
        websocket.query_params.get("ticket"),
        websocket.query_params.get("token"),
        websocket.headers.get("authorization"),
    )
    if not doctor:
        await websocket.close(code=4401, reason="Clinician authentication required")
        return

    await event_bus.connect_ws(websocket, clinic_id=str(doctor.get("clinic_id") or "default-clinic"))
    try:
        while True:
            try:
                data_text = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            except asyncio.TimeoutError:
                still_valid = await run_in_threadpool(_is_stream_session_still_valid_sync, doctor)
                if not still_valid:
                    await websocket.close(code=4401, reason="Session expired or revoked")
                    break
                continue

            still_valid = await run_in_threadpool(_is_stream_session_still_valid_sync, doctor)
            if not still_valid:
                await websocket.close(code=4401, reason="Session expired or revoked")
                break

            try:
                msg = json.loads(data_text)
                if msg.get("type") == "PING":
                    await websocket.send_json({
                        "type": "PONG",
                        "clientTimestamp": msg.get("timestamp"),
                        "serverTimestamp": time.time()
                    })
            except json.JSONDecodeError:
                pass
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await event_bus.disconnect_ws(websocket)


# ------------------------------------------------------------------
# 2. SERVER-SENT EVENTS (SSE) ENDPOINT: /api/v1/stream/events/triage (Clinician JWT Required)
# ------------------------------------------------------------------
@router.get("/events/triage")
async def sse_triage_stream(request: Request):
    """
    Authenticated Server-Sent Events (SSE) fallback stream for clinician workstations.
    """
    doctor = await _authenticate_stream_token(
        request.query_params.get("ticket"),
        request.query_params.get("token"),
        request.headers.get("authorization"),
    )
    if not doctor:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Clinician authentication required to subscribe to live triage alerts.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    queue = await event_bus.register_sse(clinic_id=str(doctor.get("clinic_id") or "default-clinic"))

    async def event_generator():
        try:
            yield f"data: {json.dumps({'type': 'SSE_CONNECTED', 'protocol': 'Server-Sent Events'})}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                if not await run_in_threadpool(_is_stream_session_still_valid_sync, doctor):
                    yield f"data: {json.dumps({'type': 'SESSION_REVOKED', 'reason': 'Session expired or signed out'})}\n\n"
                    break
                try:
                    message_str = await asyncio.wait_for(queue.get(), timeout=20.0)
                    yield f"data: {message_str}\n\n"
                except asyncio.TimeoutError:
                    yield ": heartbeat keep-alive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            await event_bus.unregister_sse(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )
