import asyncio
import json
import secrets
import time
from typing import Dict, Any, Optional
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect, Request, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from app.core.event_bus import event_bus
from app.core.security import get_current_doctor, resolve_doctor_from_token, extract_bearer_token

router = APIRouter()

# Short-lived (60s) single-use opaque stream tickets so 24h clinician JWTs never appear in WS/SSE URLs
_STREAM_TICKETS: Dict[str, tuple[Dict[str, Any], float]] = {}
_TICKET_TTL_SECONDS = 60.0


def _purge_expired_tickets(now: float) -> None:
    expired = [k for k, (_, exp) in _STREAM_TICKETS.items() if exp < now]
    for k in expired:
        _STREAM_TICKETS.pop(k, None)


@router.post("/ticket", summary="Mint short-lived single-use stream ticket for WebSocket/SSE")
async def create_stream_ticket(doctor: Dict[str, Any] = Depends(get_current_doctor)):
    now = time.monotonic()
    _purge_expired_tickets(now)
    ticket = secrets.token_urlsafe(32)
    _STREAM_TICKETS[ticket] = (doctor, now + _TICKET_TTL_SECONDS)
    return {"ticket": ticket, "expiresInSeconds": int(_TICKET_TTL_SECONDS)}


async def _authenticate_stream_token(
    ticket_param: Optional[str],
    token_param: Optional[str],
    auth_header: Optional[str],
):
    raw_ticket = (ticket_param or "").strip()
    if raw_ticket:
        now = time.monotonic()
        _purge_expired_tickets(now)
        entry = _STREAM_TICKETS.pop(raw_ticket, None)
        if entry and entry[1] >= now:
            return entry[0]
        return None
    raw_token = (token_param or "").strip() or extract_bearer_token(auth_header)
    if not raw_token:
        return None
    return await run_in_threadpool(resolve_doctor_from_token, raw_token)


# ------------------------------------------------------------------
# 1. WEBSOCKET ENDPOINT: /api/v1/stream/ws/triage (Clinician Ticket/JWT Required)
# ------------------------------------------------------------------
@router.websocket("/ws/triage")
async def websocket_triage_stream(websocket: WebSocket):
    """
    Authenticated bidirectional WebSocket connection for clinician command centers.
    Rejects unauthenticated clients before attaching to the clinical EventBus.
    """
    doctor = await _authenticate_stream_token(
        websocket.query_params.get("ticket"),
        websocket.query_params.get("token"),
        websocket.headers.get("authorization"),
    )
    if not doctor:
        await websocket.close(code=4401, reason="Clinician authentication required")
        return

    await event_bus.connect_ws(websocket)
    try:
        while True:
            data_text = await websocket.receive_text()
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
        await event_bus.disconnect_ws(websocket)
    except Exception:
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

    queue = await event_bus.register_sse()

    async def event_generator():
        try:
            yield f"data: {json.dumps({'type': 'SSE_CONNECTED', 'protocol': 'Server-Sent Events'})}\n\n"
            while True:
                if await request.is_disconnected():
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
