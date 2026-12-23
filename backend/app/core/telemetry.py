"""
Heal6 Clinical Observability & OpenTelemetry Metrics Engine
Phase 14: Enterprise APM & Prometheus Instrumentation
"""

import time
import os
import re
import threading
import psutil
from typing import Dict, Any, List
import numpy as np

_UUID_SEGMENT_RE = re.compile(r'/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?=/|$)')
_DYNAMIC_SEGMENT_RE = re.compile(r'/(?:DFU|PAT|PT|H6|REP|ASMT|NODE)-[A-Za-z0-9_\-]+|/\d+(?=/|$)')
_MAX_TRACKED_ENDPOINTS = 200


class ClinicalObservabilityRegistry:
    """Thread-safe Enterprise APM and Prometheus Metrics Collector"""

    def __init__(self):
        self._lock = threading.Lock()
        self.start_time = time.time()
        self.request_counts: Dict[str, int] = {}
        self.error_counts: Dict[str, int] = {}
        self.latency_samples: List[float] = []
        self._process = psutil.Process(os.getpid())
        try:
            self._process.cpu_percent(interval=None)
        except Exception:
            pass

        self.tensor_latencies = {
            "convnext_gatekeeper": [],
            "unet_tissue_segmentation": [],
            "photometric_depth": [],
            "thermal_gan": [],
            "database_query": []
        }

    def _get_live_stream_count(self) -> int:
        try:
            from app.core.event_bus import event_bus
            return len(event_bus.active_websockets) + len(event_bus.sse_queues)
        except Exception:
            return 0

    @staticmethod
    def _normalize_path(path: str) -> str:
        clean = _UUID_SEGMENT_RE.sub("/{id}", str(path or "/"))
        clean = _DYNAMIC_SEGMENT_RE.sub("/{id}", clean)
        return clean

    def record_request(self, path: str, method: str, duration_sec: float, status_code: int = 200):
        normalized_path = self._normalize_path(path)
        key = f"{method} {normalized_path}"
        with self._lock:
            if key not in self.request_counts and len(self.request_counts) >= _MAX_TRACKED_ENDPOINTS:
                key = f"{method} /__other__"
            self.request_counts[key] = self.request_counts.get(key, 0) + 1
            if status_code >= 400:
                self.error_counts[key] = self.error_counts.get(key, 0) + 1

            self.latency_samples.append(duration_sec)
            if len(self.latency_samples) > 2000:
                self.latency_samples.pop(0)

    def record_tensor_latency(self, model_name: str, duration_sec: float):
        with self._lock:
            if model_name not in self.tensor_latencies:
                self.tensor_latencies[model_name] = []
            self.tensor_latencies[model_name].append(duration_sec)
            if len(self.tensor_latencies[model_name]) > 500:
                self.tensor_latencies[model_name].pop(0)

    def get_percentiles(self, samples: List[float]) -> Dict[str, float]:
        if not samples:
            return {"p50_ms": 0.0, "p90_ms": 0.0, "p95_ms": 0.0, "p99_ms": 0.0}
        arr = np.array(samples) * 1000.0
        return {
            "p50_ms": round(float(np.percentile(arr, 50)), 1),
            "p90_ms": round(float(np.percentile(arr, 90)), 1),
            "p95_ms": round(float(np.percentile(arr, 95)), 1),
            "p99_ms": round(float(np.percentile(arr, 99)), 1)
        }

    def get_apm_telemetry_summary(self) -> Dict[str, Any]:
        with self._lock:
            total_requests = sum(self.request_counts.values())
            total_errors = sum(self.error_counts.values())
            latency_copy = list(self.latency_samples)
            tensor_copy = {stage: list(samples) for stage, samples in self.tensor_latencies.items()}

        error_rate = (total_errors / max(total_requests, 1)) * 100.0
        percentiles = self.get_percentiles(latency_copy)

        ram_measured = True
        try:
            ram_mb = round(self._process.memory_info().rss / (1024 * 1024), 1)
            cpu_pct = round(self._process.cpu_percent(interval=None), 1)
        except Exception:
            ram_mb = 0.0
            cpu_pct = 0.0
            ram_measured = False

        uptime_sec = round(time.time() - self.start_time, 0)
        active_ws = self._get_live_stream_count()

        stage_breakdown = {stage: self.get_percentiles(samples) for stage, samples in tensor_copy.items()}

        return {
            "uptime_seconds": int(uptime_sec),
            "total_requests": total_requests,
            "error_rate_percent": round(error_rate, 2),
            "system_health": "OPTIMAL" if percentiles["p95_ms"] < 300.0 else "ACTIVE",
            "global_latencies": percentiles,
            "sub_300ms_compliance": percentiles["p95_ms"] < 300.0,
            "stage_breakdown": stage_breakdown,
            "resource_telemetry": {
                "process_ram_mb": ram_mb,
                "process_cpu_percent": cpu_pct,
                "ram_measurement_available": ram_measured,
                "active_websocket_subscribers": active_ws
            }
        }

    def export_prometheus_text(self) -> str:
        active_ws = self._get_live_stream_count()
        with self._lock:
            counts_snapshot = list(self.request_counts.items())
            latency_copy = list(self.latency_samples)
            conv_samples = list(self.tensor_latencies.get("convnext_gatekeeper", []))
            unet_samples = list(self.tensor_latencies.get("unet_tissue_segmentation", []))

        lines = [
            "# HELP heal6_http_requests_total Total number of HTTP requests processed",
            "# TYPE heal6_http_requests_total counter"
        ]
        for endpoint, count in counts_snapshot:
            safe_ep = endpoint.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "")
            lines.append(f'heal6_http_requests_total{{endpoint="{safe_ep}"}} {count}')

        # Prefer genuine ML inference stage latencies when recorded; fall back to request latencies on fresh boot
        n_ml = min(len(conv_samples), len(unet_samples))
        if n_ml > 0:
            combined_ml = [conv_samples[-i] + unet_samples[-i] for i in range(1, n_ml + 1)]
            p95 = self.get_percentiles(combined_ml)["p95_ms"]
        else:
            p95 = self.get_percentiles(latency_copy)["p95_ms"]

        lines.extend([
            "",
            "# HELP heal6_inference_p95_milliseconds 95th percentile ML inference latency in ms",
            "# TYPE heal6_inference_p95_milliseconds gauge",
            f"heal6_inference_p95_milliseconds {p95}",
            "",
            "# HELP heal6_active_websocket_connections Active real-time event streaming clients",
            "# TYPE heal6_active_websocket_connections gauge",
            f"heal6_active_websocket_connections {active_ws}"
        ])

        return "\n".join(lines) + "\n"


clinical_telemetry = ClinicalObservabilityRegistry()


def capture_server_exception(exc: BaseException, context: Dict[str, Any] | None = None) -> None:
    """Forwards caught 500/unhandled server exceptions to Sentry when SENTRY_DSN is configured."""
    try:
        from app.core.config import settings
        if not settings.SENTRY_DSN:
            return
        import sentry_sdk
        with sentry_sdk.push_scope() as scope:
            if context:
                for k, v in context.items():
                    scope.set_tag(str(k), str(v))
            sentry_sdk.capture_exception(exc)
    except Exception:
        pass