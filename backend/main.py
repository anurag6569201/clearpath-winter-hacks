"""ClearPath AI — FastAPI + AWS Strands Agents + AWS Lambda Powertools Backend.

Endpoints:
  - GET  /api/health
  - GET  /api/capabilities
  - POST /api/copilot/analyze          (Sync JSON: CopilotDonePayload + tool_trace)
  - POST /api/copilot/analyze/stream   (SSE text/event-stream: tool_call, tool_result, text_delta, done)
  - GET  /api/beacons                  (Lists active 2h TTL Fog Patch Beacons)
  - POST /api/beacons                  (Creates manual Fog Patch Beacon)
"""

from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

# Ensure .env + Powertools env defaults are loaded before Powertools initialization
from config import get_settings, load_environment

load_environment()

from aws_lambda_powertools import Logger, Metrics
from aws_lambda_powertools.metrics import MetricUnit

from aws_services.beacon_store import get_beacon_store
from aws_services.open_world import get_open_world_context, search_places
from copilot.agent import run_copilot_analysis_sync, stream_copilot_analysis
from copilot.model_factory import detect_provider_info

IST = timezone(timedelta(hours=5, minutes=30))

_boot_settings = get_settings()
logger = Logger(service=_boot_settings.powertools_service_name)
metrics = Metrics(
    namespace=_boot_settings.powertools_metrics_namespace,
    service=_boot_settings.powertools_service_name,
)

app = FastAPI(
    title="ClearPath AI — AWS Strands Winter Fog Copilot API",
    version="1.0.0",
    description=(
        "Real-time Edge-to-AWS winter highway fog safety copilot powered by "
        "AWS Strands Agents SDK, Powertools for AWS Lambda, and optional "
        "Amazon Bedrock, Rekognition, Polly, and DynamoDB."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic Request Models (Locked to frontend/src/types/clearpath.ts)
# ---------------------------------------------------------------------------

IMDCategoryLiteral = Literal["VERY_DENSE", "DENSE", "MODERATE", "SHALLOW", "CLEAR"]
CopilotLanguageLiteral = Literal["en-IN", "hi-IN"]


class CopilotTelemetryPayload(BaseModel):
    visibility_m: float = Field(..., ge=1.0, le=5000.0)
    imd_category: IMDCategoryLiteral = "DENSE"
    fog_density_pct: float = Field(..., ge=0.0, le=100.0)
    contrast_gain_pct: float = 0.0
    raw_rms_contrast: float = 0.15
    defog_rms_contrast: float = 0.35
    raw_edge_density_pct: float = 18.0
    defog_edge_density_pct: float = 55.0
    saturation_clip_pct: float | None = None
    brake_lights_detected: int = Field(default=0, ge=0)
    corridor_confidence: float | None = None
    fps: float = 60.0
    frame_ms: float = 2.8
    airlight_rgb: tuple[float, float, float] | None = None


class CopilotAnalyzeRequest(BaseModel):
    telemetry: CopilotTelemetryPayload
    corridor: str = "Current Road · Any Path"
    language: CopilotLanguageLiteral = "en-IN"
    defogged_jpeg_b64: str | None = None
    raw_jpeg_b64: str | None = None
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)


class CreateBeaconRequest(BaseModel):
    corridor: str = Field(..., min_length=2, max_length=160)
    visibility_m: float = Field(..., ge=1.0, le=5000.0)
    imd_category: IMDCategoryLiteral = "VERY_DENSE"
    fog_density_pct: float = Field(..., ge=0.0, le=100.0)
    summary: str = Field(..., min_length=3, max_length=280)
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)


# ---------------------------------------------------------------------------
# AWS Lambda Powertools Observability Middleware + EMF Helper
# ---------------------------------------------------------------------------


def _emit_copilot_emf_metrics(telemetry: CopilotTelemetryPayload, provider: str) -> None:
    """Emit CloudWatch Embedded Metric Format (EMF) fog safety metrics via Powertools."""
    emf = Metrics(
        namespace="ClearPath/WinterFog",
        service="fog-copilot",
    )
    emf.add_dimension(name="Provider", value=provider)
    emf.add_dimension(name="IMDCategory", value=telemetry.imd_category)
    emf.add_metric(
        name="FogDensityPercent",
        unit=MetricUnit.Percent,
        value=round(float(telemetry.fog_density_pct), 2),
    )
    emf.add_metric(
        name="EstimatedVisibilityMeters",
        unit=MetricUnit.Count,
        value=round(float(telemetry.visibility_m), 2),
    )
    emf.add_metric(
        name="ContrastRecoveryGainPct",
        unit=MetricUnit.Percent,
        value=round(float(telemetry.contrast_gain_pct), 2),
    )
    emf.add_metric(
        name="CopilotAnalysisCount",
        unit=MetricUnit.Count,
        value=1,
    )
    emf.flush_metrics(raise_on_empty_metrics=False)


@app.middleware("http")
async def powertools_observability_middleware(request: Request, call_next):
    started = time.perf_counter()
    metrics.clear_metrics()
    try:
        response = await call_next(request)
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        metrics.add_metric(name="ApiRequests", unit=MetricUnit.Count, value=1)
        logger.info(
            "http_request",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": elapsed_ms,
            },
        )
        return response
    finally:
        metrics.flush_metrics(raise_on_empty_metrics=False)


# ---------------------------------------------------------------------------
# SSE Formatting Helper
# ---------------------------------------------------------------------------


def _format_sse(event_name: str, data: dict[str, Any]) -> str:
    payload = json.dumps(data, ensure_ascii=False)
    return f"event: {event_name}\ndata: {payload}\n\n"


# ---------------------------------------------------------------------------
# REST & SSE API Routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
async def health_check() -> dict[str, Any]:
    settings = get_settings()
    provider_info = detect_provider_info(settings)
    return {
        "status": "ok",
        "service": "clearpath-fog-copilot",
        "strands_sdk_version": settings.strands_sdk_version,
        "provider": provider_info.provider,
        "model_id": provider_info.model_id,
        "aws_region": settings.aws_region,
        "timestamp_ist": datetime.now(IST).isoformat(timespec="seconds"),
    }


@app.get("/api/capabilities")
async def get_capabilities() -> dict[str, Any]:
    settings = get_settings()
    provider_info = detect_provider_info(settings)
    return {
        "strands_sdk_version": settings.strands_sdk_version,
        "provider": provider_info.provider,
        "model_id": provider_info.model_id,
        "aws_region": settings.aws_region,
        "bedrock_enabled": settings.bedrock_enabled,
        "aws_iam_enabled": settings.aws_iam_enabled,
        "rekognition_enabled": settings.rekognition_enabled,
        "polly_enabled": settings.polly_enabled,
        "dynamodb_enabled": settings.dynamodb_enabled,
        "powertools_enabled": settings.powertools_enabled,
        "multimodal_vision": provider_info.multimodal_vision,
    }


@app.post("/api/copilot/analyze")
async def analyze_copilot_sync(req: CopilotAnalyzeRequest) -> dict[str, Any]:
    settings = get_settings()
    result = await run_copilot_analysis_sync(
        telemetry=req.telemetry.model_dump(),
        corridor=req.corridor,
        language=req.language,
        defogged_jpeg_b64=req.defogged_jpeg_b64,
        raw_jpeg_b64=req.raw_jpeg_b64,
        lat=req.lat,
        lng=req.lng,
        settings=settings,
    )
    _emit_copilot_emf_metrics(req.telemetry, str(result.get("provider", "strands-local-runtime")))
    return result


@app.post("/api/copilot/analyze/stream")
async def analyze_copilot_stream(req: CopilotAnalyzeRequest) -> StreamingResponse:
    settings = get_settings()

    async def event_generator() -> AsyncIterator[str]:
        active_provider = detect_provider_info(settings).provider
        try:
            async for event_name, payload in stream_copilot_analysis(
                telemetry=req.telemetry.model_dump(),
                corridor=req.corridor,
                language=req.language,
                defogged_jpeg_b64=req.defogged_jpeg_b64,
                raw_jpeg_b64=req.raw_jpeg_b64,
                lat=req.lat,
                lng=req.lng,
                settings=settings,
            ):
                if event_name == "done" and isinstance(payload, dict):
                    active_provider = str(payload.get("provider", active_provider))
                yield _format_sse(event_name, payload)
        finally:
            _emit_copilot_emf_metrics(req.telemetry, active_provider)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/beacons")
async def list_beacons(limit: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    store = get_beacon_store()
    beacons = store.list_beacons(limit=limit)
    return {
        "beacons": beacons,
        "storage_mode": store.storage_mode,
    }


@app.post("/api/beacons")
async def create_beacon(req: CreateBeaconRequest) -> dict[str, Any]:
    store = get_beacon_store()
    beacon = store.create_beacon(
        corridor=req.corridor,
        visibility_m=req.visibility_m,
        imd_category=req.imd_category,
        fog_density_pct=req.fog_density_pct,
        summary=req.summary,
        lat=req.lat,
        lng=req.lng,
    )
    logger.info(
        "fog_beacon_created",
        extra={
            "beacon_id": beacon["beacon_id"],
            "corridor": beacon["corridor"],
            "imd_category": beacon["imd_category"],
            "storage_mode": beacon["storage_mode"],
        },
    )
    return beacon


@app.get("/api/open-world/context")
async def open_world_context(
    q: str | None = Query(default=None, max_length=160),
    query: str | None = Query(default=None, max_length=160),
    lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    lng: float | None = Query(default=None, ge=-180.0, le=180.0),
) -> dict[str, Any]:
    effective_query = (query or q or "").strip() or None
    return get_open_world_context(query=effective_query, lat=lat, lng=lng)


@app.get("/api/open-world/search")
async def open_world_search(
    q: str = Query(..., min_length=1, max_length=160),
    limit: int = Query(default=5, ge=1, le=10),
) -> dict[str, Any]:
    return {"results": search_places(q, limit=limit)}
