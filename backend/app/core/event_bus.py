import asyncio
import json
import logging
import time
from typing import List, Dict, Any, Set
from fastapi import WebSocket, WebSocketDisconnect

logger = logging.getLogger("heal6.event_bus")

class EventBus:
    """
    Enterprise In-Memory Event Bus & Connection Manager.
    Coordinates bidirectional WebSockets and Server-Sent Events (SSE)
    for sub-50ms clinical telemetry streaming.
    """
    def __init__(self):
        # Active WebSocket connections
        self.active_websockets: Set[WebSocket] = set()
        # Active SSE Subscriber Queues
        self.sse_queues: Set[asyncio.Queue] = set()
        self._lock = asyncio.Lock()

    async def connect_ws(self, websocket: WebSocket):
        """Accepts and registers a new clinician WebSocket connection."""
        await websocket.accept()
        async with self._lock:
            self.active_websockets.add(websocket)
        logger.info(f"⚡ [WS CONNECT] Clinician terminal connected. Total active: {len(self.active_websockets)}")
        
        # Send initial connection handshake
        await websocket.send_json({
            "type": "CONNECTION_ESTABLISHED",
            "protocol": "WebSocket",
            "status": "STREAMING_ACTIVE",
            "channel": "heal6_triage_stream"
        })

    async def disconnect_ws(self, websocket: WebSocket):
        """Removes a disconnected WebSocket connection."""
        async with self._lock:
            self.active_websockets.discard(websocket)
        logger.info(f"🔌 [WS DISCONNECT] Terminal disconnected. Total active: {len(self.active_websockets)}")

    async def register_sse(self) -> asyncio.Queue:
        """Registers a new bounded SSE client queue."""
        queue: asyncio.Queue = asyncio.Queue(maxsize=64)
        async with self._lock:
            self.sse_queues.add(queue)
        logger.info(f"📡 [SSE REGISTER] SSE stream client registered. Total: {len(self.sse_queues)}")
        return queue

    async def unregister_sse(self, queue: asyncio.Queue):
        """Unregisters an SSE client queue."""
        async with self._lock:
            self.sse_queues.discard(queue)
        logger.info(f"📡 [SSE UNREGISTER] SSE stream client disconnected. Total: {len(self.sse_queues)}")

    async def broadcast(self, event_type: str, payload: Dict[str, Any]):
        """
        Broadcasts a structured event payload across all active WebSockets
        and SSE subscriber queues simultaneously without holding locks across I/O.
        """
        message = {
            "type": event_type,
            "data": payload,
            "timestamp": time.time()
        }
        json_str = json.dumps(message)

        # 1. Dispatch to WebSockets outside lock
        async with self._lock:
            ws_targets = list(self.active_websockets)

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
                    self.active_websockets.discard(dead_ws)

        # 2. Dispatch to SSE Subscribers
        disconnected_sse = []
        async with self._lock:
            for queue in list(self.sse_queues):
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
                self.sse_queues.discard(dead_queue)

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

    async def broadcast_patient_intake(self, patient_record: dict):
        """Specialized high-priority broadcast when a patient scan is processed."""
        # 1. General queue update event (compacted for low-latency real-time streaming)
        await self.broadcast("PATIENT_INTAKE_PROCESSED", self._compact_patient_for_stream(patient_record))

        # 2. If SINBAD >= 4, trigger Emergency Critical Alert broadcast
        sinbad_score = patient_record.get("calculatedSinbad", 0)
        if sinbad_score >= 4:
            logger.warning(f"🚨 [CRITICAL ALERT] Broadcasting emergency triage alert for {patient_record.get('id')} (SINBAD {sinbad_score})")
            await self.broadcast("CRITICAL_TRIAGE_ALERT", {
                "patientId": patient_record.get("id"),
                "patientName": patient_record.get("name"),
                "age": patient_record.get("age"),
                "sinbadScore": sinbad_score,
                "triageLevel": patient_record.get("triageLevel", "CRITICAL SURGICAL EMERGENCY"),
                "woundAreaCm2": patient_record.get("woundAreaCm2"),
                "locationLabel": patient_record.get("locationLabel"),
                "actionPlan": patient_record.get("actionPlan", {})
            })

    async def broadcast_triage_queue(self, queue: list):
        """Broadcasts full synchronized triage queue to all consoles."""
        await self.broadcast("TRIAGE_QUEUE_UPDATED", {"queue": queue, "totalCount": len(queue)})

    async def broadcast_patient_verified(self, patient_id: str, verification_data: dict):
        """Broadcasts doctor sign-off event."""
        await self.broadcast("PATIENT_VERIFIED", {
            "patientId": patient_id,
            "verification": verification_data
        })

    async def broadcast_reverify_requested(self, patient_id: str, notes: str):
        """Broadcasts patient-initiated re-review request."""
        await self.broadcast("REVERIFY_REQUESTED", {
            "patientId": patient_id,
            "patientNotes": notes
        })

    async def broadcast_appointment_requested(self, appointment_data: dict):
        """Broadcasts patient-initiated consultation or priority appointment request."""
        await self.broadcast("APPOINTMENT_REQUESTED", appointment_data)

# Global singleton event bus
event_bus = EventBus()
