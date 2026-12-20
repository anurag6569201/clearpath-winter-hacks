"""Dual-mode Fog Hazard Beacon Store (Amazon DynamoDB TTL vs Local SAM-Compatible JSON).

Both implementations share the exact AWS SAM DynamoDB table schema defined in
infrastructure/template.yaml (`beacon_id` HASH key, `expires_at` 2-hour TTL).
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
import time
import uuid
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from config import ClearPathSettings, get_settings

IST = timezone(timedelta(hours=5, minutes=30))
BEACON_TTL_SECONDS = 2 * 60 * 60  # 2 hours

VALID_IMD_CATEGORIES = {"VERY_DENSE", "DENSE", "MODERATE", "SHALLOW", "CLEAR"}

# Midpoint coordinates (lat, lng) for North India winter fog corridors.
CORRIDOR_MIDPOINTS: tuple[tuple[tuple[str, ...], tuple[float, float]], ...] = (
    (("yamuna", "jewar", "noida -> agra", "noida-agra"), (28.2080, 77.5950)),
    (("meerut", "ghaziabad", "hindon", "dme"), (28.6410, 77.3670)),
    (("ambala",), (30.3752, 76.7821)),
    (("sonipat", "karnal", "nh-44", "nh44", "panipat"), (29.0588, 77.0880)),
    (("agra-lucknow", "agra–lucknow", "lucknow", "etawah", "kannauj"), (27.0238, 79.0510)),
    (("eastern peripheral", "epe", "kundli", "palwal"), (28.8150, 77.4500)),
)


def _resolve_coordinates(
    corridor: str,
    lat: float | None = None,
    lng: float | None = None,
) -> tuple[float | None, float | None]:
    """Return validated (lat, lng) or fall back to known corridor midpoint coordinates."""
    if lat is not None and lng is not None:
        try:
            f_lat = float(lat)
            f_lng = float(lng)
            if -90.0 <= f_lat <= 90.0 and -180.0 <= f_lng <= 180.0:
                return round(f_lat, 5), round(f_lng, 5)
        except (TypeError, ValueError):
            pass

    lower = (corridor or "").lower()
    for keywords, coords in CORRIDOR_MIDPOINTS:
        if any(kw in lower for kw in keywords):
            return coords
    return None, None


def _ensure_beacon_coords(beacon: dict[str, Any]) -> dict[str, Any]:
    """Ensure returned beacon includes optional lat/lng keys without mutating callers."""
    has_lat = beacon.get("lat") is not None
    has_lng = beacon.get("lng") is not None
    if has_lat and has_lng:
        return beacon
    resolved_lat, resolved_lng = _resolve_coordinates(
        str(beacon.get("corridor", "")),
        beacon.get("lat"),
        beacon.get("lng"),
    )
    return {
        **beacon,
        "lat": resolved_lat,
        "lng": resolved_lng,
    }


def _now_ist_iso() -> str:
    return datetime.now(IST).isoformat(timespec="seconds")


def _generate_beacon_id() -> str:
    stamp = datetime.now(IST).strftime("%Y%m%d")
    short = uuid.uuid4().hex[:6]
    return f"fp-{stamp}-{short}"


def _normalize_imd(imd_category: str, visibility_m: float) -> str:
    upper = (imd_category or "").strip().upper()
    if upper in VALID_IMD_CATEGORIES:
        return upper
    if visibility_m < 50:
        return "VERY_DENSE"
    if visibility_m < 200:
        return "DENSE"
    if visibility_m < 500:
        return "MODERATE"
    if visibility_m < 1000:
        return "SHALLOW"
    return "CLEAR"


def _seed_demo_beacons(storage_mode: str) -> list[dict[str, Any]]:
    """Create 2 realistic North India winter fog demo beacons with active 2-hour TTL."""
    now_epoch = int(time.time())
    now_ist = datetime.now(IST)
    t1 = (now_ist - timedelta(minutes=8)).isoformat(timespec="seconds")
    t2 = (now_ist - timedelta(minutes=19)).isoformat(timespec="seconds")
    return [
        {
            "beacon_id": f"fp-{now_ist.strftime('%Y%m%d')}-ymn42",
            "corridor": "Yamuna Expressway · KM 42 (Noida -> Agra)",
            "visibility_m": 34.0,
            "imd_category": "VERY_DENSE",
            "fog_density_pct": 84.2,
            "summary": "Sudden whiteout pocket near Jewar toll; stalled heavy vehicles on left lane",
            "timestamp_ist": t1,
            "expires_at": now_epoch + BEACON_TTL_SECONDS - 480,
            "storage_mode": storage_mode,
            "lat": 28.2080,
            "lng": 77.5950,
        },
        {
            "beacon_id": f"fp-{now_ist.strftime('%Y%m%d')}-dme62",
            "corridor": "Delhi-Meerut Expy · Ghaziabad Sector 62",
            "visibility_m": 112.0,
            "imd_category": "DENSE",
            "fog_density_pct": 61.5,
            "summary": "Dense Hindon river-basin fog wall across elevated deck; low-beam glare on ramp",
            "timestamp_ist": t2,
            "expires_at": now_epoch + BEACON_TTL_SECONDS - 1140,
            "storage_mode": storage_mode,
            "lat": 28.6410,
            "lng": 77.3670,
        },
    ]


class BeaconStore(ABC):
    """Repository interface shared by DynamoDBBeaconStore and LocalJSONBeaconStore."""

    storage_mode: str

    @abstractmethod
    def list_beacons(self, limit: int = 20) -> list[dict[str, Any]]:
        """Return active (non-expired) beacons sorted newest first."""

    @abstractmethod
    def create_beacon(
        self,
        corridor: str,
        visibility_m: float,
        imd_category: str,
        fog_density_pct: float,
        summary: str,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        """Persist and return a new Fog Patch Beacon with 2-hour TTL."""


class LocalJSONBeaconStore(BeaconStore):
    """Thread-safe local JSON store matching the exact AWS SAM DynamoDB schema."""

    storage_mode = "local-sam-compatible-store"

    def __init__(self, file_path: Path) -> None:
        self.file_path = Path(file_path)
        self._lock = threading.Lock()
        self._ensure_initialized()

    def _ensure_initialized(self) -> None:
        with self._lock:
            self.file_path.parent.mkdir(parents=True, exist_ok=True)
            if not self.file_path.exists():
                self._write_unlocked(_seed_demo_beacons(self.storage_mode))
                return
            items = self._read_unlocked()
            now_epoch = int(time.time())
            active = [b for b in items if int(b.get("expires_at", 0)) > now_epoch]
            if not active:
                self._write_unlocked(_seed_demo_beacons(self.storage_mode))

    def _read_unlocked(self) -> list[dict[str, Any]]:
        if not self.file_path.exists():
            return []
        try:
            raw = self.file_path.read_text(encoding="utf-8").strip()
            if not raw:
                return []
            data = json.loads(raw)
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _write_unlocked(self, beacons: list[dict[str, Any]]) -> None:
        self.file_path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(
            dir=str(self.file_path.parent),
            prefix=".beacons-",
            suffix=".tmp",
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(beacons, handle, indent=2, ensure_ascii=False)
            os.replace(tmp_path, self.file_path)
        except Exception:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
            raise

    def list_beacons(self, limit: int = 20) -> list[dict[str, Any]]:
        now_epoch = int(time.time())
        with self._lock:
            items = self._read_unlocked()
            active = [b for b in items if int(b.get("expires_at", 0)) > now_epoch]
            if not active:
                active = _seed_demo_beacons(self.storage_mode)
                self._write_unlocked(active)
            elif len(active) != len(items):
                self._write_unlocked(active)
        active.sort(key=lambda b: (b.get("timestamp_ist", ""), b.get("expires_at", 0)), reverse=True)
        return [_ensure_beacon_coords(b) for b in active[: max(1, limit)]]

    def create_beacon(
        self,
        corridor: str,
        visibility_m: float,
        imd_category: str,
        fog_density_pct: float,
        summary: str,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        now_epoch = int(time.time())
        clean_corridor = (corridor or "NH-44 · North India Fog Corridor").strip()[:160]
        resolved_lat, resolved_lng = _resolve_coordinates(clean_corridor, lat, lng)
        beacon: dict[str, Any] = {
            "beacon_id": _generate_beacon_id(),
            "corridor": clean_corridor,
            "visibility_m": round(max(1.0, float(visibility_m)), 1),
            "imd_category": _normalize_imd(imd_category, visibility_m),
            "fog_density_pct": round(min(100.0, max(0.0, float(fog_density_pct))), 1),
            "summary": (summary or "Dense winter fog pocket reported by ClearPath Copilot").strip()[:280],
            "timestamp_ist": _now_ist_iso(),
            "expires_at": now_epoch + BEACON_TTL_SECONDS,
            "storage_mode": self.storage_mode,
            "lat": resolved_lat,
            "lng": resolved_lng,
        }
        with self._lock:
            items = self._read_unlocked()
            active = [b for b in items if int(b.get("expires_at", 0)) > now_epoch]
            active.insert(0, beacon)
            self._write_unlocked(active[:100])
        return beacon


def _to_dynamodb_item(beacon: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in beacon.items():
        if v is None:
            continue
        if isinstance(v, float):
            precision = 5 if k in ("lat", "lng") else 3
            out[k] = Decimal(str(round(v, precision)))
        else:
            out[k] = v
    return out


def _from_dynamodb_item(item: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in item.items():
        if isinstance(v, Decimal):
            out[k] = int(v) if k == "expires_at" else float(v)
        else:
            out[k] = v
    out["storage_mode"] = "aws-sam-dynamodb"
    return out


class DynamoDBBeaconStore(BeaconStore):
    """Amazon DynamoDB BeaconStore with seamless fallback to LocalJSONBeaconStore."""

    storage_mode = "aws-sam-dynamodb"

    def __init__(
        self,
        table_name: str,
        region_name: str,
        fallback: LocalJSONBeaconStore,
    ) -> None:
        self.table_name = table_name
        self.region_name = region_name
        self.fallback = fallback

    def _table(self):
        import boto3

        return boto3.resource("dynamodb", region_name=self.region_name).Table(self.table_name)

    def list_beacons(self, limit: int = 20) -> list[dict[str, Any]]:
        now_epoch = int(time.time())
        try:
            from boto3.dynamodb.conditions import Attr

            table = self._table()
            active: list[dict[str, Any]] = []
            scan_kwargs: dict[str, Any] = {
                "FilterExpression": Attr("expires_at").gt(now_epoch),
                "Limit": max(50, limit * 3),
            }
            for _ in range(5):
                resp = table.scan(**scan_kwargs)
                for raw_item in resp.get("Items", []):
                    item = _from_dynamodb_item(raw_item)
                    if int(item.get("expires_at", 0)) > now_epoch:
                        active.append(item)
                last_key = resp.get("LastEvaluatedKey")
                if not last_key or len(active) >= max(20, limit * 2):
                    break
                scan_kwargs["ExclusiveStartKey"] = last_key

            active.sort(key=lambda b: (b.get("timestamp_ist", ""), b.get("expires_at", 0)), reverse=True)
            return [_ensure_beacon_coords(b) for b in active[: max(1, limit)]]
        except Exception:
            return self.fallback.list_beacons(limit=limit)

    def create_beacon(
        self,
        corridor: str,
        visibility_m: float,
        imd_category: str,
        fog_density_pct: float,
        summary: str,
        lat: float | None = None,
        lng: float | None = None,
    ) -> dict[str, Any]:
        now_epoch = int(time.time())
        clean_corridor = (corridor or "NH-44 · North India Fog Corridor").strip()[:160]
        resolved_lat, resolved_lng = _resolve_coordinates(clean_corridor, lat, lng)
        beacon: dict[str, Any] = {
            "beacon_id": _generate_beacon_id(),
            "corridor": clean_corridor,
            "visibility_m": round(max(1.0, float(visibility_m)), 1),
            "imd_category": _normalize_imd(imd_category, visibility_m),
            "fog_density_pct": round(min(100.0, max(0.0, float(fog_density_pct))), 1),
            "summary": (summary or "Dense winter fog pocket reported by ClearPath Copilot").strip()[:280],
            "timestamp_ist": _now_ist_iso(),
            "expires_at": now_epoch + BEACON_TTL_SECONDS,
            "storage_mode": self.storage_mode,
            "lat": resolved_lat,
            "lng": resolved_lng,
        }
        try:
            self._table().put_item(Item=_to_dynamodb_item(beacon))
            return beacon
        except Exception:
            return self.fallback.create_beacon(
                corridor=corridor,
                visibility_m=visibility_m,
                imd_category=imd_category,
                fog_density_pct=fog_density_pct,
                summary=summary,
                lat=lat,
                lng=lng,
            )


def get_beacon_store(settings: ClearPathSettings | None = None) -> BeaconStore:
    """Factory selecting DynamoDBBeaconStore (AWS Cloud) or LocalJSONBeaconStore."""
    cfg = settings or get_settings()
    local_store = LocalJSONBeaconStore(cfg.local_beacons_path)
    if cfg.dynamodb_enabled and cfg.beacons_table_name:
        return DynamoDBBeaconStore(
            table_name=cfg.beacons_table_name,
            region_name=cfg.aws_region,
            fallback=local_store,
        )
    return local_store
