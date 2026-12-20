"""ClearPath AI — Open-World Geospatial & Meteorological Context (Zero API Keys).

Fetches live open-world road/place resolution from OpenStreetMap Nominatim and
live fog/visibility/dew-point meteorology from Open-Meteo for ANY location worldwide.

Features:
- Strict 3.0s HTTP timeout per upstream request
- Compliant Nominatim User-Agent header
- Thread-safe 5-minute in-memory TTL cache
- Resilient offline fallback (never raises unhandled exceptions)
"""

from __future__ import annotations

import threading
import time
from typing import Any

import httpx

USER_AGENT = "ClearPathAI/1.0 (open-world-fog-copilot)"
HTTP_TIMEOUT_SECONDS = 3.0
CACHE_TTL_SECONDS = 300.0  # 5 minutes
CACHE_MAX_ENTRIES = 256

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

WMO_WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}

_cache_lock = threading.Lock()
_ttl_cache: dict[str, tuple[float, Any]] = {}


def _cache_get(key: str) -> tuple[bool, Any]:
    now = time.monotonic()
    with _cache_lock:
        entry = _ttl_cache.get(key)
        if entry is None:
            return False, None
        expires_at, value = entry
        if now >= expires_at:
            _ttl_cache.pop(key, None)
            return False, None
        return True, value


def _cache_set(key: str, value: Any, ttl: float = CACHE_TTL_SECONDS) -> None:
    now = time.monotonic()
    with _cache_lock:
        if len(_ttl_cache) >= CACHE_MAX_ENTRIES:
            expired = [k for k, (exp, _) in _ttl_cache.items() if now >= exp]
            for k in expired:
                _ttl_cache.pop(k, None)
            if len(_ttl_cache) >= CACHE_MAX_ENTRIES:
                oldest_key = next(iter(_ttl_cache))
                _ttl_cache.pop(oldest_key, None)
        _ttl_cache[key] = (now + ttl, value)


def clear_open_world_cache() -> None:
    """Clear the in-memory TTL cache (useful in tests)."""
    with _cache_lock:
        _ttl_cache.clear()


def _http_get_json(url: str, params: dict[str, Any]) -> Any | None:
    try:
        response = httpx.get(
            url,
            params=params,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
            timeout=HTTP_TIMEOUT_SECONDS,
            follow_redirects=True,
        )
        response.raise_for_status()
        return response.json()
    except Exception:
        return None


def _extract_road_and_city(address: dict[str, Any]) -> tuple[str | None, str | None, str | None]:
    road = (
        address.get("road")
        or address.get("highway")
        or address.get("motorway")
        or address.get("pedestrian")
        or address.get("suburb")
        or address.get("neighbourhood")
        or address.get("amenity")
    )
    city = (
        address.get("city")
        or address.get("town")
        or address.get("village")
        or address.get("municipality")
        or address.get("county")
        or address.get("state_district")
        or address.get("state")
    )
    country = address.get("country")
    return (
        str(road) if road else None,
        str(city) if city else None,
        str(country) if country else None,
    )


def _format_place_label(
    road: str | None,
    city: str | None,
    country: str | None,
    display_name: str,
) -> str:
    parts = [p for p in (road, city) if p]
    if parts:
        return " · ".join(parts)
    if country and display_name:
        first = display_name.split(",")[0].strip()
        return f"{first} · {country}" if first and first != country else display_name
    return display_name


def _as_float(value: Any) -> float | None:
    try:
        if value is None:
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def _as_int(value: Any) -> int | None:
    try:
        if value is None:
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def geocode_place(query: str) -> dict[str, Any] | None:
    """Resolve any road, city, or highway worldwide via OpenStreetMap Nominatim."""
    cleaned = (query or "").strip()
    if not cleaned:
        return None

    cache_key = f"geo:{cleaned.lower()}"
    hit, cached = _cache_get(cache_key)
    if hit:
        return cached

    payload = _http_get_json(
        NOMINATIM_SEARCH_URL,
        {
            "q": cleaned,
            "format": "jsonv2",
            "limit": 1,
            "addressdetails": 1,
        },
    )
    if not isinstance(payload, list) or not payload:
        return None

    item = payload[0]
    if not isinstance(item, dict):
        return None

    lat = _as_float(item.get("lat"))
    lng = _as_float(item.get("lon"))
    if lat is None or lng is None:
        return None

    address = item.get("address") if isinstance(item.get("address"), dict) else {}
    road, city, country = _extract_road_and_city(address)
    display_name = str(item.get("display_name") or cleaned)

    result = {
        "lat": round(lat, 5),
        "lng": round(lng, 5),
        "road": road,
        "city": city,
        "display_name": display_name,
        "country": country,
        "label": _format_place_label(road, city, country, display_name),
    }
    _cache_set(cache_key, result)
    return result


def search_places(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Search OpenStreetMap Nominatim for multiple place/road suggestions."""
    cleaned = (query or "").strip()
    if len(cleaned) < 2:
        return []

    bounded_limit = max(1, min(int(limit), 10))
    cache_key = f"search:{cleaned.lower()}:{bounded_limit}"
    hit, cached = _cache_get(cache_key)
    if hit and isinstance(cached, list):
        return cached

    payload = _http_get_json(
        NOMINATIM_SEARCH_URL,
        {
            "q": cleaned,
            "format": "jsonv2",
            "limit": bounded_limit,
            "addressdetails": 1,
        },
    )
    if not isinstance(payload, list):
        return []

    results: list[dict[str, Any]] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        lat = _as_float(item.get("lat"))
        lng = _as_float(item.get("lon"))
        if lat is None or lng is None:
            continue
        address = item.get("address") if isinstance(item.get("address"), dict) else {}
        road, city, country = _extract_road_and_city(address)
        display_name = str(item.get("display_name") or cleaned)
        results.append(
            {
                "label": _format_place_label(road, city, country, display_name),
                "display_name": display_name,
                "lat": round(lat, 5),
                "lng": round(lng, 5),
                "road": road,
                "city": city,
                "country": country,
            }
        )

    _cache_set(cache_key, results)
    return results


def reverse_geocode(lat: float, lng: float) -> dict[str, Any] | None:
    """Resolve GPS coordinates to road/city/country via OpenStreetMap Nominatim."""
    lat_f = _as_float(lat)
    lng_f = _as_float(lng)
    if lat_f is None or lng_f is None:
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None

    # Round to ~110m grid (3 decimals) for effective caching while driving
    cache_key = f"rev:{lat_f:.3f},{lng_f:.3f}"
    hit, cached = _cache_get(cache_key)
    if hit:
        return cached

    payload = _http_get_json(
        NOMINATIM_REVERSE_URL,
        {
            "lat": f"{lat_f:.5f}",
            "lon": f"{lng_f:.5f}",
            "format": "jsonv2",
            "addressdetails": 1,
        },
    )
    if not isinstance(payload, dict) or payload.get("error"):
        return None

    address = payload.get("address") if isinstance(payload.get("address"), dict) else {}
    road, city, country = _extract_road_and_city(address)
    display_name = str(payload.get("display_name") or f"{lat_f:.4f}, {lng_f:.4f}")

    result = {
        "lat": round(lat_f, 5),
        "lng": round(lng_f, 5),
        "road": road,
        "city": city,
        "display_name": display_name,
        "country": country,
        "label": _format_place_label(road, city, country, display_name),
    }
    _cache_set(cache_key, result)
    return result


def _classify_fog_risk(
    weather_code: int | None,
    visibility_m: float | None,
    dew_point_spread_c: float | None,
    humidity_pct: float | None,
) -> str:
    is_fog_code = weather_code in (45, 48)
    if (visibility_m is not None and visibility_m < 200.0) or (
        is_fog_code and visibility_m is not None and visibility_m < 500.0
    ):
        return "SEVERE"
    if (
        is_fog_code
        or (visibility_m is not None and visibility_m < 1000.0)
        or (
            dew_point_spread_c is not None
            and dew_point_spread_c <= 1.5
            and (humidity_pct is None or humidity_pct >= 90.0)
        )
    ):
        return "HIGH"
    if (visibility_m is not None and visibility_m < 3000.0) or (
        dew_point_spread_c is not None
        and dew_point_spread_c <= 3.0
        and (humidity_pct is None or humidity_pct >= 82.0)
    ):
        return "MODERATE"
    return "LOW"


def fetch_open_meteo_weather(lat: float, lng: float) -> dict[str, Any] | None:
    """Fetch live meteorological fog/visibility/dew-point data from Open-Meteo."""
    lat_f = _as_float(lat)
    lng_f = _as_float(lng)
    if lat_f is None or lng_f is None:
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None

    # Round to ~1.1km grid (2 decimals) for instant cached weather reuse
    cache_key = f"meteo:{lat_f:.2f},{lng_f:.2f}"
    hit, cached = _cache_get(cache_key)
    if hit:
        return cached

    payload = _http_get_json(
        OPEN_METEO_FORECAST_URL,
        {
            "latitude": f"{lat_f:.4f}",
            "longitude": f"{lng_f:.4f}",
            "current": (
                "temperature_2m,relative_humidity_2m,dew_point_2m,"
                "visibility,weather_code,wind_speed_10m,is_day"
            ),
        },
    )
    if not isinstance(payload, dict):
        return None

    current = payload.get("current")
    if not isinstance(current, dict):
        return None

    temp_c = _as_float(current.get("temperature_2m"))
    humidity_pct = _as_float(current.get("relative_humidity_2m"))
    dew_point_c = _as_float(current.get("dew_point_2m"))
    visibility_m = _as_float(current.get("visibility"))
    weather_code = _as_int(current.get("weather_code"))
    wind_speed_kmh = _as_float(current.get("wind_speed_10m"))
    is_day_raw = current.get("is_day")
    is_day = bool(is_day_raw) if is_day_raw is not None else None

    dew_point_spread_c: float | None = None
    if temp_c is not None and dew_point_c is not None:
        dew_point_spread_c = round(temp_c - dew_point_c, 1)

    weather_description = (
        WMO_WEATHER_CODES.get(weather_code, f"WMO code {weather_code}")
        if weather_code is not None
        else "Unknown"
    )
    fog_risk = _classify_fog_risk(
        weather_code=weather_code,
        visibility_m=visibility_m,
        dew_point_spread_c=dew_point_spread_c,
        humidity_pct=humidity_pct,
    )

    result = {
        "temperature_c": round(temp_c, 1) if temp_c is not None else None,
        "relative_humidity_pct": round(humidity_pct, 1) if humidity_pct is not None else None,
        "dew_point_c": round(dew_point_c, 1) if dew_point_c is not None else None,
        "dew_point_spread_c": dew_point_spread_c,
        "visibility_m": round(visibility_m, 1) if visibility_m is not None else None,
        "weather_code": weather_code,
        "weather_description": weather_description,
        "is_fog_code": weather_code in (45, 48),
        "wind_speed_kmh": round(wind_speed_kmh, 1) if wind_speed_kmh is not None else None,
        "is_day": is_day,
        "fog_risk": fog_risk,
        "observed_at": current.get("time"),
    }
    _cache_set(cache_key, result)
    return result


def get_open_world_context(
    query: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
) -> dict[str, Any]:
    """Orchestrate OSM geocode/reverse-geocode + Open-Meteo live fog context.

    Always returns a structured dict and never raises unhandled exceptions.
    """
    try:
        resolved_lat = _as_float(lat)
        resolved_lng = _as_float(lng)
        location: dict[str, Any] | None = None
        weather: dict[str, Any] | None = None

        if resolved_lat is not None and resolved_lng is not None:
            location = reverse_geocode(resolved_lat, resolved_lng)
            weather = fetch_open_meteo_weather(resolved_lat, resolved_lng)
            if location is None:
                location = {
                    "lat": round(resolved_lat, 5),
                    "lng": round(resolved_lng, 5),
                    "road": None,
                    "city": None,
                    "display_name": f"{resolved_lat:.4f}, {resolved_lng:.4f}",
                    "country": None,
                    "label": f"GPS {resolved_lat:.4f}, {resolved_lng:.4f}",
                }
        elif query and query.strip():
            location = geocode_place(query)
            if location is not None:
                resolved_lat = location["lat"]
                resolved_lng = location["lng"]
                weather = fetch_open_meteo_weather(resolved_lat, resolved_lng)

        has_osm = location is not None and bool(location.get("country") or location.get("road") or location.get("city"))
        has_weather = weather is not None

        if has_weather and has_osm:
            source = "open-meteo+osm"
        elif has_weather:
            source = "open-meteo"
        elif has_osm:
            source = "osm"
        else:
            source = "offline-fallback"

        fog_risk = str(weather["fog_risk"]) if weather else "UNKNOWN"
        place_label = (
            str(location.get("label") or location.get("display_name"))
            if location
            else (query.strip() if query and query.strip() else "Current Road")
        )

        if weather:
            vis_str = (
                f"{int(round(weather['visibility_m']))} m"
                if weather.get("visibility_m") is not None
                else "n/a"
            )
            spread_str = (
                f", dew spread {weather['dew_point_spread_c']}°C"
                if weather.get("dew_point_spread_c") is not None
                else ""
            )
            summary = (
                f"{place_label}: {weather['weather_description']} · "
                f"Met vis {vis_str}{spread_str} · Fog risk {fog_risk}"
            )
        elif has_osm:
            summary = f"{place_label}: OSM road resolved (live weather unavailable)"
        else:
            summary = f"{place_label}: Offline fallback (live open-world feeds unreachable)"

        return {
            "source": source,
            "query": query,
            "location": location,
            "weather": weather,
            "fog_risk": fog_risk,
            "summary": summary,
        }
    except Exception:
        return {
            "source": "offline-fallback",
            "query": query,
            "location": None,
            "weather": None,
            "fog_risk": "UNKNOWN",
            "summary": "Offline fallback (open-world context unavailable)",
        }
