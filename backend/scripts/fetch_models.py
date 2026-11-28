"""
CLI helper for Docker builds / cloud CI to download Heal6 PyTorch model weights
from cloud object storage (R2 / Supabase / S3 / Hugging Face) before startup.

Usage:
  HEAL6_MODELS_BASE_URL=https://... python scripts/fetch_models.py
"""

import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.ml_engine.model_registry import ensure_models_present


def main() -> int:
    result = ensure_models_present()
    print(f"[Heal6 Models] Downloaded: {result['downloaded']} | Missing: {result['missing']}")
    if result["errors"]:
        for err in result["errors"]:
            print(f"[Heal6 Models ERROR] {err}", file=sys.stderr)
    if not result["ready"]:
        print(
            "Model weights missing. Set HEAL6_MODELS_BASE_URL (or HEAL6_CONVNEXT_URL + HEAL6_UNETPP_URL) "
            "or mount weights before deploying.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
