"""Comprehensive Smoke & Contract Tests for ClearPath AI AWS Strands Backend.

Verifies:
  1. GET /api/health
  2. GET /api/capabilities + Split AWS Auth Detection (Bedrock Bearer vs IAM)
  3. POST /api/copilot/analyze (sync JSON + tool_trace + Strands metrics)
  4. POST /api/copilot/analyze/stream (SSE stream, real @tool calls, hi-IN & en-IN)
  5. Demo Resilience Guard (cloud model error -> seamless fallback to ClearPathOfflineModel)
  6. GET /api/beacons & POST /api/beacons (2 seeded demo beacons + persistence + TTL)
  7. AWS SAM lambda_handler.py & infrastructure/template.yaml YAML/IAM validation
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import pytest
import yaml
from fastapi.testclient import TestClient

import copilot.agent as copilot_agent
import main as backend_main
from copilot.model_factory import ProviderInfo

REPO_ROOT = Path(__file__).resolve().parents[2]
SAM_TEMPLATE_PATH = REPO_ROOT / "infrastructure" / "template.yaml"


def _clear_cloud_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    for var in (
        "AWS_BEARER_TOKEN_BEDROCK",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "AWS_PROFILE",
        "AWS_DEFAULT_PROFILE",
        "BEACONS_TABLE_NAME",
        "SNAPSHOTS_BUCKET_NAME",
        "BEDROCK_MODEL_ID",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
        "OLLAMA_HOST",
        "CLEARPATH_MODEL_PROVIDER",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("AWS_REGION", "ap-south-1")
    monkeypatch.setenv("CLEARPATH_BEACONS_FILE", str(tmp_path / "beacons.json"))


def _parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for raw_block in body.split("\n\n"):
        block = raw_block.strip()
        if not block:
            continue
        ev_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((ev_name, json.loads("\n".join(data_lines))))
    return events


def _sample_dense_payload(visibility_m: float = 34.0, language: str = "en-IN") -> dict[str, Any]:
    return {
        "telemetry": {
            "visibility_m": visibility_m,
            "imd_category": "VERY_DENSE" if visibility_m < 50 else "DENSE",
            "fog_density_pct": 84.2 if visibility_m < 50 else 62.0,
            "contrast_gain_pct": 168.4,
            "raw_rms_contrast": 0.14,
            "defog_rms_contrast": 0.38,
            "raw_edge_density_pct": 18.5,
            "defog_edge_density_pct": 64.2,
            "brake_lights_detected": 2,
            "fps": 60.0,
            "frame_ms": 2.8,
        },
        "corridor": "Yamuna Expressway · KM 42 (Noida -> Agra)",
        "language": language,
    }


def test_health_and_local_capabilities(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _clear_cloud_env(monkeypatch, tmp_path)
    client = TestClient(backend_main.app)

    health = client.get("/api/health")
    assert health.status_code == 200
    h = health.json()
    assert h["status"] == "ok"
    assert h["provider"] == "strands-local-runtime"
    assert h["strands_sdk_version"].startswith("1.")

    caps_resp = client.get("/api/capabilities")
    assert caps_resp.status_code == 200
    caps = caps_resp.json()
    assert caps["provider"] == "strands-local-runtime"
    assert caps["model_id"] == "clearpath-strands-local-v1"
    assert caps["aws_region"] == "ap-south-1"
    assert caps["bedrock_enabled"] is False
    assert caps["aws_iam_enabled"] is False
    assert caps["rekognition_enabled"] is False
    assert caps["polly_enabled"] is False
    assert caps["dynamodb_enabled"] is False
    assert caps["powertools_enabled"] is True
    assert caps["multimodal_vision"] is False


def test_split_auth_detection_bedrock_bearer_vs_iam(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _clear_cloud_env(monkeypatch, tmp_path)
    client = TestClient(backend_main.app)

    # Bedrock API key ONLY -> unlocks Bedrock Nova Lite, NOT Rekognition/Polly/DynamoDB
    monkeypatch.setenv("AWS_BEARER_TOKEN_BEDROCK", "test-bedrock-bearer-token")
    monkeypatch.setenv("AWS_REGION", "ap-south-1")
    caps = client.get("/api/capabilities").json()
    assert caps["bedrock_enabled"] is True
    assert caps["aws_iam_enabled"] is False
    assert caps["rekognition_enabled"] is False
    assert caps["polly_enabled"] is False
    assert caps["dynamodb_enabled"] is False
    assert caps["provider"] == "amazon-bedrock"
    assert caps["model_id"] == "apac.amazon.nova-lite-v1:0"
    assert caps["multimodal_vision"] is True

    # Smart region model selection for us-east-1
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    caps_us = client.get("/api/capabilities").json()
    assert caps_us["model_id"] == "us.amazon.nova-lite-v1:0"

    # Full IAM + DynamoDB table name -> unlocks all AWS cloud services
    monkeypatch.delenv("AWS_BEARER_TOKEN_BEDROCK", raising=False)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "AKIATESTKEY123456789")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test-secret-access-key")
    monkeypatch.setenv("BEACONS_TABLE_NAME", "ClearPathFogBeacons")
    caps_iam = client.get("/api/capabilities").json()
    assert caps_iam["bedrock_enabled"] is True
    assert caps_iam["aws_iam_enabled"] is True
    assert caps_iam["rekognition_enabled"] is True
    assert caps_iam["polly_enabled"] is True
    assert caps_iam["dynamodb_enabled"] is True


def test_copilot_analyze_sync_real_strands_tools(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _clear_cloud_env(monkeypatch, tmp_path)
    client = TestClient(backend_main.app)

    # Very dense fog (<50m): should execute all 4 @tool functions including beacon publish
    resp = client.post("/api/copilot/analyze", json=_sample_dense_payload(visibility_m=34.0))
    assert resp.status_code == 200
    data = resp.json()

    assert data["provider"] == "strands-local-runtime"
    assert data["model_id"] == "clearpath-strands-local-v1"
    assert data["severity"] == "CRITICAL"
    assert data["imd_category"] == "VERY_DENSE"
    assert 15 <= data["recommended_max_kmh"] <= 25
    assert "34m" in data["headline"]
    assert data["driver_action"]
    assert data["driver_action"].endswith((".", "!", "?", "…"))
    assert "Auto-broadcasted 2h Fog Patch Beacon" in data["driver_action"]
    assert data["spoken_text"]
    assert data["audio_base64"] is None

    proof = data["rekognition_proof"]
    assert proof is not None
    assert proof["source"] == "local-cv-hautiere"
    assert proof["contrast_gain_pct"] == 168.4
    assert proof["grade"] == "EXCEPTIONAL"

    metrics = data["strands_metrics"]
    assert metrics["cycles"] >= 2
    assert metrics["tool_calls"] == 4
    assert metrics["total_duration_ms"] >= 1

    trace = data["tool_trace"]
    tool_names = [step["tool"] for step in trace]
    assert tool_names == [
        "classify_imd_and_safe_speed",
        "benchmark_visibility_recovery",
        "prepare_voice_safety_alert",
        "publish_fog_hazard_beacon",
    ]
    assert all(step["status"] == "done" and step["summary"] for step in trace)

    # Dense fog (120m >= 50m): should execute 3 @tool functions (no auto-beacon)
    resp2 = client.post("/api/copilot/analyze", json=_sample_dense_payload(visibility_m=120.0))
    assert resp2.status_code == 200
    data2 = resp2.json()
    assert data2["imd_category"] == "DENSE"
    assert data2["severity"] == "HIGH"
    assert data2["strands_metrics"]["tool_calls"] == 3


def test_copilot_analyze_sse_stream_and_hindi_voice(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _clear_cloud_env(monkeypatch, tmp_path)
    client = TestClient(backend_main.app)

    resp = client.post(
        "/api/copilot/analyze/stream",
        json=_sample_dense_payload(visibility_m=32.0, language="hi-IN"),
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    assert resp.headers.get("x-accel-buffering") == "no"
    assert "no-cache" in resp.headers.get("cache-control", "")

    events = _parse_sse_events(resp.text)
    event_names = [name for name, _ in events]
    assert "tool_call" in event_names
    assert "tool_result" in event_names
    assert "text_delta" in event_names
    assert event_names[-1] == "done"

    tool_calls = [payload for name, payload in events if name == "tool_call"]
    tool_results = [payload for name, payload in events if name == "tool_result"]
    assert len(tool_calls) == 4
    assert len(tool_results) == 4
    assert all("latency_ms" in tr and "summary" in tr and "data" in tr for tr in tool_results)

    done = events[-1][1]
    assert done["imd_category"] == "VERY_DENSE"
    assert done["severity"] == "CRITICAL"
    assert done["strands_metrics"]["cycles"] >= 2
    assert done["strands_metrics"]["tool_calls"] == 4
    assert "kohra" in done["spoken_text"].lower() or "drishyata" in done["spoken_text"].lower()


def test_demo_resilience_guard_cloud_fallback(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """If a Tier-1 cloud model throws an auth/throttle error, stream seamlessly falls back."""
    _clear_cloud_env(monkeypatch, tmp_path)

    class FailingCloudModel:
        def update_config(self, **kwargs: Any) -> None:
            pass

        def get_config(self) -> dict[str, Any]:
            return {"model_id": "apac.amazon.nova-lite-v1:0"}

        async def structured_output(self, *args: Any, **kwargs: Any):
            raise RuntimeError("Simulated Bedrock AccessDeniedException")
            yield  # pragma: no cover

        async def stream(self, *args: Any, **kwargs: Any):
            raise RuntimeError("Simulated Bedrock AccessDeniedException")
            yield  # pragma: no cover

    fake_info = ProviderInfo(
        provider="amazon-bedrock",
        model_id="apac.amazon.nova-lite-v1:0",
        multimodal_vision=True,
        aws_region="ap-south-1",
        tier=1,
    )
    monkeypatch.setattr(
        copilot_agent,
        "build_strands_model",
        lambda settings=None: (FailingCloudModel(), fake_info),
    )

    client = TestClient(backend_main.app)
    resp = client.post("/api/copilot/analyze/stream", json=_sample_dense_payload(visibility_m=38.0))
    assert resp.status_code == 200

    events = _parse_sse_events(resp.text)
    warnings = [p for name, p in events if name == "warning"]
    assert len(warnings) == 1
    assert warnings[0]["fallback_provider"] == "strands-local-runtime"

    done = events[-1][1]
    assert events[-1][0] == "done"
    assert done["provider"] == "strands-local-runtime"
    assert done["strands_metrics"]["tool_calls"] == 4


def test_beacons_seeded_and_create_roundtrip(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _clear_cloud_env(monkeypatch, tmp_path)
    client = TestClient(backend_main.app)

    initial = client.get("/api/beacons")
    assert initial.status_code == 200
    body = initial.json()
    assert body["storage_mode"] == "local-sam-compatible-store"
    assert len(body["beacons"]) == 2

    created_resp = client.post(
        "/api/beacons",
        json={
            "corridor": "NH-44 · Ambala Fog Belt KM 205",
            "visibility_m": 28.0,
            "imd_category": "VERY_DENSE",
            "fog_density_pct": 88.5,
            "summary": "Zero-visibility fog bank across toll plaza approach",
        },
    )
    assert created_resp.status_code == 200
    created = created_resp.json()
    assert created["beacon_id"].startswith("fp-")
    assert created["imd_category"] == "VERY_DENSE"
    assert created["storage_mode"] == "local-sam-compatible-store"
    assert created["timestamp_ist"].endswith("+05:30")
    assert created["expires_at"] > 1700000000

    after = client.get("/api/beacons").json()
    assert len(after["beacons"]) == 3
    assert any(b["beacon_id"] == created["beacon_id"] for b in after["beacons"])


def test_lambda_handler_and_sam_template_validation() -> None:
    import lambda_handler

    assert callable(lambda_handler.handler)

    # Validate CloudFormation / AWS SAM YAML syntax (supporting !Ref, !Sub, !GetAtt tags)
    class _CFNLoader(yaml.SafeLoader):
        pass

    for tag in ("!Ref", "!Sub", "!GetAtt", "!Join", "!If"):
        _CFNLoader.add_constructor(
            tag,
            lambda loader, node, t=tag: {
                t: loader.construct_scalar(node)
                if isinstance(node, yaml.ScalarNode)
                else loader.construct_sequence(node)
            },
        )

    assert SAM_TEMPLATE_PATH.is_file()
    template = yaml.load(SAM_TEMPLATE_PATH.read_text(encoding="utf-8"), Loader=_CFNLoader)

    assert template["AWSTemplateFormatVersion"] == "2010-09-09"
    assert template["Transform"] == "AWS::Serverless-2016-10-31"
    assert template["Globals"]["Function"]["Runtime"] == "python3.12"

    resources = template["Resources"]
    assert resources["ClearPathApi"]["Type"] == "AWS::Serverless::HttpApi"
    assert resources["FogCopilotFunction"]["Type"] == "AWS::Serverless::Function"
    assert resources["FogBeaconsTable"]["Type"] == "AWS::DynamoDB::Table"
    assert resources["FogBeaconsTable"]["Properties"]["BillingMode"] == "PAY_PER_REQUEST"
    assert resources["FogBeaconsTable"]["Properties"]["TimeToLiveSpecification"]["Enabled"] is True
    assert resources["SnapshotsBucket"]["Type"] == "AWS::S3::Bucket"
    assert resources["SnapshotsBucket"]["Properties"]["PublicAccessBlockConfiguration"]["BlockPublicAcls"] is True

    # Verify least-privilege IAM includes BOTH Bedrock cross-region ARNs + Rekognition + Polly
    policies = resources["FogCopilotFunction"]["Properties"]["Policies"]
    statements = [
        stmt
        for policy in policies
        if isinstance(policy, dict) and "Statement" in policy
        for stmt in policy["Statement"]
    ]
    bedrock_stmt = next(s for s in statements if "bedrock:InvokeModel" in s["Action"])
    resources_str = json.dumps(bedrock_stmt["Resource"])
    assert "inference-profile/*amazon.nova-*" in resources_str
    assert "arn:aws:bedrock:*::foundation-model/amazon.nova-*" in resources_str
    assert "arn:aws:bedrock:::foundation-model/amazon.nova-*" in resources_str

    ai_stmt = next(s for s in statements if "rekognition:DetectLabels" in s["Action"])
    assert "polly:SynthesizeSpeech" in ai_stmt["Action"]


def test_driver_action_trim_never_cuts_mid_word() -> None:
    short = "IMD Very Dense Fog (34m). Cap speed at <=25 km/h. Beacon live."
    assert copilot_agent._trim_cleanly(short, max_chars=560) == short

    # Over-length with sentence boundary -> trims at complete sentence
    long_sentences = (
        "IMD Very Dense Fog (24m visibility) on Yamuna Expressway KM 42. "
        "Cap speed at <=20 km/h and keep low beams plus fog lamps on continuously. "
        "ClearPath restored +145.0% contrast across the road corridor ahead. "
        + "Extra trailing detail that exceeds limit. " * 12
    )
    trimmed = copilot_agent._trim_cleanly(long_sentences, max_chars=240)
    assert len(trimmed) <= 240
    assert trimmed.endswith(".")

    # Over-length single sentence -> trims cleanly at word boundary with ellipsis
    single_run = " ".join(["visibility"] * 80)
    trimmed_word = copilot_agent._trim_cleanly(single_run, max_chars=120)
    assert len(trimmed_word) <= 121
    assert trimmed_word.endswith("…")
    assert trimmed_word[:-1].endswith("visibility")


def test_dynamodb_beacon_decimal_roundtrip_and_pagination(tmp_path: Path) -> None:
    import time
    from decimal import Decimal
    from aws_services.beacon_store import (
        DynamoDBBeaconStore,
        LocalJSONBeaconStore,
        _from_dynamodb_item,
        _to_dynamodb_item,
    )

    now = int(time.time())
    sample = {
        "beacon_id": "fp-20261220-test01",
        "corridor": "Yamuna Expressway · KM 42",
        "visibility_m": 34.5,
        "imd_category": "VERY_DENSE",
        "fog_density_pct": 84.2,
        "summary": "Dense fog pocket",
        "timestamp_ist": "2026-12-20T21:45:00+05:30",
        "expires_at": now + 3600,
        "storage_mode": "aws-sam-dynamodb",
    }
    ddb_item = _to_dynamodb_item(sample)
    assert isinstance(ddb_item["visibility_m"], Decimal)
    assert isinstance(ddb_item["fog_density_pct"], Decimal)
    assert isinstance(ddb_item["expires_at"], int)

    restored = _from_dynamodb_item(ddb_item)
    assert isinstance(restored["visibility_m"], float)
    assert isinstance(restored["fog_density_pct"], float)
    assert isinstance(restored["expires_at"], int)
    assert restored["visibility_m"] == 34.5
    assert restored["storage_mode"] == "aws-sam-dynamodb"

    class _FakeTable:
        def __init__(self) -> None:
            self.pages = [
                {
                    "Items": [{**ddb_item, "beacon_id": "fp-expired", "expires_at": Decimal(now - 60)}],
                    "LastEvaluatedKey": {"beacon_id": "fp-expired"},
                },
                {
                    "Items": [ddb_item],
                },
            ]
            self.scan_calls = 0

        def scan(self, **kwargs: Any) -> dict[str, Any]:
            page = self.pages[self.scan_calls]
            self.scan_calls += 1
            return page

        def put_item(self, Item: dict[str, Any]) -> None:
            self.last_put = Item

    fake_table = _FakeTable()
    store = DynamoDBBeaconStore(
        table_name="clearpath-fog-beacons",
        region_name="ap-south-1",
        fallback=LocalJSONBeaconStore(tmp_path / "fallback.json"),
    )
    store._table = lambda: fake_table  # type: ignore[method-assign]

    listed = store.list_beacons(limit=10)
    assert fake_table.scan_calls == 2
    assert len(listed) == 1
    assert listed[0]["beacon_id"] == "fp-20261220-test01"
    assert listed[0]["storage_mode"] == "aws-sam-dynamodb"

    created = store.create_beacon(
        corridor="NH-44 · Ambala",
        visibility_m=29.0,
        imd_category="VERY_DENSE",
        fog_density_pct=89.5,
        summary="Whiteout bank",
    )
    assert created["storage_mode"] == "aws-sam-dynamodb"
    assert isinstance(fake_table.last_put["visibility_m"], Decimal)
