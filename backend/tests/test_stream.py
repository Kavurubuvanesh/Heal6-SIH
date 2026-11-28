import json
import os
import sys
import time
from fastapi.testclient import TestClient

# Ensure UTF-8 output encoding on Windows console
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

# Ensure backend directory is in python path
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.main import app
from app.core.security import create_access_token


def test_websocket_pipeline():
    """In-process authenticated WebSocket handshake + PING/PONG heartbeat verification."""
    client = TestClient(app)
    token = create_access_token(
        data={
            "sub": "dr.sharma@heal6.health",
            "name": "Dr. Aravind Sharma, MD",
            "role": "Attending Podiatric & DFU Specialist",
            "department": "Endocrinology & DFU Specialist",
        }
    )
    with client.websocket_connect(f"/api/v1/stream/ws/triage?token={token}") as ws:
        handshake = ws.receive_json()
        assert handshake.get("type") == "CONNECTION_ESTABLISHED"
        assert handshake.get("status") == "STREAMING_ACTIVE"

        ts = int(time.time() * 1000)
        ws.send_text(json.dumps({"type": "PING", "timestamp": ts}))
        pong = ws.receive_json()
        assert pong.get("type") == "PONG"
        assert pong.get("clientTimestamp") == ts
        assert isinstance(pong.get("serverTimestamp"), (int, float))


if __name__ == "__main__":
    test_websocket_pipeline()
    print("🎉 WEBSOCKET STREAMING TEST PASSED!")
