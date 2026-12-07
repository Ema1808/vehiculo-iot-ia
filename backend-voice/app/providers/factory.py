"""Fabrica de adaptadores de IA (OCP/DIP) seleccionables por solicitud o .env."""

from __future__ import annotations

from app.config import Settings
from app.providers.base import AIProviderConfigError, VoiceAIProvider
from app.providers.gemini_provider import GeminiVoiceProvider
from app.providers.groq_provider import GroqVoiceProvider


def build_provider(provider_name: str, settings: Settings) -> VoiceAIProvider:
    normalized = (provider_name or settings.default_ai_provider or "gemini").strip().lower()

    if normalized == "gemini":
        return GeminiVoiceProvider(
            api_key=settings.gemini_api_key,
            model_name=settings.gemini_model,
            timeout_sec=settings.provider_timeout_seconds,
        )

    if normalized == "groq":
        return GroqVoiceProvider(
            api_key=settings.groq_api_key,
            whisper_model=settings.groq_whisper_model,
            chat_model=settings.groq_chat_model,
            timeout_sec=settings.provider_timeout_seconds,
        )

    raise AIProviderConfigError(
        f"Proveedor de IA no soportado: '{normalized}'. Usa 'gemini' o 'groq'."
    )
