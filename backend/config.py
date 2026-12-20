"""ClearPath AI — Runtime configuration & split AWS authentication detection.

Loads backend/.env (with repository root .env fallback) via python-dotenv and
separately detects:
  - bedrock_enabled: AWS_BEARER_TOKEN_BEDROCK or AWS IAM credentials
  - aws_iam_enabled: Standard AWS IAM credentials (required for Rekognition,
    Polly, and DynamoDB; Bedrock bearer keys do NOT authenticate these services)
"""

from __future__ import annotations

import importlib.metadata
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent


def load_environment() -> None:
    """Load backend/.env first, then optional root .env fallback without overriding shell vars."""
    backend_env = BACKEND_DIR / ".env"
    root_env = REPO_ROOT / ".env"
    if backend_env.is_file():
        load_dotenv(backend_env, override=False)
    if root_env.is_file():
        load_dotenv(root_env, override=False)

    # Ensure Powertools defaults are set cleanly for local & Lambda parity
    os.environ.setdefault("POWERTOOLS_SERVICE_NAME", "fog-copilot")
    os.environ.setdefault("POWERTOOLS_METRICS_NAMESPACE", "ClearPath/WinterFog")


load_environment()


def default_bedrock_model_for_region(region: str) -> str:
    """Select the optimal Amazon Nova Lite cross-region inference profile for an AWS region."""
    normalized = (region or "ap-south-1").strip().lower()
    if normalized.startswith("ap-"):
        return "apac.amazon.nova-lite-v1:0"
    if normalized.startswith("us-"):
        return "us.amazon.nova-lite-v1:0"
    if normalized.startswith("eu-"):
        return "eu.amazon.nova-lite-v1:0"
    return "global.amazon.nova-lite-v1:0"


def _detect_aws_iam_credentials() -> bool:
    """Detect standard AWS IAM credentials without blocking on EC2 IMDS timeouts.

    Checks:
      1. Explicit AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY env vars
      2. Lambda / ECS / EKS IRSA runtime execution credentials
      3. AWS_PROFILE or ~/.aws/credentials resolved via boto3.Session
    """
    access_key = os.getenv("AWS_ACCESS_KEY_ID", "").strip()
    secret_key = os.getenv("AWS_SECRET_ACCESS_KEY", "").strip()
    if access_key and secret_key:
        return True

    # Serverless / container IAM execution role markers
    if any(
        os.getenv(var, "").strip()
        for var in (
            "AWS_LAMBDA_FUNCTION_NAME",
            "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            "AWS_WEB_IDENTITY_TOKEN_FILE",
        )
    ):
        return True

    # Honor explicit AWS_PROFILE or shared credentials file without probing EC2 IMDS
    profile = os.getenv("AWS_PROFILE", "").strip() or os.getenv("AWS_DEFAULT_PROFILE", "").strip()
    creds_file = Path(os.getenv("AWS_SHARED_CREDENTIALS_FILE", str(Path.home() / ".aws" / "credentials")))
    if not profile and not creds_file.is_file():
        return False

    try:
        import boto3

        session = boto3.Session(profile_name=profile or None)
        creds = session.get_credentials()
        if creds is None:
            return False
        frozen = creds.get_frozen_credentials()
        return bool(frozen and frozen.access_key and frozen.secret_key)
    except Exception:
        return False


def get_strands_sdk_version() -> str:
    """Return the installed strands-agents package version."""
    try:
        return importlib.metadata.version("strands-agents")
    except importlib.metadata.PackageNotFoundError:
        return "unknown"


@dataclass(frozen=True)
class ClearPathSettings:
    strands_sdk_version: str
    model_provider_preference: str
    aws_region: str
    bedrock_model_id: str
    aws_bearer_token_bedrock: Optional[str]
    bedrock_enabled: bool
    aws_iam_enabled: bool
    rekognition_enabled: bool
    polly_enabled: bool
    dynamodb_enabled: bool
    powertools_enabled: bool
    beacons_table_name: Optional[str]
    snapshots_bucket_name: Optional[str]
    powertools_service_name: str
    powertools_metrics_namespace: str
    gemini_api_key: Optional[str]
    openai_api_key: Optional[str]
    ollama_host: Optional[str]
    ollama_model: Optional[str]
    local_beacons_path: Path


def get_settings() -> ClearPathSettings:
    """Compute current runtime settings dynamically from environment variables."""
    aws_region = (
        os.getenv("AWS_REGION", "").strip()
        or os.getenv("AWS_DEFAULT_REGION", "").strip()
        or "ap-south-1"
    )
    bedrock_token = os.getenv("AWS_BEARER_TOKEN_BEDROCK", "").strip() or None
    aws_iam_enabled = _detect_aws_iam_credentials()
    bedrock_enabled = bool(bedrock_token) or aws_iam_enabled

    bedrock_model_id = (
        os.getenv("BEDROCK_MODEL_ID", "").strip()
        or default_bedrock_model_for_region(aws_region)
    )

    beacons_table_name = os.getenv("BEACONS_TABLE_NAME", "").strip() or None
    snapshots_bucket_name = os.getenv("SNAPSHOTS_BUCKET_NAME", "").strip() or None

    provider_pref = os.getenv("CLEARPATH_MODEL_PROVIDER", "auto").strip().lower() or "auto"
    powertools_service = os.getenv("POWERTOOLS_SERVICE_NAME", "").strip() or "fog-copilot"
    powertools_ns = os.getenv("POWERTOOLS_METRICS_NAMESPACE", "").strip() or "ClearPath/WinterFog"

    local_beacons_override = os.getenv("CLEARPATH_BEACONS_FILE", "").strip()
    local_beacons_path = (
        Path(local_beacons_override)
        if local_beacons_override
        else BACKEND_DIR / "data" / "beacons.json"
    )

    return ClearPathSettings(
        strands_sdk_version=get_strands_sdk_version(),
        model_provider_preference=provider_pref,
        aws_region=aws_region,
        bedrock_model_id=bedrock_model_id,
        aws_bearer_token_bedrock=bedrock_token,
        bedrock_enabled=bedrock_enabled,
        aws_iam_enabled=aws_iam_enabled,
        rekognition_enabled=aws_iam_enabled,
        polly_enabled=aws_iam_enabled,
        dynamodb_enabled=bool(aws_iam_enabled and beacons_table_name),
        powertools_enabled=True,
        beacons_table_name=beacons_table_name,
        snapshots_bucket_name=snapshots_bucket_name,
        powertools_service_name=powertools_service,
        powertools_metrics_namespace=powertools_ns,
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip() or None,
        openai_api_key=os.getenv("OPENAI_API_KEY", "").strip() or None,
        ollama_host=os.getenv("OLLAMA_HOST", "").strip() or None,
        ollama_model=os.getenv("OLLAMA_MODEL", "").strip() or None,
        local_beacons_path=local_beacons_path,
    )
