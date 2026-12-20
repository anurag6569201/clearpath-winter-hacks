"""ClearPath AI — 4 Domain-Specific AWS Strands @tool Functions + Request Artifact Cache.

Note: `strands-agents-tools` is intentionally NOT used (deprecated Nov 2026).
All 4 tools are defined natively with `from strands import tool`.
"""

from __future__ import annotations

import contextvars
import math
import threading
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

from strands import tool

from aws_services.beacon_store import get_beacon_store
from aws_services.open_world import get_open_world_context
from aws_services.polly import synthesize_voice_alert
from aws_services.rekognition import (
    build_hautiere_recovery_proof,
    run_rekognition_comparison,
)
from config import get_settings

# ---------------------------------------------------------------------------
# Bounded In-Memory Frame Cache (avoids stuffing MBs of base64 into LLM args)
# ---------------------------------------------------------------------------

MAX_CACHED_FRAMES = 16


@dataclass
class CachedFramePair:
    raw_bytes: bytes | None
    defogged_bytes: bytes | None


_frame_lock = threading.Lock()
_frame_cache: OrderedDict[str, CachedFramePair] = OrderedDict()

# Request-scoped artifact side-channel (stores Polly MP3 bytes & full Rekognition proof
# outside LLM tool-result tokens while staying accessible to agent.py)
_request_artifacts_var: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar(
    "clearpath_request_artifacts", default=None
)
_artifacts_by_frame: OrderedDict[str, dict[str, Any]] = OrderedDict()


def register_request_context(
    frame_id: str,
    raw_bytes: bytes | None = None,
    defogged_bytes: bytes | None = None,
) -> tuple[dict[str, Any], contextvars.Token[dict[str, Any] | None]]:
    """Store request frame pair and initialize artifact collector for a Copilot run."""
    artifacts: dict[str, Any] = {
        "frame_id": frame_id,
        "imd_result": None,
        "rekognition_proof": None,
        "open_world": None,
        "beacon": None,
        "audio_base64": None,
        "voice_meta": None,
    }
    pair = CachedFramePair(raw_bytes=raw_bytes, defogged_bytes=defogged_bytes)
    with _frame_lock:
        _frame_cache[frame_id] = pair
        _frame_cache.move_to_end(frame_id)
        _frame_cache["latest"] = pair
        _frame_cache.move_to_end("latest")
        while len(_frame_cache) > MAX_CACHED_FRAMES + 1:
            oldest_key = next(iter(_frame_cache))
            if oldest_key == "latest":
                _frame_cache.move_to_end("latest")
                continue
            _frame_cache.pop(oldest_key, None)

        _artifacts_by_frame[frame_id] = artifacts
        _artifacts_by_frame.move_to_end(frame_id)
        _artifacts_by_frame["latest"] = artifacts
        _artifacts_by_frame.move_to_end("latest")
        while len(_artifacts_by_frame) > MAX_CACHED_FRAMES + 1:
            oldest_key = next(iter(_artifacts_by_frame))
            if oldest_key == "latest":
                _artifacts_by_frame.move_to_end("latest")
                continue
            _artifacts_by_frame.pop(oldest_key, None)

    token = _request_artifacts_var.set(artifacts)
    return artifacts, token


def release_request_context(token: contextvars.Token[dict[str, Any] | None]) -> None:
    """Reset the ContextVar after a Copilot run completes."""
    _request_artifacts_var.reset(token)


def _get_active_artifacts(frame_id: str = "latest") -> dict[str, Any] | None:
    ctx = _request_artifacts_var.get()
    if ctx is not None:
        return ctx
    with _frame_lock:
        return _artifacts_by_frame.get(frame_id) or _artifacts_by_frame.get("latest")


def _get_cached_frames(frame_id: str = "latest") -> CachedFramePair | None:
    with _frame_lock:
        return _frame_cache.get(frame_id) or _frame_cache.get("latest")


# ---------------------------------------------------------------------------
# Pure Domain Logic Helpers
# ---------------------------------------------------------------------------


def compute_imd_and_safe_speed_data(
    visibility_m: float,
    fog_density_pct: float,
    road_surface: str = "expressway",
) -> dict[str, Any]:
    """Combine official IMD India fog tiers with stopping-distance physics (d_stop <= 0.85 * V)."""
    v_m = max(5.0, float(visibility_m))
    fdi = min(100.0, max(0.0, float(fog_density_pct)))
    surface = (road_surface or "expressway").strip().lower()

    if v_m < 50.0:
        imd_category = "VERY_DENSE"
        risk_level = "CRITICAL"
        imd_cap_kmh = 25
        following_gap_sec = 6
    elif v_m < 200.0:
        imd_category = "DENSE"
        risk_level = "HIGH"
        imd_cap_kmh = 35
        following_gap_sec = 5
    elif v_m < 500.0:
        imd_category = "MODERATE"
        risk_level = "MODERATE"
        imd_cap_kmh = 50
        following_gap_sec = 4
    elif v_m < 1000.0:
        imd_category = "SHALLOW"
        risk_level = "LOW"
        imd_cap_kmh = 70
        following_gap_sec = 3
    else:
        imd_category = "CLEAR"
        risk_level = "CLEAR"
        imd_cap_kmh = 80
        following_gap_sec = 2

    # Stopping distance formula: d_stop = v * t_react + v^2 / (2 * mu * g) <= 0.85 * V
    mu_map = {
        "wet_winter_dew": 0.45,
        "wet": 0.45,
        "expressway": 0.62,
        "dry_asphalt": 0.65,
        "city_arterial": 0.58,
    }
    mu = mu_map.get(surface, 0.62)
    g = 9.81
    t_react = 1.5
    usable_dist = max(8.0, v_m * 0.85)
    v_ms = (-t_react + math.sqrt(t_react**2 + (2.0 * usable_dist) / (mu * g))) * (mu * g)
    physics_kmh = int(round((v_ms * 3.6) / 5.0) * 5)

    recommended_max_kmh = max(15, min(imd_cap_kmh, physics_kmh))
    rec_v_ms = recommended_max_kmh / 3.6
    stopping_distance_m = round(rec_v_ms * t_react + (rec_v_ms**2) / (2.0 * mu * g), 1)

    if fdi >= 55.0 or v_m < 200.0:
        headlight_mode = "LOW_BEAM_PLUS_FOG_LAMPS"
    elif fdi >= 25.0 or v_m < 500.0:
        headlight_mode = "LOW_BEAM_ONLY"
    else:
        headlight_mode = "STANDARD_LOW_BEAM"

    nhai_guidance = (
        "Fog driving protocol: Stay centered in your lane using road-edge markings, "
        "avoid high beams (severe back-scatter), and do NOT drive with hazard blinkers on "
        "(use blinkers only if halted safely off the road)."
    )

    return {
        "imd_category": imd_category,
        "risk_level": risk_level,
        "recommended_max_kmh": recommended_max_kmh,
        "physics_ceiling_kmh": max(15, physics_kmh),
        "stopping_distance_m": stopping_distance_m,
        "headlight_mode": headlight_mode,
        "following_gap_sec": following_gap_sec,
        "road_surface": surface,
        "nhai_guidance": nhai_guidance,
    }


# ---------------------------------------------------------------------------
# 4 Strands @tool Functions
# ---------------------------------------------------------------------------


@tool
def classify_imd_and_safe_speed(
    visibility_m: float,
    fog_density_pct: float,
    road_surface: str = "expressway",
) -> dict[str, Any]:
    """Classify visibility fog severity tier (IMD/WMO bands) and compute safe speed limit.

    Uses visibility thresholds (<50m Very Dense, 50-199m Dense,
    200-499m Moderate, 500-999m Shallow, >=1000m Clear) combined with the
    physical stopping-distance envelope (d_stop <= 0.85 * visibility_m) for
    any road, street, or highway.

    Args:
        visibility_m: Estimated forward Koschmieder visibility in meters.
        fog_density_pct: Measured atmospheric Fog Density Index percentage (0-100).
        road_surface: Road surface grip profile ('expressway', 'city_arterial', 'wet_winter_dew', 'dry_asphalt').

    Returns:
        Dictionary with imd_category, risk_level, recommended_max_kmh,
        stopping_distance_m, headlight_mode, following_gap_sec, and nhai_guidance.
    """
    result = compute_imd_and_safe_speed_data(
        visibility_m=visibility_m,
        fog_density_pct=fog_density_pct,
        road_surface=road_surface,
    )
    artifacts = _get_active_artifacts()
    if artifacts is not None:
        artifacts["imd_result"] = result
    return result


@tool
def benchmark_visibility_recovery(
    raw_edge_density_pct: float,
    defog_edge_density_pct: float,
    contrast_gain_pct: float,
    raw_rms: float,
    defog_rms: float,
    frame_id: str = "latest",
) -> dict[str, Any]:
    """Quantitatively benchmark ClearPath visibility recovery on Raw Fog vs Defogged frame.

    When AWS IAM credentials are active and raw/defogged frame bytes exist in
    the local frame cache for `frame_id`, invokes Amazon Rekognition
    `detect_labels` (MinConfidence=55) to verify recovered vehicles, trucks,
    pedestrians, and traffic lights. Otherwise computes structured Hautiere
    blind contrast & visible-edge recovery proof tagged `local-cv-hautiere`.

    Args:
        raw_edge_density_pct: Visible Sobel edge density percentage on the raw foggy frame.
        defog_edge_density_pct: Visible Sobel edge density percentage on the ClearPath defogged frame.
        contrast_gain_pct: Measured RMS contrast recovery percentage gain.
        raw_rms: Raw frame RMS luminance contrast (0-1).
        defog_rms: Defogged frame RMS luminance contrast (0-1).
        frame_id: Cache identifier for the current request's raw/defogged JPEG pair.

    Returns:
        Structured recovery proof matching RekognitionProof schema.
    """
    settings = get_settings()
    cached = _get_cached_frames(frame_id)

    if (
        settings.rekognition_enabled
        and cached is not None
        and cached.raw_bytes
        and cached.defogged_bytes
    ):
        proof = run_rekognition_comparison(
            raw_jpeg_bytes=cached.raw_bytes,
            defogged_jpeg_bytes=cached.defogged_bytes,
            region_name=settings.aws_region,
            raw_edge_density_pct=raw_edge_density_pct,
            defog_edge_density_pct=defog_edge_density_pct,
            contrast_gain_pct=contrast_gain_pct,
            raw_rms=raw_rms,
            defog_rms=defog_rms,
        )
    else:
        proof = build_hautiere_recovery_proof(
            raw_edge_density_pct=raw_edge_density_pct,
            defog_edge_density_pct=defog_edge_density_pct,
            contrast_gain_pct=contrast_gain_pct,
            raw_rms=raw_rms,
            defog_rms=defog_rms,
        )

    artifacts = _get_active_artifacts(frame_id)
    if artifacts is not None:
        artifacts["rekognition_proof"] = proof
    return proof


@tool
def publish_fog_hazard_beacon(
    corridor: str,
    visibility_m: float,
    imd_category: str,
    fog_density_pct: float,
    summary: str,
) -> dict[str, Any]:
    """Broadcast a 2-hour TTL Fog Patch Hazard Beacon to warn approaching motorists.

    Writes to Amazon DynamoDB (AWS SAM FogBeaconsTable) when AWS IAM and
    BEACONS_TABLE_NAME are configured, or to the SAM-compatible LocalJSONBeaconStore.
    Call this tool automatically when visibility drops below 50 meters (VERY_DENSE).

    Args:
        corridor: Road, street, highway, or GPS location label.
        visibility_m: Estimated visibility in meters.
        imd_category: Fog visibility tier ('VERY_DENSE', 'DENSE', 'MODERATE', 'SHALLOW', 'CLEAR').
        fog_density_pct: Fog Density Index percentage (0-100).
        summary: Short factual description of the fog hazard pocket.

    Returns:
        Created FogBeacon record including beacon_id, timestamp_ist, expires_at, and storage_mode.
    """
    store = get_beacon_store()
    beacon = store.create_beacon(
        corridor=corridor,
        visibility_m=visibility_m,
        imd_category=imd_category,
        fog_density_pct=fog_density_pct,
        summary=summary,
    )
    artifacts = _get_active_artifacts()
    if artifacts is not None:
        artifacts["beacon"] = beacon
    return beacon


@tool
def prepare_voice_safety_alert(
    message_en: str,
    message_hi: str = "",
    language: str = "en-IN",
) -> dict[str, Any]:
    """Prepare a spoken in-cabin winter fog safety alert for the driver.

    Synthesizes neural MP3 speech via Amazon Polly (`Kajal` bilingual en-IN /
    hi-IN voice in ap-south-1) when AWS IAM is enabled, storing the MP3 payload
    in the request audio buffer so LLM token budgets stay lean. Falls back
    cleanly to browser Web Speech API metadata when offline.

    Args:
        message_en: Concise 1-2 sentence spoken safety alert in Indian English.
        message_hi: Optional concise spoken safety alert in Hindi / Hinglish.
        language: Preferred voice language code ('en-IN' or 'hi-IN').

    Returns:
        Lightweight metadata dictionary (tts_engine, voice_id, language, spoken_text, audio_ready).
    """
    settings = get_settings()
    lang = language if language in {"en-IN", "hi-IN"} else "en-IN"
    chosen_text = (message_hi.strip() if lang == "hi-IN" and message_hi.strip() else message_en.strip())
    if not chosen_text:
        chosen_text = message_en.strip() or "Dense fog ahead. Reduce speed and use low beams."

    audio_b64, meta = synthesize_voice_alert(
        text=chosen_text,
        language=lang,
        region_name=settings.aws_region,
        polly_enabled=settings.polly_enabled,
    )
    artifacts = _get_active_artifacts()
    if artifacts is not None:
        artifacts["audio_base64"] = audio_b64
        artifacts["voice_meta"] = meta
    return meta


@tool
def fetch_open_world_road_weather(
    corridor: str,
    lat: float | None = None,
    lng: float | None = None,
) -> dict[str, Any]:
    """Fetch live open-world road geocoding (OpenStreetMap) and weather/fog risk (Open-Meteo).

    Resolves any road, street, city, highway, or GPS coordinate pair worldwide
    with zero API keys to enrich driving guidance with live temperature, humidity,
    dew-point spread, meteorological visibility, and WMO fog risk.

    Args:
        corridor: Road, street, city, or highway name.
        lat: Optional WGS84 latitude in decimal degrees.
        lng: Optional WGS84 longitude in decimal degrees.

    Returns:
        Open-world context dict with source, location, weather, fog_risk, and summary.
    """
    ctx = get_open_world_context(query=corridor, lat=lat, lng=lng)
    artifacts = _get_active_artifacts()
    if artifacts is not None:
        artifacts["open_world"] = ctx
    return ctx


COPILOT_TOOLS = [
    classify_imd_and_safe_speed,
    benchmark_visibility_recovery,
    fetch_open_world_road_weather,
    publish_fog_hazard_beacon,
    prepare_voice_safety_alert,
]
