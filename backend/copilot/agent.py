"""ClearPath AI — AWS Strands Agents Copilot Runner & SSE Event Streamer.

Executes `strands.Agent(tools=COPILOT_TOOLS, callback_handler=None).stream_async(...)`,
passes multimodal defogged JPEG content blocks when supported by the active provider,
extracts live `@tool` execution traces + native `result.metrics.get_summary()`, and
includes a Demo Resilience Guard that transparently falls back to
`ClearPathOfflineModel` if a live cloud model call fails at runtime.
"""

from __future__ import annotations

import ast
import base64
import json
import re
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

from aws_lambda_powertools import Logger
from strands import Agent

from aws_services.rekognition import build_hautiere_recovery_proof
from config import ClearPathSettings, get_settings
from copilot.model_factory import ProviderInfo, build_offline_model, build_strands_model
from copilot.tools import (
    COPILOT_TOOLS,
    compute_imd_and_safe_speed_data,
    register_request_context,
    release_request_context,
)

logger = Logger(service="fog-copilot", child=True)

CLEARPATH_SYSTEM_PROMPT = """You are ClearPath AI Fog Copilot, a universal automotive fog-safety agent for any road, city street, rural lane, or highway worldwide.

For every road telemetry analysis request, you MUST execute your domain tools before answering:
1. Call `classify_imd_and_safe_speed` with the measured visibility_m and fog_density_pct.
2. Call `benchmark_visibility_recovery` with the raw/defogged edge density, contrast gain, RMS contrast, and provided frame_id.
3. Call `fetch_open_world_road_weather` with the road/path name (and lat/lng if provided) to check live OpenStreetMap road context and Open-Meteo fog/dew-point weather.
4. Call `prepare_voice_safety_alert` with a crisp 1-2 sentence spoken safety alert in English (and concise Hindi alert if language is hi-IN).
5. If visibility_m < 50 meters (VERY_DENSE fog), ALSO call `publish_fog_hazard_beacon` to warn approaching drivers on the reported path.

After tools return, respond with a concise 2-sentence driver safety brief tailored to the driver's actual road/path label, the road frame (if attached), and tool measurements. Do not assume a specific country or highway unless stated in the path label, and do not fabricate detections not visible or measured. Keep your response crisp, calm, and immediately actionable."""


def _decode_optional_b64(b64_value: str | None) -> bytes | None:
    if not b64_value or not isinstance(b64_value, str):
        return None
    raw = b64_value.strip()
    if not raw:
        return None
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1].strip()
    try:
        decoded = base64.b64decode(raw, validate=False)
        return decoded if len(decoded) >= 32 else None
    except Exception:
        return None


def _parse_tool_result_content(tool_result_block: dict[str, Any]) -> dict[str, Any]:
    for item in tool_result_block.get("content", []):
        if not isinstance(item, dict):
            continue
        if isinstance(item.get("json"), dict):
            return item["json"]
        if isinstance(item.get("text"), str):
            text = item["text"].strip()
            try:
                val = json.loads(text)
                return val if isinstance(val, dict) else {"value": val}
            except Exception:
                try:
                    val = ast.literal_eval(text)
                    return val if isinstance(val, dict) else {"value": val}
                except Exception:
                    return {"text": text}
    return {}


def _summarize_tool_result(tool_name: str, data: dict[str, Any]) -> str:
    if tool_name == "classify_imd_and_safe_speed":
        cat = data.get("imd_category", "DENSE")
        kmh = data.get("recommended_max_kmh", 35)
        stop_m = data.get("stopping_distance_m")
        stop_suffix = f" · Stop {stop_m}m" if stop_m is not None else ""
        return f"IMD {cat} · Max <={kmh} km/h{stop_suffix}"

    if tool_name == "benchmark_visibility_recovery":
        src = data.get("source", "local-cv-hautiere")
        if src == "amazon-rekognition":
            recovered = data.get("newly_detected_hazards") or []
            raw_c = data.get("raw_label_count", 0)
            def_c = data.get("defogged_label_count", 0)
            if recovered:
                return f"Rekognition: +{len(recovered)} hazards ({', '.join(recovered[:2])})"
            return f"Rekognition: {raw_c} -> {def_c} labels · +{data.get('contrast_gain_pct', 0)}% contrast"
        gain = data.get("contrast_gain_pct", 0)
        edge = data.get("edge_gain_pct", 0)
        grade = data.get("grade", "STRONG")
        return f"Hautiere +{gain}% contrast · +{edge}% edges ({grade})"

    if tool_name == "publish_fog_hazard_beacon":
        bid = data.get("beacon_id", "beacon")
        mode = "DynamoDB TTL" if data.get("storage_mode") == "aws-sam-dynamodb" else "SAM-Local Store"
        return f"Beacon {bid} live ({mode}, 2h TTL)"

    if tool_name == "prepare_voice_safety_alert":
        engine = data.get("tts_engine", "web-speech-fallback")
        lang = data.get("language", "en-IN")
        if engine == "amazon-polly-kajal":
            return f"Amazon Polly Kajal Neural ({lang}) MP3 ready"
        return f"Voice alert ready ({lang} · Web Speech fallback)"

    if tool_name == "fetch_open_world_road_weather":
        weather = data.get("weather") if isinstance(data.get("weather"), dict) else None
        risk = data.get("fog_risk", "UNKNOWN")
        if weather and weather.get("temperature_c") is not None:
            temp = weather["temperature_c"]
            rh = weather.get("relative_humidity_pct")
            spread = weather.get("dew_point_spread_c")
            parts = [f"{temp}°C"]
            if rh is not None:
                parts.append(f"{int(round(float(rh)))}% RH")
            if spread is not None:
                parts.append(f"Dew Δ{spread}°C")
            parts.append(f"{risk} risk")
            return "Open-Meteo: " + " · ".join(parts)
        summary = str(data.get("summary") or "").strip()
        return summary[:90] if summary else f"Open-World context ({data.get('source', 'offline')})"

    return "Tool completed"


def _build_prompt(
    telemetry_ctx: dict[str, Any],
    defogged_bytes: bytes | None,
    include_image: bool,
) -> list[dict[str, Any]]:
    vis = telemetry_ctx["visibility_m"]
    fdi = telemetry_ctx["fog_density_pct"]
    gain = telemetry_ctx["contrast_gain_pct"]
    brakes = telemetry_ctx["brake_lights_detected"]
    corridor = telemetry_ctx["corridor"]
    lang = telemetry_ctx["language"]
    frame_id = telemetry_ctx["frame_id"]
    lat = telemetry_ctx.get("lat")
    lng = telemetry_ctx.get("lng")
    coords_line = (
        f"GPS coordinates: lat={lat}, lng={lng}\n"
        if lat is not None and lng is not None
        else ""
    )

    prompt_text = (
        f"Analyze current fog driving conditions for ClearPath AI.\n"
        f"Road / Path: {corridor}\n"
        f"{coords_line}"
        f"Preferred voice language: {lang}\n"
        f"Frame cache ID: {frame_id}\n"
        f"Measured edge WebGL2 telemetry: visibility={vis}m, fog_density={fdi}%, "
        f"contrast_gain=+{gain}%, brake_lights_detected={brakes}.\n"
        f"Run your domain tools now and provide a concise 2-sentence driver safety advisory for this path.\n"
        f"[CLEARPATH_TELEMETRY_JSON]{json.dumps(telemetry_ctx)}[/CLEARPATH_TELEMETRY_JSON]"
    )

    blocks: list[dict[str, Any]] = [{"text": prompt_text}]
    if include_image and defogged_bytes:
        blocks.append(
            {
                "image": {
                    "format": "jpeg",
                    "source": {"bytes": defogged_bytes},
                }
            }
        )
    return blocks


def _clean_text_for_fields(raw_text: str) -> str:
    cleaned = re.sub(r"```.*?```", "", raw_text, flags=re.DOTALL).strip()
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _trim_cleanly(text: str, max_chars: int = 560) -> str:
    """Trim advisory cleanly on sentence or word boundary without mid-word slicing."""
    if len(text) <= max_chars:
        return text
    window = text[:max_chars].rstrip()
    # Prefer the last complete sentence boundary if it keeps substantial context
    last_sentence_end = max(window.rfind(". "), window.rfind("! "), window.rfind("? "))
    if last_sentence_end >= int(max_chars * 0.55):
        return window[: last_sentence_end + 1].rstrip()
    # Otherwise trim at the last word boundary and append ellipsis
    last_space = window.rfind(" ")
    if last_space > 0:
        window = window[:last_space].rstrip(" ,;:-")
    return f"{window}…"


def _compose_done_payload(
    telemetry_ctx: dict[str, Any],
    provider_info: ProviderInfo,
    artifacts: dict[str, Any],
    assistant_text: str,
    metrics_summary: dict[str, Any] | None,
    tool_calls_count: int,
    wall_duration_ms: int,
) -> dict[str, Any]:
    vis = float(telemetry_ctx["visibility_m"])
    fdi = float(telemetry_ctx["fog_density_pct"])
    brakes = int(telemetry_ctx.get("brake_lights_detected", 0) or 0)

    imd_data = artifacts.get("imd_result") or compute_imd_and_safe_speed_data(vis, fdi, "expressway")
    imd_category = str(imd_data.get("imd_category", "DENSE"))
    severity = str(imd_data.get("risk_level", "HIGH"))
    recommended_max_kmh = int(imd_data.get("recommended_max_kmh", 35))
    gap_sec = int(imd_data.get("following_gap_sec", 5))

    proof = artifacts.get("rekognition_proof")
    if proof is None:
        proof = build_hautiere_recovery_proof(
            raw_edge_density_pct=float(telemetry_ctx.get("raw_edge_density_pct", 0.0)),
            defog_edge_density_pct=float(telemetry_ctx.get("defog_edge_density_pct", 0.0)),
            contrast_gain_pct=float(telemetry_ctx.get("contrast_gain_pct", 0.0)),
            raw_rms=float(telemetry_ctx.get("raw_rms_contrast", 0.0)),
            defog_rms=float(telemetry_ctx.get("defog_rms_contrast", 0.0)),
        )

    imd_label = imd_category.replace("_", " ").title()
    vis_int = int(round(vis))
    if brakes > 0:
        headline = f"{imd_label} Fog ({vis_int}m) — {brakes} Brake Light{'s' if brakes != 1 else ''} Ahead"
    elif proof.get("newly_detected_hazards"):
        top_hazard = proof["newly_detected_hazards"][0]
        headline = f"{imd_label} Fog ({vis_int}m) — {top_hazard} Recovered Ahead"
    else:
        headline = f"{imd_label} Fog ({vis_int}m) — Max {recommended_max_kmh} km/h Envelope"

    cleaned_assistant = _clean_text_for_fields(assistant_text)
    if cleaned_assistant:
        driver_action = _trim_cleanly(cleaned_assistant, max_chars=560)
    else:
        driver_action = (
            f"Reduce speed to <={recommended_max_kmh} km/h. "
            f"Use low beams + fog lamps only and maintain a {gap_sec}s following gap."
        )

    voice_meta = artifacts.get("voice_meta") or {}
    spoken_text = str(voice_meta.get("spoken_text") or "").strip()
    if not spoken_text:
        spoken_text = (
            f"Alert. {imd_label} fog detected, visibility {vis_int} meters. "
            f"Slow down to {recommended_max_kmh} kilometers per hour and keep low beams on."
        )

    # Extract genuine AWS Strands AgentResult metrics
    cycles = 1
    strands_duration_ms = wall_duration_ms
    recorded_tool_calls = tool_calls_count
    input_tokens: int | None = None
    output_tokens: int | None = None

    if isinstance(metrics_summary, dict):
        cycles = max(1, int(metrics_summary.get("total_cycles") or 1))
        total_dur_sec = float(metrics_summary.get("total_duration") or 0.0)
        if total_dur_sec > 0:
            strands_duration_ms = max(1, int(round(total_dur_sec * 1000)))
        tool_usage = metrics_summary.get("tool_usage") or {}
        if isinstance(tool_usage, dict) and tool_usage:
            counted = sum(
                int((entry.get("execution_stats") or {}).get("call_count", 0))
                for entry in tool_usage.values()
                if isinstance(entry, dict)
            )
            if counted > 0:
                recorded_tool_calls = counted
        usage = metrics_summary.get("accumulated_usage") or {}
        if isinstance(usage, dict):
            if usage.get("inputTokens") is not None:
                input_tokens = int(usage["inputTokens"])
            if usage.get("outputTokens") is not None:
                output_tokens = int(usage["outputTokens"])

    strands_metrics: dict[str, Any] = {
        "cycles": cycles,
        "total_duration_ms": strands_duration_ms,
        "tool_calls": recorded_tool_calls,
    }
    if input_tokens is not None:
        strands_metrics["input_tokens"] = input_tokens
    if output_tokens is not None:
        strands_metrics["output_tokens"] = output_tokens

    return {
        "provider": provider_info.provider,
        "model_id": provider_info.model_id,
        "severity": severity,
        "imd_category": imd_category,
        "recommended_max_kmh": recommended_max_kmh,
        "headline": headline,
        "driver_action": driver_action,
        "spoken_text": spoken_text,
        "audio_base64": artifacts.get("audio_base64"),
        "rekognition_proof": proof,
        "strands_metrics": strands_metrics,
    }


async def _run_strands_stream_once(
    model: Any,
    provider_info: ProviderInfo,
    telemetry_ctx: dict[str, Any],
    raw_bytes: bytes | None,
    defogged_bytes: bytes | None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Execute one Strands Agent.stream_async run and yield typed (event_name, payload) tuples."""
    frame_id = telemetry_ctx["frame_id"]
    artifacts, ctx_token = register_request_context(
        frame_id=frame_id,
        raw_bytes=raw_bytes,
        defogged_bytes=defogged_bytes,
    )
    started = time.perf_counter()

    step_counter = 0
    tool_step_by_id: dict[str, int] = {}
    tool_name_by_id: dict[str, str] = {}
    tool_start_by_id: dict[str, float] = {}
    emitted_tool_ids: set[str] = set()
    emitted_result_ids: set[str] = set()
    assistant_chunks: list[str] = []
    metrics_summary: dict[str, Any] | None = None

    try:
        agent = Agent(
            model=model,
            tools=COPILOT_TOOLS,
            system_prompt=CLEARPATH_SYSTEM_PROMPT,
            callback_handler=None,
        )
        prompt = _build_prompt(
            telemetry_ctx=telemetry_ctx,
            defogged_bytes=defogged_bytes,
            include_image=provider_info.multimodal_vision,
        )

        async for event in agent.stream_async(
            prompt,
            invocation_state={"telemetry_ctx": telemetry_ctx},
        ):
            if "message" in event and isinstance(event["message"], dict):
                msg = event["message"]
                role = msg.get("role")
                blocks = msg.get("content") or []

                if role == "assistant":
                    for block in blocks:
                        if not isinstance(block, dict) or "toolUse" not in block:
                            continue
                        tu = block["toolUse"]
                        tuid = str(tu.get("toolUseId") or f"tu_{step_counter + 1}")
                        if tuid in emitted_tool_ids:
                            continue
                        emitted_tool_ids.add(tuid)
                        step_counter += 1
                        name = str(tu.get("name") or "unknown_tool")
                        inp = tu.get("input")
                        if not isinstance(inp, dict):
                            inp = {"raw": inp}
                        tool_step_by_id[tuid] = step_counter
                        tool_name_by_id[tuid] = name
                        tool_start_by_id[tuid] = time.perf_counter()
                        yield (
                            "tool_call",
                            {
                                "step": step_counter,
                                "tool": name,
                                "input": inp,
                            },
                        )

                elif role == "user":
                    for block in blocks:
                        if not isinstance(block, dict) or "toolResult" not in block:
                            continue
                        tr = block["toolResult"]
                        tuid = str(tr.get("toolUseId") or "")
                        if tuid in emitted_result_ids:
                            continue
                        emitted_result_ids.add(tuid)
                        step = tool_step_by_id.get(tuid, step_counter or 1)
                        name = tool_name_by_id.get(tuid, "tool")
                        t0 = tool_start_by_id.get(tuid, started)
                        latency_ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
                        data = _parse_tool_result_content(tr)
                        summary = _summarize_tool_result(name, data)
                        yield (
                            "tool_result",
                            {
                                "step": step,
                                "tool": name,
                                "latency_ms": latency_ms,
                                "summary": summary,
                                "data": data,
                            },
                        )

            elif "data" in event and isinstance(event["data"], str) and event["data"]:
                delta = event["data"]
                assistant_chunks.append(delta)
                yield ("text_delta", {"text": delta})

            elif "result" in event and event["result"] is not None:
                res = event["result"]
                if getattr(res, "metrics", None) is not None:
                    metrics_summary = res.metrics.get_summary()

        wall_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        done_payload = _compose_done_payload(
            telemetry_ctx=telemetry_ctx,
            provider_info=provider_info,
            artifacts=artifacts,
            assistant_text="".join(assistant_chunks),
            metrics_summary=metrics_summary,
            tool_calls_count=len(emitted_tool_ids),
            wall_duration_ms=wall_ms,
        )
        yield ("done", done_payload)
    finally:
        release_request_context(ctx_token)


async def stream_copilot_analysis(
    telemetry: dict[str, Any],
    corridor: str,
    language: str = "en-IN",
    defogged_jpeg_b64: str | None = None,
    raw_jpeg_b64: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    settings: ClearPathSettings | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Stream AWS Strands Fog Copilot SSE events with automatic Demo Resilience Guard."""
    cfg = settings or get_settings()
    frame_id = f"req-{uuid.uuid4().hex[:10]}"
    raw_bytes = _decode_optional_b64(raw_jpeg_b64)
    defogged_bytes = _decode_optional_b64(defogged_jpeg_b64)

    telemetry_ctx: dict[str, Any] = {
        "visibility_m": float(telemetry.get("visibility_m", 45.0)),
        "imd_category": str(telemetry.get("imd_category", "VERY_DENSE")),
        "fog_density_pct": float(telemetry.get("fog_density_pct", 78.0)),
        "contrast_gain_pct": float(telemetry.get("contrast_gain_pct", 0.0)),
        "raw_rms_contrast": float(telemetry.get("raw_rms_contrast", 0.14)),
        "defog_rms_contrast": float(telemetry.get("defog_rms_contrast", 0.34)),
        "raw_edge_density_pct": float(telemetry.get("raw_edge_density_pct", 18.0)),
        "defog_edge_density_pct": float(telemetry.get("defog_edge_density_pct", 58.0)),
        "brake_lights_detected": int(telemetry.get("brake_lights_detected", 0) or 0),
        "fps": float(telemetry.get("fps", 60.0)),
        "frame_ms": float(telemetry.get("frame_ms", 2.8)),
        "corridor": (corridor or "").strip() or "Current Road · Any Path",
        "language": language if language in {"en-IN", "hi-IN"} else "en-IN",
        "frame_id": frame_id,
    }
    if lat is not None and lng is not None:
        telemetry_ctx["lat"] = float(lat)
        telemetry_ctx["lng"] = float(lng)

    model, provider_info = build_strands_model(cfg)

    try:
        async for ev_name, payload in _run_strands_stream_once(
            model=model,
            provider_info=provider_info,
            telemetry_ctx=telemetry_ctx,
            raw_bytes=raw_bytes,
            defogged_bytes=defogged_bytes,
        ):
            yield ev_name, payload
    except Exception as exc:
        # Demo Resilience Guard: never return HTTP 500 if a cloud credential/region/throttle fails
        if provider_info.provider == "strands-local-runtime":
            raise

        logger.warning(
            "Cloud Strands provider failed; seamlessly falling back to ClearPathOfflineModel",
            extra={
                "failed_provider": provider_info.provider,
                "failed_model_id": provider_info.model_id,
                "error_type": type(exc).__name__,
                "error_message": str(exc)[:240],
            },
        )
        yield (
            "warning",
            {
                "message": (
                    f"{provider_info.provider} unavailable ({type(exc).__name__}); "
                    "switched seamlessly to AWS Strands Local Runtime."
                ),
                "fallback_provider": "strands-local-runtime",
            },
        )

        offline_model, offline_info = build_offline_model(cfg)
        async for ev_name, payload in _run_strands_stream_once(
            model=offline_model,
            provider_info=offline_info,
            telemetry_ctx=telemetry_ctx,
            raw_bytes=raw_bytes,
            defogged_bytes=defogged_bytes,
        ):
            yield ev_name, payload


async def run_copilot_analysis_sync(
    telemetry: dict[str, Any],
    corridor: str,
    language: str = "en-IN",
    defogged_jpeg_b64: str | None = None,
    raw_jpeg_b64: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    settings: ClearPathSettings | None = None,
) -> dict[str, Any]:
    """Run Copilot synchronously and return `CopilotDonePayload` enriched with `tool_trace`."""
    trace_by_step: dict[int, dict[str, Any]] = {}
    warnings: list[str] = []
    done_payload: dict[str, Any] | None = None

    async for ev_name, payload in stream_copilot_analysis(
        telemetry=telemetry,
        corridor=corridor,
        language=language,
        defogged_jpeg_b64=defogged_jpeg_b64,
        raw_jpeg_b64=raw_jpeg_b64,
        lat=lat,
        lng=lng,
        settings=settings,
    ):
        if ev_name == "tool_call":
            step = int(payload["step"])
            trace_by_step[step] = {
                "step": step,
                "tool": payload["tool"],
                "status": "running",
                "input": payload.get("input"),
            }
        elif ev_name == "tool_result":
            step = int(payload["step"])
            entry = trace_by_step.setdefault(
                step,
                {"step": step, "tool": payload["tool"], "status": "done"},
            )
            entry["status"] = "done"
            entry["latency_ms"] = payload.get("latency_ms")
            entry["summary"] = payload.get("summary")
            entry["data"] = payload.get("data")
        elif ev_name == "warning":
            warnings.append(str(payload.get("message", "")))
        elif ev_name == "done":
            done_payload = payload

    if done_payload is None:
        raise RuntimeError("ClearPath Strands Copilot completed without a final payload.")

    response = dict(done_payload)
    response["tool_trace"] = [trace_by_step[k] for k in sorted(trace_by_step)]
    if warnings:
        response["warnings"] = warnings
    return response
