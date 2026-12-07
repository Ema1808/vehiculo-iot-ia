"""Adaptador de Google Gemini usando el SDK oficial google-genai (plan gratuito AI Studio)."""

from __future__ import annotations

from app.providers.base import (
    AIProviderConfigError,
    AIProviderError,
    AIProviderQuotaError,
    AIProviderTimeoutError,
    ProviderResult,
    VoiceAIProvider,
)
from app.safety_validator import VOICE_SYSTEM_PROMPT, extract_json_object


def _is_quota_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code == 429:
        return True
    msg = str(exc).lower()
    return "429" in msg or "resource_exhausted" in msg or "quota" in msg or "rate limit" in msg


class GeminiVoiceProvider(VoiceAIProvider):
    """Implementa interpretacion multimodal directa de audio con google-genai."""

    name = "gemini"

    def __init__(self, api_key: str, model_name: str = "gemini-2.5-flash", timeout_sec: float = 20.0) -> None:
        self._api_key = (api_key or "").strip()
        self.model_name = model_name
        self._timeout_sec = timeout_sec

    def is_configured(self) -> bool:
        return bool(self._api_key)

    def interpret_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        filename: str = "grabacion.webm",
    ) -> ProviderResult:
        if not self._api_key:
            raise AIProviderConfigError(
                "GEMINI_API_KEY no esta configurada en el archivo .env del servidor."
            )

        try:
            from google import genai
            from google.genai import types
        except ImportError as exc:
            raise AIProviderConfigError(
                "SDK google-genai no instalado. Ejecuta: pip install google-genai"
            ) from exc

        try:
            client = genai.Client(api_key=self._api_key)
            audio_part = types.Part.from_bytes(
                data=audio_bytes,
                mime_type=mime_type,
            )
            response = client.models.generate_content(
                model=self.model_name,
                contents=[
                    VOICE_SYSTEM_PROMPT,
                    audio_part,
                    "Transcribe literalmente el audio y devuelve el JSON estricto con la propuesta.",
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0.0,
                ),
            )
            raw_text = getattr(response, "text", None) or ""
            payload = extract_json_object(raw_text)
            return ProviderResult(
                raw_payload=payload,
                provider=self.name,
                model=self.model_name,
            )
        except TimeoutError as exc:
            raise AIProviderTimeoutError("Tiempo de espera agotado al consultar Gemini.") from exc
        except Exception as exc:
            if _is_quota_error(exc):
                raise AIProviderQuotaError(
                    "Cuota gratuita de Gemini alcanzada temporalmente (HTTP 429). "
                    "Espera unos segundos o cambia al proveedor Groq; no se requiere plan de pago."
                ) from exc
            if isinstance(exc, (AIProviderError, ValueError)):
                raise AIProviderError(str(exc)) from exc
            raise AIProviderError(f"Error al interpretar audio con Gemini: {exc}") from exc
