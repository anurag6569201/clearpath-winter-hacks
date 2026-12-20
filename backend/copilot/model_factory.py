"""4-Tier AWS Strands Agents Provider Factory.

Priority order (when CLEARPATH_MODEL_PROVIDER=auto):
  Tier 1: Amazon Bedrock (`BedrockModel` — Amazon Nova Lite via AWS_BEARER_TOKEN_BEDROCK or IAM)
  Tier 2: Google Gemini (`GeminiModel`) or OpenAI (`OpenAIModel`) if key + optional extra installed
  Tier 3: Local Ollama (`OllamaModel`) if OLLAMA_HOST reachable AND model supports `tools` via `/api/show`
  Tier 4: `ClearPathOfflineModel(strands.models.Model)` — zero-dependency local Strands runtime
"""

from __future__ import annotations

import importlib.util
import os
from dataclasses import dataclass
from typing import Literal

import httpx
from strands.models import Model

from config import ClearPathSettings, get_settings
from copilot.offline_model import ClearPathOfflineModel

StrandsProviderLiteral = Literal[
    "amazon-bedrock",
    "strands-gemini",
    "strands-openai",
    "strands-ollama-local",
    "strands-local-runtime",
]


@dataclass(frozen=True)
class ProviderInfo:
    provider: StrandsProviderLiteral
    model_id: str
    multimodal_vision: bool
    aws_region: str
    tier: int


def _has_module(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except Exception:
        return False


def _probe_ollama_tool_model(host: str, preferred_model: str | None = None) -> tuple[str | None, bool]:
    """Check Ollama /api/tags + /api/show capabilities for a tool-capable local model.

    Returns (model_id, supports_vision). Models without 'tools' capability are
    skipped to prevent Ollama HTTP 400 errors with Strands Agents tools.
    """
    base = host.rstrip("/")
    try:
        with httpx.Client(timeout=0.5) as client:
            tags_resp = client.get(f"{base}/api/tags")
            if tags_resp.status_code != 200:
                return None, False
            models = tags_resp.json().get("models", [])
            names = [m.get("name") for m in models if isinstance(m, dict) and m.get("name")]
            if not names:
                return None, False

            candidates: list[str] = []
            if preferred_model and preferred_model in names:
                candidates.append(preferred_model)
            candidates.extend(n for n in names if n not in candidates)

            fallback_tools_only: str | None = None
            for name in candidates[:8]:
                show_resp = client.post(f"{base}/api/show", json={"name": name})
                if show_resp.status_code != 200:
                    continue
                caps = set(show_resp.json().get("capabilities") or [])
                if "tools" in caps and "vision" in caps:
                    return name, True
                if "tools" in caps and fallback_tools_only is None:
                    fallback_tools_only = name

            if fallback_tools_only:
                return fallback_tools_only, False
    except Exception:
        return None, False
    return None, False


def detect_provider_info(settings: ClearPathSettings | None = None) -> ProviderInfo:
    """Inspect active environment and return the Strands provider that will be selected."""
    cfg = settings or get_settings()
    pref = cfg.model_provider_preference

    # Tier 1: Amazon Bedrock (Amazon Nova Lite via Bearer Token or IAM)
    if pref == "bedrock" or (pref == "auto" and cfg.bedrock_enabled):
        return ProviderInfo(
            provider="amazon-bedrock",
            model_id=cfg.bedrock_model_id,
            multimodal_vision=True,
            aws_region=cfg.aws_region,
            tier=1,
        )

    # Tier 2a: Strands GeminiModel (requires optional google-genai extra)
    if (pref == "gemini" or (pref == "auto" and cfg.gemini_api_key)) and cfg.gemini_api_key:
        if _has_module("google.genai"):
            return ProviderInfo(
                provider="strands-gemini",
                model_id=os.getenv("GEMINI_MODEL_ID", "gemini-2.5-flash"),
                multimodal_vision=True,
                aws_region=cfg.aws_region,
                tier=2,
            )

    # Tier 2b: Strands OpenAIModel (requires optional openai extra)
    if (pref == "openai" or (pref == "auto" and cfg.openai_api_key)) and cfg.openai_api_key:
        if _has_module("openai"):
            return ProviderInfo(
                provider="strands-openai",
                model_id=os.getenv("OPENAI_MODEL_ID", "gpt-4o-mini"),
                multimodal_vision=True,
                aws_region=cfg.aws_region,
                tier=2,
            )

    # Tier 3: Local Ollama (only probe when OLLAMA_HOST is configured or explicitly requested)
    if (pref == "ollama" or (pref == "auto" and cfg.ollama_host)) and _has_module("ollama"):
        host = cfg.ollama_host or "http://127.0.0.1:11434"
        model_id, supports_vision = _probe_ollama_tool_model(host, cfg.ollama_model)
        if model_id:
            return ProviderInfo(
                provider="strands-ollama-local",
                model_id=model_id,
                multimodal_vision=supports_vision,
                aws_region=cfg.aws_region,
                tier=3,
            )

    # Tier 4: Zero-Dependency Offline Strands Model
    return ProviderInfo(
        provider="strands-local-runtime",
        model_id="clearpath-strands-local-v1",
        multimodal_vision=False,
        aws_region=cfg.aws_region,
        tier=4,
    )


def build_offline_model(settings: ClearPathSettings | None = None) -> tuple[Model, ProviderInfo]:
    """Instantiate Tier-4 ClearPathOfflineModel explicitly (used directly & as runtime fallback)."""
    cfg = settings or get_settings()
    info = ProviderInfo(
        provider="strands-local-runtime",
        model_id="clearpath-strands-local-v1",
        multimodal_vision=False,
        aws_region=cfg.aws_region,
        tier=4,
    )
    return ClearPathOfflineModel(model_id=info.model_id), info


def build_strands_model(settings: ClearPathSettings | None = None) -> tuple[Model, ProviderInfo]:
    """Instantiate the highest-tier configured Strands Model cleanly."""
    cfg = settings or get_settings()
    info = detect_provider_info(cfg)

    try:
        if info.provider == "amazon-bedrock":
            from botocore.config import Config as BotocoreConfig
            from strands.models.bedrock import BedrockModel

            kwargs: dict[str, object] = {
                "model_id": info.model_id,
                "region_name": cfg.aws_region,
                "temperature": 0.2,
                "max_tokens": 768,
                "boto_client_config": BotocoreConfig(
                    retries={"max_attempts": 3, "mode": "adaptive"},
                ),
            }
            if cfg.aws_bearer_token_bedrock:
                kwargs["api_key"] = cfg.aws_bearer_token_bedrock
            return BedrockModel(**kwargs), info

        if info.provider == "strands-gemini" and cfg.gemini_api_key:
            from strands.models.gemini import GeminiModel

            model = GeminiModel(
                client_args={"api_key": cfg.gemini_api_key},
                model_id=info.model_id,
                params={"temperature": 0.2, "max_output_tokens": 768},
            )
            return model, info

        if info.provider == "strands-openai" and cfg.openai_api_key:
            from strands.models.openai import OpenAIModel

            model = OpenAIModel(
                client_args={"api_key": cfg.openai_api_key},
                model_id=info.model_id,
                params={"temperature": 0.2, "max_tokens": 768},
            )
            return model, info

        if info.provider == "strands-ollama-local":
            from strands.models.ollama import OllamaModel

            host = cfg.ollama_host or "http://127.0.0.1:11434"
            model = OllamaModel(
                host=host,
                model_id=info.model_id,
                temperature=0.2,
            )
            return model, info
    except Exception:
        # Clean demo-resilient fallback if optional client SDK initialization fails
        return build_offline_model(cfg)

    return build_offline_model(cfg)
