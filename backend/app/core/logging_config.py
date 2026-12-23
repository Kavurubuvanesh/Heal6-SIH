"""
Heal6 Structured Logging Configuration
======================================
Emits single-line JSON logs in production (`ENVIRONMENT=production` or `LOG_FORMAT=json`)
for cloud log aggregators (Datadog, CloudWatch, GCP Cloud Logging, Render, Grafana Loki)
and concise human-readable logs in local development.
"""

import json
import logging
import os
from datetime import datetime, timezone


class JsonLogFormatter(logging.Formatter):
    """Formats Python LogRecord instances as single-line structured JSON objects."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exc_info"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging() -> None:
    level_name = (os.getenv("LOG_LEVEL") or "INFO").strip().upper()
    level = getattr(logging, level_name, logging.INFO)
    env = (os.getenv("HEAL6_ENV") or os.getenv("ENVIRONMENT") or "development").strip().lower()
    fmt_mode = (os.getenv("LOG_FORMAT") or ("json" if env in ("prod", "production") else "text")).strip().lower()

    root = logging.getLogger()
    root.setLevel(level)
    if not root.handlers:
        handler = logging.StreamHandler()
        root.addHandler(handler)

    formatter: logging.Formatter = (
        JsonLogFormatter()
        if fmt_mode == "json"
        else logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s")
    )
    for h in root.handlers:
        h.setFormatter(formatter)
