"""Configuracion centralizada desde variables de entorno (.env solo servidor)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv

# Cargar .env si existe junto a backend-voice/
_ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
if _ENV_PATH.exists():
    load_dotenv(_ENV_PATH)


def _split_csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


@dataclass(frozen=True)
class Settings:
    """Parametros de seguridad, CORS, modelos de IA y limites de audio."""

    voice_api_token: str = field(
        default_factory=lambda: os.getenv("VOICE_API_TOKEN", "")
    )
    main_api_auth_url: str = field(
        default_factory=lambda: os.getenv("MAIN_API_AUTH_URL", "http://127.0.0.1:8000/auth/me")
    )
    default_ai_provider: str = field(
        default_factory=lambda: os.getenv("DEFAULT_AI_PROVIDER", "gemini").lower()
    )

    # Claves y modelos configurables (sin exponer en frontend)
    gemini_api_key: str = field(
        default_factory=lambda: os.getenv("GEMINI_API_KEY", "")
    )
    gemini_model: str = field(
        default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    )

    groq_api_key: str = field(
        default_factory=lambda: os.getenv("GROQ_API_KEY", "")
    )
    groq_whisper_model: str = field(
        default_factory=lambda: os.getenv("GROQ_WHISPER_MODEL", "whisper-large-v3-turbo")
    )
    groq_chat_model: str = field(
        default_factory=lambda: os.getenv("GROQ_CHAT_MODEL", "openai/gpt-oss-20b")
    )

    # CORS estricto para GitHub Pages y pruebas locales
    cors_origins: list[str] = field(
        default_factory=lambda: _split_csv(
            os.getenv(
                "CORS_ORIGINS",
                "https://ema1808.github.io,http://localhost:5500,http://127.0.0.1:5500,http://localhost:8080",
            )
        )
    )

    # Limites de audio y proteccion de cuota
    max_audio_bytes: int = field(
        default_factory=lambda: int(os.getenv("MAX_AUDIO_BYTES", str(2 * 1024 * 1024)))
    )
    max_audio_seconds: float = field(
        default_factory=lambda: float(os.getenv("MAX_AUDIO_SECONDS", "8.0"))
    )
    rate_limit_requests: int = field(
        default_factory=lambda: int(os.getenv("RATE_LIMIT_REQUESTS", "15"))
    )
    rate_limit_window_seconds: int = field(
        default_factory=lambda: int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60"))
    )
    provider_timeout_seconds: float = field(
        default_factory=lambda: float(os.getenv("PROVIDER_TIMEOUT_SECONDS", "20.0"))
    )

    allowed_mime_prefixes: tuple[str, ...] = (
        "audio/webm",
        "audio/ogg",
        "audio/mp4",
        "audio/mpeg",
        "audio/mp3",
        "audio/wav",
        "audio/x-wav",
        "audio/aac",
        "audio/flac",
        "audio/x-m4a",
        "audio/m4a",
    )


def get_settings() -> Settings:
    """Retorna una instancia fresca con las variables de entorno actuales."""
    return Settings()
