"""AWS Lambda entrypoint for ClearPath AI Fog Copilot (AWS SAM HttpApi v2).

Wraps the FastAPI ASGI application with Mangum (`lifespan="off"` for minimal
cold-start latency in Python 3.12 AWS Lambda). Lazily initializes the adapter
on first invocation to avoid Python 3.12 import-time event loop warnings.
"""

from __future__ import annotations

from typing import Any

from mangum import Mangum

from main import app

_mangum_handler: Mangum | None = None


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda HTTP API v2 entrypoint."""
    global _mangum_handler
    if _mangum_handler is None:
        _mangum_handler = Mangum(app, lifespan="off")
    return _mangum_handler(event, context)
