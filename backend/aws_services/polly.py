"""Amazon Polly Kajal Neural (en-IN / hi-IN) voice alert synthesizer with clean fallback."""

from __future__ import annotations

import base64
import contextlib
from typing import Any

SUPPORTED_LANGUAGES = {"en-IN", "hi-IN"}


def synthesize_voice_alert(
    text: str,
    language: str = "en-IN",
    region_name: str = "ap-south-1",
    polly_enabled: bool = False,
) -> tuple[str | None, dict[str, Any]]:
    """Synthesize spoken MP3 via Amazon Polly Kajal Neural when IAM is enabled.

    Returns:
        (audio_base64_or_none, metadata_dict)
    """
    lang = language if language in SUPPORTED_LANGUAGES else "en-IN"
    clean_text = (text or "Dense fog ahead. Reduce speed and switch on low beams.").strip()[:500]

    if not polly_enabled:
        return None, {
            "tts_engine": "web-speech-fallback",
            "voice_id": "browser-en-IN" if lang == "en-IN" else "browser-hi-IN",
            "language": lang,
            "spoken_text": clean_text,
            "audio_ready": False,
        }

    try:
        import boto3

        client = boto3.client("polly", region_name=region_name)
        resp = client.synthesize_speech(
            Engine="neural",
            VoiceId="Kajal",
            LanguageCode=lang,
            Text=clean_text,
            OutputFormat="mp3",
        )
        with contextlib.closing(resp["AudioStream"]) as stream:
            audio_bytes = stream.read()

        audio_b64 = base64.b64encode(audio_bytes).decode("ascii")
        return audio_b64, {
            "tts_engine": "amazon-polly-kajal",
            "voice_id": "Kajal",
            "engine": "neural",
            "language": lang,
            "region": region_name,
            "spoken_text": clean_text,
            "audio_bytes": len(audio_bytes),
            "audio_ready": True,
        }
    except Exception as exc:
        return None, {
            "tts_engine": "web-speech-fallback",
            "voice_id": "browser-en-IN" if lang == "en-IN" else "browser-hi-IN",
            "language": lang,
            "spoken_text": clean_text,
            "audio_ready": False,
            "polly_fallback_reason": type(exc).__name__,
        }
