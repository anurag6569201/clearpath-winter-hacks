"""Amazon Rekognition A/B visibility recovery proof + Hautière local CV fallback.

Conforms strictly to `RekognitionProof` in `frontend/src/types/clearpath.ts`:
  - source: 'amazon-rekognition' | 'local-cv-hautiere'
  - raw_label_count, defogged_label_count
  - raw_labels, defogged_labels: [{name, confidence, instances?}]
  - newly_detected_hazards: list[str]
  - edge_gain_pct, contrast_gain_pct, grade
"""

from __future__ import annotations

from typing import Any

SAFETY_LABELS: set[str] = {
    "Car",
    "Vehicle",
    "Truck",
    "Bus",
    "Motorcycle",
    "Bicycle",
    "Person",
    "Pedestrian",
    "Traffic Light",
    "Road Sign",
    "Stop Sign",
    "Transportation",
    "Automobile",
    "Van",
}

WEATHER_LABELS: set[str] = {"Fog", "Mist", "Haze", "Smog"}


def compute_edge_gain_pct(raw_edge_density_pct: float, defog_edge_density_pct: float) -> float:
    """Compute relative visible-edge recovery percentage."""
    base = max(0.5, float(raw_edge_density_pct))
    return round(((float(defog_edge_density_pct) - float(raw_edge_density_pct)) / base) * 100.0, 1)


def grade_recovery(contrast_gain_pct: float, edge_gain_pct: float) -> str:
    """Classify quantitative visibility restoration quality."""
    score = max(float(contrast_gain_pct), float(edge_gain_pct))
    if score >= 120.0:
        return "EXCEPTIONAL"
    if score >= 60.0:
        return "STRONG"
    if score >= 20.0:
        return "MODERATE"
    return "BASELINE"


def build_hautiere_recovery_proof(
    raw_edge_density_pct: float,
    defog_edge_density_pct: float,
    contrast_gain_pct: float,
    raw_rms: float,
    defog_rms: float,
) -> dict[str, Any]:
    """Structured blind contrast-recovery proof when AWS IAM / Rekognition is unavailable."""
    edge_gain = compute_edge_gain_pct(raw_edge_density_pct, defog_edge_density_pct)
    grade = grade_recovery(contrast_gain_pct, edge_gain)
    return {
        "source": "local-cv-hautiere",
        "raw_label_count": 0,
        "defogged_label_count": 0,
        "raw_labels": [],
        "defogged_labels": [],
        "newly_detected_hazards": [],
        "edge_gain_pct": edge_gain,
        "contrast_gain_pct": round(float(contrast_gain_pct), 1),
        "grade": grade,
        "raw_rms_contrast": round(float(raw_rms), 3),
        "defog_rms_contrast": round(float(defog_rms), 3),
        "raw_edge_density_pct": round(float(raw_edge_density_pct), 1),
        "defog_edge_density_pct": round(float(defog_edge_density_pct), 1),
    }


def run_rekognition_comparison(
    raw_jpeg_bytes: bytes,
    defogged_jpeg_bytes: bytes,
    region_name: str = "ap-south-1",
    *,
    raw_edge_density_pct: float = 0.0,
    defog_edge_density_pct: float = 0.0,
    contrast_gain_pct: float = 0.0,
    raw_rms: float = 0.0,
    defog_rms: float = 0.0,
) -> dict[str, Any]:
    """Compare Amazon Rekognition DetectLabels on Raw Fog vs ClearPath Defogged frames.

    Falls back gracefully to Hautière proof if AWS Rekognition fails at runtime.
    """
    edge_gain = compute_edge_gain_pct(raw_edge_density_pct, defog_edge_density_pct)
    grade = grade_recovery(contrast_gain_pct, edge_gain)

    try:
        import boto3

        client = boto3.client("rekognition", region_name=region_name)
        raw_resp = client.detect_labels(
            Image={"Bytes": raw_jpeg_bytes},
            MaxLabels=20,
            MinConfidence=55.0,
        )
        defog_resp = client.detect_labels(
            Image={"Bytes": defogged_jpeg_bytes},
            MaxLabels=20,
            MinConfidence=55.0,
        )

        def _extract(labels: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], float]:
            safety: list[dict[str, Any]] = []
            fog_conf = 0.0
            for item in labels:
                name = str(item.get("Name", ""))
                conf = round(float(item.get("Confidence", 0.0)), 1)
                if name in WEATHER_LABELS:
                    fog_conf = max(fog_conf, conf)
                if name in SAFETY_LABELS:
                    entry: dict[str, Any] = {
                        "name": name,
                        "confidence": conf,
                    }
                    instances = len(item.get("Instances", []) or [])
                    if instances > 0:
                        entry["instances"] = instances
                    safety.append(entry)
            safety.sort(key=lambda x: x["confidence"], reverse=True)
            return safety, round(fog_conf, 1)

        raw_labels, raw_fog_conf = _extract(raw_resp.get("Labels", []))
        defog_labels, defog_fog_conf = _extract(defog_resp.get("Labels", []))

        raw_map = {lbl["name"]: lbl for lbl in raw_labels}
        newly_detected: list[str] = []
        for lbl in defog_labels:
            name = lbl["name"]
            if name not in raw_map:
                newly_detected.append(name)
            elif lbl.get("instances", 0) > raw_map[name].get("instances", 0):
                newly_detected.append(f"{name} (+{lbl['instances'] - raw_map[name].get('instances', 0)})")

        return {
            "source": "amazon-rekognition",
            "raw_label_count": len(raw_labels),
            "defogged_label_count": len(defog_labels),
            "raw_labels": raw_labels,
            "defogged_labels": defog_labels,
            "newly_detected_hazards": newly_detected,
            "edge_gain_pct": edge_gain,
            "contrast_gain_pct": round(float(contrast_gain_pct), 1),
            "grade": grade,
            "fog_label_confidence_before": raw_fog_conf,
            "fog_label_confidence_after": defog_fog_conf,
        }
    except Exception as exc:
        fallback = build_hautiere_recovery_proof(
            raw_edge_density_pct=raw_edge_density_pct,
            defog_edge_density_pct=defog_edge_density_pct,
            contrast_gain_pct=contrast_gain_pct,
            raw_rms=raw_rms,
            defog_rms=defog_rms,
        )
        fallback["rekognition_fallback_reason"] = type(exc).__name__
        return fallback
