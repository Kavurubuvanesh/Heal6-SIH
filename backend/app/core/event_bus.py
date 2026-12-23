import asyncio
import json
import logging
import time
from typing import List, Dict, Any, Optional
from fastapi import WebSocket, WebSocketDisconnect

from app.core.config import settings

logger = logging.getLogger("heal6.event_bus")
_REDIS_CHANNEL = "heal6:triage_events"


def _norm_clinic(clinic_id: Optional[str]) -> str:
    return str(clinic_id or "default-clinic").strip()[:64] or "default-clinic"


class EventBus:
    """
    Enterprise Real-Time Event Bus & Connection Manager.
    Coordinates bidirectional WebSockets and Server-Sent Events (SSE) for sub-50ms clinical
    telemetry streaming. Automatically fans out across multiple Uvicorn workers via Redis
    Pub/Sub when `REDIS_URL` is configured, with seamless in-memory fallback locally.
    All connections and broadcasts are strictly isolated per `clinic_id`.
    """
    def __init__(self):
        self.active_websockets: Dict[WebSocket, str] = {}
        self.sse_queues: Dict[asyncio.Queue, str] = {}
        self._lock = asyncio.Lock()
        self._redis_pub = None
        self._redis_sub_task: Optional[asyncio.Task] = None
        self._redis_enabled = False

    async def start_redis_subscriber(self) -> None:
        """Starts auto-reconnecting background Redis Pub/Sub fanout listener if REDIS_URL is configured."""
        if not settings.REDIS_URL or self._redis_sub_task is not None:
            return
        try:
            import redis.asyncio as aioredis
        except Exception as err:
            logger.warning(f"redis.asyncio unavailable, using local single-worker mode: {err}")
            return

        async def _ensure_pub():
            if self._redis_pub is not None:
                return
            client = aioredis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=2.0,
                socket_timeout=2.0,
                socket_keepalive=True,
                health_check_interval=30,
            )
            await client.ping()
            self._redis_pub = client

        try:
            await _ensure_pub()
            self._redis_enabled = True
        except Exception as err:
            logger.warning(f"EventBus initial Redis connect failed (will auto-reconnect in background): {err}")
            self._redis_enabled = False
            self._redis_pub = None

        async def _listen_loop():
            backoff_schedule = (1, 2, 5, 15, 30)
            attempt = 0
            while True:
                sub_client = None
                pubsub = None
                try:
                    await _ensure_pub()
                    sub_client = aioredis.from_url(
                        settings.REDIS_URL,
                        decode_responses=True,
                        socket_connect_timeout=2.0,
                        socket_keepalive=True,
                        health_check_interval=30,
                    )
                    pubsub = sub_client.pubsub()
                    await pubsub.subscribe(_REDIS_CHANNEL)
                    self._redis_enabled = True
                    attempt = 0
                    async for raw_msg in pubsub.listen():
                        if raw_msg and raw_msg.get("type") == "message":
                            data_str = raw_msg.get("data")
                            if isinstance(data_str, str):
                                await self._dispatch_local_json(data_str)
                    raise ConnectionError("Redis Pub/Sub stream ended unexpectedly")
                except asyncio.CancelledError:
                    break
                except Exception as err:
                    self._redis_enabled = False
                    if self._redis_pub is not None:
                        try:
                            await self._redis_pub.aclose()
                        except Exception:
                            pass
                        self._redis_pub = None
                    delay = backoff_schedule[min(attempt, len(backoff_schedule) - 1)]
                    attempt += 1
                    logger.warning(f"Redis Pub/Sub listener reconnecting in {delay}s: {err}")
                    try:
                        await asyncio.sleep(delay)
                    except asyncio.CancelledError:
                        break
                finally:
                    try:
                        if pubsub is not None:
                            await pubsub.unsubscribe(_REDIS_CHANNEL)
                    except Exception:
                        pass
                    try:
                        if sub_client is not None:
                            await sub_client.aclose()
                    except Exception:
                        pass

        self._redis_sub_task = asyncio.create_task(_listen_loop())
        logger.info("EventBus Redis Pub/Sub multi-worker fanout task started.")

    async def stop_redis_subscriber(self) -> None:
        if self._redis_sub_task is not None:
            self._redis_sub_task.cancel()
            try:
                await self._redis_sub_task
            except Exception:
                pass
            self._redis_sub_task = None
        if self._redis_pub is not None:
            try:
                await self._redis_pub.aclose()
            except Exception:
                pass
            self._redis_pub = None
        self._redis_enabled = False

    async def connect_ws(self, websocket: WebSocket, clinic_id: str = "default-clinic"):
        """Accepts and registers a new clinic-scoped clinician WebSocket connection."""
        clinic = _norm_clinic(clinic_id)
        await websocket.accept()
        async with self._lock:
            self.active_websockets[websocket] = clinic
        logger.info(f"⚡ [WS CONNECT] Clinician terminal connected (clinic={clinic}). Total active: {len(self.active_websockets)}")

        # Send initial connection handshake
        await websocket.send_json({
            "type": "CONNECTION_ESTABLISHED",
            "protocol": "WebSocket",
            "status": "STREAMING_ACTIVE",
            "channel": "heal6_triage_stream",
            "clinicId": clinic,
        })

    async def disconnect_ws(self, websocket: WebSocket):
        """Removes a disconnected WebSocket connection."""
        async with self._lock:
            self.active_websockets.pop(websocket, None)
        logger.info(f"🔌 [WS DISCONNECT] Terminal disconnected. Total active: {len(self.active_websockets)}")

    async def register_sse(self, clinic_id: str = "default-clinic") -> asyncio.Queue:
        """Registers a new clinic-scoped bounded SSE client queue."""
        clinic = _norm_clinic(clinic_id)
        queue: asyncio.Queue = asyncio.Queue(maxsize=64)
        async with self._lock:
            self.sse_queues[queue] = clinic
        logger.info(f"📡 [SSE REGISTER] SSE stream client registered (clinic={clinic}). Total: {len(self.sse_queues)}")
        return queue

    async def unregister_sse(self, queue: asyncio.Queue):
        """Unregisters an SSE client queue."""
        async with self._lock:
            self.sse_queues.pop(queue, None)
        logger.info(f"📡 [SSE UNREGISTER] SSE stream client disconnected. Total: {len(self.sse_queues)}")

    async def _dispatch_local_json(self, json_str: str, target_clinic: Optional[str] = None):
        """Dispatches a serialized JSON frame strictly to local subscribers matching `target_clinic`."""
        resolved_raw = target_clinic
        if resolved_raw is None:
            try:
                parsed = json.loads(json_str)
                if isinstance(parsed, dict):
                    resolved_raw = parsed.get("clinicId") or parsed.get("clinic_id")
                    if not resolved_raw and isinstance(parsed.get("data"), dict):
                        resolved_raw = parsed["data"].get("clinicId") or parsed["data"].get("clinic_id")
            except Exception:
                resolved_raw = None
        resolved_clinic = _norm_clinic(resolved_raw)

        # 1. Dispatch to matching WebSockets outside lock
        async with self._lock:
            ws_targets = [
                ws for ws, ws_clinic in self.active_websockets.items()
                if ws_clinic == resolved_clinic
            ]

        disconnected_ws = []
        for ws in ws_targets:
            try:
                await asyncio.wait_for(ws.send_text(json_str), timeout=5.0)
            except Exception as err:
                logger.warning(f"⚠️ [WS SEND FAILED] {err}, marking for removal.")
                disconnected_ws.append(ws)

        if disconnected_ws:
            async with self._lock:
                for dead_ws in disconnected_ws:
                    self.active_websockets.pop(dead_ws, None)

        # 2. Dispatch to matching SSE Subscribers
        disconnected_sse = []
        async with self._lock:
            for queue, q_clinic in list(self.sse_queues.items()):
                if q_clinic != resolved_clinic:
                    continue
                try:
                    queue.put_nowait(json_str)
                except asyncio.QueueFull:
                    logger.warning("⚠️ [SSE QUEUE FULL] Dropping oldest event for slow subscriber.")
                    try:
                        queue.get_nowait()
                        queue.put_nowait(json_str)
                    except Exception:
                        disconnected_sse.append(queue)
                except Exception:
                    disconnected_sse.append(queue)

            for dead_queue in disconnected_sse:
                self.sse_queues.pop(dead_queue, None)

    async def broadcast(self, event_type: str, payload: Dict[str, Any], clinic_id: Optional[str] = None):
        """
        Broadcasts a clinic-scoped structured event payload across matching WebSockets
        and SSE subscriber queues (across workers when Redis is enabled).
        """
        payload_clinic = None
        if isinstance(payload, dict):
            payload_clinic = payload.get("clinicId") or payload.get("clinic_id")
        target_clinic = _norm_clinic(clinic_id or payload_clinic)
        message = {
            "type": event_type,
            "clinicId": target_clinic,
            "data": payload,
            "timestamp": time.time()
        }
        json_str = json.dumps(message)
        if self._redis_enabled and self._redis_pub is not None:
            try:
                await self._redis_pub.publish(_REDIS_CHANNEL, json_str)
                return
            except Exception as err:
                logger.warning(f"Redis publish failed, falling back to local broadcast: {err}")
        await self._dispatch_local_json(json_str, target_clinic=target_clinic)

    @staticmethod
    def _compact_patient_for_stream(patient_record: dict) -> dict:
        """Strips heavy 3D mesh/duplicate base64 payloads from WS/SSE frames to keep real-time broadcasts fast on 4G/5G."""
        if not isinstance(patient_record, dict):
            return patient_record
        compact = dict(patient_record)
        for heavy_key in ("mesh3d", "gradcamOverlay", "gradcamHeatmap", "depthMapBase64", "image", "aiMaskImage"):
            compact.pop(heavy_key, None)
        if isinstance(compact.get("actionPlan"), dict):
            ap = dict(compact["actionPlan"])
            ap.pop("volumetricMetrology", None)
            ap.pop("gradcamTelemetry", None)
            compact["actionPlan"] = ap
        return compact

    async def broadcast_patient_intake(self, patient_record: dict, clinic_id: Optional[str] = None):
        """Specialized high-priority clinic-scoped broadcast when a patient scan is processed."""
        target_clinic = _norm_clinic(
            clinic_id or (patient_record.get("clinicId") or patient_record.get("clinic_id") if isinstance(patient_record, dict) else None)
        )
        # 1. General queue update event (compacted for low-latency real-time streaming)
        await self.broadcast(
            "PATIENT_INTAKE_PROCESSED",
            self._compact_patient_for_stream(patient_record),
            clinic_id=target_clinic,
        )

        # 2. If SINBAD >= 4 OR promoted to High Risk / Urgent Attention, trigger Emergency Critical Alert broadcast
        sinbad_score = patient_record.get("calculatedSinbad", 0)
        triage_upper = str(patient_record.get("triageLevel") or "").strip().upper()
        is_high_risk_alert = (
            sinbad_score >= 4
            or triage_upper in ("URGENT_ATTENTION", "HIGH RISK", "HIGH RISK / CRITICAL", "CRITICAL SURGICAL EMERGENCY")
        )
        if is_high_risk_alert:
            logger.warning(f"🚨 [CRITICAL ALERT] Broadcasting emergency triage alert for {patient_record.get('id')} (clinic={target_clinic}, SINBAD {sinbad_score})")
            raw_ap = patient_record.get("actionPlan")
            compact_ap = {}
            if isinstance(raw_ap, dict):
                compact_ap = {
                    k: v
                    for k, v in raw_ap.items()
                    if k not in ("volumetricMetrology", "gradcamTelemetry", "reverifyPhotos", "mesh_3d", "depth_map_base64")
                }
            await self.broadcast(
                "CRITICAL_TRIAGE_ALERT",
                {
                    "clinicId": target_clinic,
                    "patientId": patient_record.get("id"),
                    "patientName": patient_record.get("name"),
                    "age": patient_record.get("age"),
                    "sinbadScore": sinbad_score,
                    "triageLevel": patient_record.get("triageLevel", "CRITICAL SURGICAL EMERGENCY"),
                    "woundAreaCm2": patient_record.get("woundAreaCm2"),
                    "locationLabel": patient_record.get("locationLabel"),
                    "actionPlan": compact_ap,
                },
                clinic_id=target_clinic,
            )

    async def broadcast_triage_queue(self, queue: list, clinic_id: str = "default-clinic"):
        """Broadcasts synchronized triage queue strictly to the target clinic."""
        await self.broadcast("TRIAGE_QUEUE_UPDATED", {"queue": queue, "totalCount": len(queue)}, clinic_id=clinic_id)

    async def broadcast_patient_verified(self, patient_id: str, verification_data: dict, clinic_id: str = "default-clinic"):
        """Broadcasts doctor sign-off event strictly to the target clinic."""
        await self.broadcast(
            "PATIENT_VERIFIED",
            {
                "patientId": patient_id,
                "verification": verification_data,
            },
            clinic_id=clinic_id,
        )

    async def broadcast_reverify_requested(self, patient_id: str, notes: str, clinic_id: str = "default-clinic"):
        """Broadcasts patient-initiated re-review request strictly to the target clinic."""
        await self.broadcast(
            "REVERIFY_REQUESTED",
            {
                "patientId": patient_id,
                "patientNotes": notes,
            },
            clinic_id=clinic_id,
        )

    async def broadcast_appointment_requested(self, appointment_data: dict, clinic_id: Optional[str] = None):
        """Broadcasts patient-initiated consultation or priority appointment request strictly to the target clinic."""
        target_clinic = _norm_clinic(
            clinic_id or (appointment_data.get("clinicId") or appointment_data.get("clinic_id") if isinstance(appointment_data, dict) else None)
        )
        await self.broadcast("APPOINTMENT_REQUESTED", appointment_data, clinic_id=target_clinic)

    async def broadcast_patient_updated(self, patient_data: dict, clinic_id: Optional[str] = None):
        """Broadcasts clinician demographic edit or merged record update strictly to the target clinic."""
        target_clinic = _norm_clinic(
            clinic_id or (patient_data.get("clinicId") or patient_data.get("clinic_id") if isinstance(patient_data, dict) else None)
        )
        await self.broadcast("PATIENT_UPDATED", self._compact_patient_for_stream(patient_data), clinic_id=target_clinic)

    async def broadcast_patient_deleted(self, patient_ids: list, clinic_id: str = "default-clinic"):
        """Broadcasts permanent patient deletion or merge source removal strictly to the target clinic."""
        await self.broadcast("PATIENT_DELETED", {"patientIds": patient_ids}, clinic_id=clinic_id)

# Global singleton event bus
event_bus = EventBus()
