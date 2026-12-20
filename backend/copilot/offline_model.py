"""Tier-4 Zero-Dependency Offline Strands Model (`ClearPathOfflineModel`).

Subclasses `strands.models.Model` (verified against `strands-agents==1.70.0`)
so the REAL AWS Strands Agents SDK event loop (`Agent.stream_async`), real
Python `@tool` executions, and native `result.metrics.get_summary()` run 100%
locally with zero cloud credentials or network dependencies.
"""

from __future__ import annotations

import asyncio
import json
import re
import threading
import time
from collections.abc import AsyncGenerator, AsyncIterable
from typing import Any, TypeVar

from pydantic import BaseModel
from strands.models import Model
from strands.types.content import Message, SystemContentBlock
from strands.types.streaming import StreamEvent
from strands.types.tools import ToolChoice, ToolSpec

T = TypeVar("T", bound=BaseModel)

TELEMETRY_TAG_RE = re.compile(
    r"\[CLEARPATH_TELEMETRY_JSON\]\s*(\{.*?\})\s*\[/CLEARPATH_TELEMETRY_JSON\]",
    re.DOTALL,
)


def _extract_telemetry_context(
    messages: list[Message],
    invocation_state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Extract structured telemetry context from invocation_state or user message JSON tag."""
    if isinstance(invocation_state, dict) and isinstance(invocation_state.get("telemetry_ctx"), dict):
        return dict(invocation_state["telemetry_ctx"])

    for msg in messages:
        if msg.get("role") != "user":
            continue
        for block in msg.get("content", []):
            text = block.get("text") if isinstance(block, dict) else None
            if not text:
                continue
            match = TELEMETRY_TAG_RE.search(text)
            if match:
                try:
                    return json.loads(match.group(1))
                except Exception:
                    pass
    return {
        "visibility_m": 45.0,
        "imd_category": "VERY_DENSE",
        "fog_density_pct": 78.0,
        "contrast_gain_pct": 140.0,
        "raw_rms_contrast": 0.14,
        "defog_rms_contrast": 0.34,
        "raw_edge_density_pct": 18.0,
        "defog_edge_density_pct": 58.0,
        "brake_lights_detected": 0,
        "corridor": "Current Road · Any Path",
        "language": "en-IN",
        "frame_id": "latest",
    }


def _extract_tool_results(messages: list[Message]) -> dict[str, dict[str, Any]]:
    """Map tool names to their parsed JSON results from prior Strands tool cycles."""
    id_to_name: dict[str, str] = {}
    results_by_name: dict[str, dict[str, Any]] = {}

    for msg in messages:
        for block in msg.get("content", []):
            if not isinstance(block, dict):
                continue
            if "toolUse" in block:
                tu = block["toolUse"]
                if isinstance(tu, dict) and tu.get("toolUseId") and tu.get("name"):
                    id_to_name[str(tu["toolUseId"])] = str(tu["name"])
            elif "toolResult" in block:
                tr = block["toolResult"]
                if not isinstance(tr, dict):
                    continue
                tuid = str(tr.get("toolUseId", ""))
                name = id_to_name.get(tuid, tuid)
                parsed: dict[str, Any] = {}
                for content_item in tr.get("content", []):
                    if not isinstance(content_item, dict):
                        continue
                    if "json" in content_item and isinstance(content_item["json"], dict):
                        parsed = content_item["json"]
                        break
                    if "text" in content_item and isinstance(content_item["text"], str):
                        raw_text = content_item["text"].strip()
                        try:
                            val = json.loads(raw_text)
                            parsed = val if isinstance(val, dict) else {"value": val}
                            break
                        except Exception:
                            parsed = {"raw": raw_text}
                results_by_name[name] = parsed
    return results_by_name


def _build_spoken_messages(ctx: dict[str, Any]) -> tuple[str, str]:
    """Construct concise, telemetry-grounded Indian English & Hindi driver voice alerts."""
    vis = int(round(float(ctx.get("visibility_m", 45))))
    brakes = int(ctx.get("brake_lights_detected", 0) or 0)

    if vis < 50:
        speed = 25 if vis >= 22 else 20
        brake_en = f" {brakes} brake light{'s' if brakes != 1 else ''} detected ahead." if brakes > 0 else ""
        brake_hi = f" Aage {brakes} brake light dikh rahi hain." if brakes > 0 else ""
        en = (
            f"Alert. Very dense fog detected, visibility {vis} meters.{brake_en} "
            f"Slow down to {speed} kilometers per hour, use low beams with fog lamps, and keep a 6 second gap."
        )
        hi = (
            f"Savdhaan. Bahut ghana kohra hai, drishyata keval {vis} meter hai.{brake_hi} "
            f"Gati {speed} kilometer prati ghanta se kam rakhein aur low beam fog lamp chalu rakhein."
        )
    elif vis < 200:
        speed = 35
        brake_en = f" {brakes} vehicle tail light{'s' if brakes != 1 else ''} ahead." if brakes > 0 else ""
        en = (
            f"Caution. Dense fog ahead with {vis} meters visibility.{brake_en} "
            f"Limit speed to {speed} kilometers per hour and stay inside the clear path lane corridor."
        )
        hi = (
            f"Dhyan dein. Aage ghana kohra hai, drishyata {vis} meter hai. "
            f"Gati {speed} kilometer prati ghanta tak seemit rakhein aur apni lane mein chalein."
        )
    elif vis < 500:
        speed = 50
        en = (
            f"Moderate fog detected, visibility {vis} meters. "
            f"Maintain speed under {speed} kilometers per hour with low beams on."
        )
        hi = (
            f"Madhyam kohra hai, drishyata {vis} meter hai. "
            f"Gati {speed} kilometer prati ghanta se kam rakhein aur low beam ka upyog karein."
        )
    else:
        speed = 70 if vis < 1000 else 80
        en = (
            f"Visibility is {vis} meters with light haze. "
            f"Maintain safe cruising speed under {speed} kilometers per hour."
        )
        hi = (
            f"Drishyata {vis} meter hai aur halka kohra hai. "
            f"Surakshit gati {speed} kilometer prati ghanta ke bheetar rakhein."
        )
    return en, hi


class ClearPathOfflineModel(Model):
    """Deterministic telemetry-grounded Strands Model executing real multi-tool cycles."""

    def __init__(self, model_id: str = "clearpath-strands-local-v1", **kwargs: Any) -> None:
        self._config: dict[str, Any] = {
            "model_id": model_id,
            **kwargs,
        }

    def update_config(self, **model_config: Any) -> None:
        self._config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self._config)

    async def structured_output(
        self,
        output_model: type[T],
        prompt: list[Message],
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[dict[str, T | Any], None]:
        ctx = _extract_telemetry_context(prompt)
        fields = {}
        for name in output_model.model_fields:
            if name in ctx:
                fields[name] = ctx[name]
        yield {"output": output_model.model_validate(fields)}

    async def stream(
        self,
        messages: list[Message],
        tool_specs: list[ToolSpec] | None = None,
        system_prompt: str | None = None,
        *,
        tool_choice: ToolChoice | None = None,
        system_prompt_content: list[SystemContentBlock] | None = None,
        invocation_state: dict[str, Any] | None = None,
        model_state: dict[str, Any] | None = None,
        dynamic_trailing_blocks: int = 0,
        cancel_signal: threading.Event | None = None,
        agent_metadata: Any | None = None,
        structured_output_model: type[BaseModel] | None = None,
        **kwargs: Any,
    ) -> AsyncIterable[StreamEvent]:
        started = time.perf_counter()
        ctx = _extract_telemetry_context(messages, invocation_state)
        tool_results = _extract_tool_results(messages)
        available_tools = {t["name"] for t in (tool_specs or []) if isinstance(t, dict) and "name" in t}

        # Cycle 1: No toolResult yet -> invoke real Python @tool functions via ConverseStream events
        if not tool_results:
            vis = float(ctx.get("visibility_m", 45.0))
            fdi = float(ctx.get("fog_density_pct", 78.0))
            corridor = str(ctx.get("corridor") or "").strip() or "Current Road · Any Path"
            language = str(ctx.get("language") or "en-IN")
            frame_id = str(ctx.get("frame_id") or "latest")
            imd_hint = str(ctx.get("imd_category") or ("VERY_DENSE" if vis < 50 else "DENSE"))

            msg_en, msg_hi = _build_spoken_messages(ctx)

            planned_calls: list[tuple[str, dict[str, Any]]] = [
                (
                    "classify_imd_and_safe_speed",
                    {
                        "visibility_m": round(vis, 1),
                        "fog_density_pct": round(fdi, 1),
                        "road_surface": "expressway",
                    },
                ),
                (
                    "benchmark_visibility_recovery",
                    {
                        "raw_edge_density_pct": round(float(ctx.get("raw_edge_density_pct", 18.0)), 1),
                        "defog_edge_density_pct": round(float(ctx.get("defog_edge_density_pct", 58.0)), 1),
                        "contrast_gain_pct": round(float(ctx.get("contrast_gain_pct", 140.0)), 1),
                        "raw_rms": round(float(ctx.get("raw_rms_contrast", 0.14)), 3),
                        "defog_rms": round(float(ctx.get("defog_rms_contrast", 0.34)), 3),
                        "frame_id": frame_id,
                    },
                ),
                (
                    "prepare_voice_safety_alert",
                    {
                        "message_en": msg_en,
                        "message_hi": msg_hi,
                        "language": language,
                    },
                ),
            ]

            # Fetch live Open-World OSM + Open-Meteo road weather when GPS/geocoded coords are supplied
            if ctx.get("lat") is not None and ctx.get("lng") is not None:
                planned_calls.append(
                    (
                        "fetch_open_world_road_weather",
                        {
                            "corridor": corridor,
                            "lat": float(ctx["lat"]),
                            "lng": float(ctx["lng"]),
                        },
                    )
                )

            # Automatically broadcast a 2-hour TTL Fog Patch Beacon in critical zero-visibility fog
            if vis < 50.0:
                brakes = int(ctx.get("brake_lights_detected", 0) or 0)
                hazard_note = (
                    f"Whiteout pocket ({int(round(vis))}m visibility, {fdi:.1f}% FDI) "
                    + (f"with {brakes} brake-light cluster(s) ahead." if brakes > 0 else "detected by ClearPath edge HUD.")
                )
                planned_calls.append(
                    (
                        "publish_fog_hazard_beacon",
                        {
                            "corridor": corridor,
                            "visibility_m": round(vis, 1),
                            "imd_category": imd_hint,
                            "fog_density_pct": round(fdi, 1),
                            "summary": hazard_note,
                        },
                    )
                )

            if available_tools:
                planned_calls = [(n, args) for n, args in planned_calls if n in available_tools]

            yield {"messageStart": {"role": "assistant"}}
            for idx, (tool_name, tool_input) in enumerate(planned_calls):
                tool_use_id = f"cp_tool_{idx + 1}_{int(time.time() * 1000) % 100000}"
                yield {
                    "contentBlockStart": {
                        "contentBlockIndex": idx,
                        "start": {"toolUse": {"toolUseId": tool_use_id, "name": tool_name}},
                    }
                }
                yield {
                    "contentBlockDelta": {
                        "contentBlockIndex": idx,
                        "delta": {"toolUse": {"input": json.dumps(tool_input)}},
                    }
                }
                yield {"contentBlockStop": {"contentBlockIndex": idx}}

            yield {"messageStop": {"stopReason": "tool_use"}}
            elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
            yield {
                "metadata": {
                    "usage": {"inputTokens": 240, "outputTokens": 96, "totalTokens": 336},
                    "metrics": {"latencyMs": elapsed_ms},
                }
            }
            return

        # Cycle 2: Synthesize crisp, telemetry-grounded advisory directly from real tool results
        imd_data = tool_results.get("classify_imd_and_safe_speed", {})
        proof_data = tool_results.get("benchmark_visibility_recovery", {})
        open_world_data = tool_results.get("fetch_open_world_road_weather", {})
        beacon_data = tool_results.get("publish_fog_hazard_beacon", {})
        voice_data = tool_results.get("prepare_voice_safety_alert", {})

        vis = int(round(float(ctx.get("visibility_m", 45))))
        fdi = round(float(ctx.get("fog_density_pct", 78.0)), 1)
        brakes = int(ctx.get("brake_lights_detected", 0) or 0)
        corridor = str(ctx.get("corridor") or "").strip() or "Current Road · Any Path"

        imd_cat = str(imd_data.get("imd_category") or ctx.get("imd_category") or "VERY_DENSE")
        max_kmh = int(imd_data.get("recommended_max_kmh") or 25)
        stop_m = imd_data.get("stopping_distance_m", max(12.0, round(vis * 0.72, 1)))
        gap_s = int(imd_data.get("following_gap_sec") or 5)

        contrast_gain = proof_data.get("contrast_gain_pct", round(float(ctx.get("contrast_gain_pct", 0.0)), 1))
        grade = proof_data.get("grade", "STRONG")
        recovered_labels = proof_data.get("newly_detected_hazards") or []

        brake_clause = (
            f" {brakes} crimson brake-light cluster{'s' if brakes != 1 else ''} detected ahead."
            if brakes > 0
            else ""
        )
        rek_clause = (
            f" Amazon Rekognition newly recovered {', '.join(recovered_labels[:3])} after defogging."
            if recovered_labels
            else f" ClearPath restored +{contrast_gain}% contrast ({grade} recovery)."
        )
        beacon_clause = (
            f" Auto-broadcasted 2h Fog Patch Beacon `{beacon_data.get('beacon_id')}` for {corridor}."
            if beacon_data.get("beacon_id")
            else ""
        )

        weather_clause = ""
        ow_weather = open_world_data.get("weather")
        if isinstance(ow_weather, dict) and ow_weather.get("temperature_c") is not None:
            temp_c = ow_weather["temperature_c"]
            rh_pct = ow_weather.get("relative_humidity_pct")
            ow_risk = open_world_data.get("fog_risk", "UNKNOWN")
            rh_part = f", {int(round(float(rh_pct)))}% RH" if rh_pct is not None else ""
            weather_clause = f" Live Open-Meteo: {temp_c}°C{rh_part} ({ow_risk} fog risk)."

        advisory_text = (
            f"{imd_cat.replace('_', ' ').title()} Fog ({vis}m visibility, {fdi}% density) on {corridor}.{brake_clause} "
            f"Cap speed at <={max_kmh} km/h (stopping envelope {stop_m}m), run low beams + fog lamps only, "
            f"and hold a {gap_s}s following gap.{rek_clause}{weather_clause}{beacon_clause}"
        )

        # Stream in natural readable chunks so SSE text_delta renders smoothly
        yield {"messageStart": {"role": "assistant"}}
        yield {"contentBlockStart": {"contentBlockIndex": 0, "start": {}}}

        words = advisory_text.split(" ")
        chunk_size = 6
        for i in range(0, len(words), chunk_size):
            piece = " ".join(words[i : i + chunk_size])
            if i + chunk_size < len(words):
                piece += " "
            yield {
                "contentBlockDelta": {
                    "contentBlockIndex": 0,
                    "delta": {"text": piece},
                }
            }
            await asyncio.sleep(0.002)

        yield {"contentBlockStop": {"contentBlockIndex": 0}}
        yield {"messageStop": {"stopReason": "end_turn"}}
        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        out_tokens = max(40, len(words) + (18 if voice_data else 0))
        yield {
            "metadata": {
                "usage": {
                    "inputTokens": 380,
                    "outputTokens": out_tokens,
                    "totalTokens": 380 + out_tokens,
                },
                "metrics": {"latencyMs": elapsed_ms},
            }
        }
