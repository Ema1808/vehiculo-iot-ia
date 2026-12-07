"""Adaptador de Groq usando el SDK oficial groq (Whisper + Chat Completions JSON)."""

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

_MIME_TO_EXT = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/flac": "flac",
    "audio/aac": "aac",
}


def _is_quota_error(exc: Exception) -> bool:
    code = getattr(exc, "status_code", None)
    if code == 429:
        return True
    msg = str(exc).lower()
    return "429" in msg or "rate_limit" in msg or "rate limit" in msg or "quota" in msg


class GroqVoiceProvider(VoiceAIProvider):
    """Transcribe con Whisper (Groq) y clasifica en JSON estricto con LLM compatible."""

    name = "groq"

    def __init__(
        self,
        api_key: str,
        whisper_model: str = "whisper-large-v3-turbo",
        chat_model: str = "openai/gpt-oss-20b",
        timeout_sec: float = 20.0,
    ) -> None:
        self._api_key = (api_key or "").strip()
        self._whisper_model = whisper_model
        self._chat_model = chat_model
        self.model_name = f"{whisper_model} + {chat_model}"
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
                "GROQ_API_KEY no esta configurada en el archivo .env del servidor."
            )

        try:
            from groq import Groq
        except ImportError as exc:
            raise AIProviderConfigError(
                "SDK groq no instalado. Ejecuta: pip install groq"
            ) from exc

        ext = _MIME_TO_EXT.get(mime_type, "webm")
        safe_filename = filename if "." in filename else f"audio.{ext}"

        try:
            client = Groq(api_key=self._api_key, timeout=self._timeout_sec)

            # Paso 1: Transcripcion con Whisper en Groq (en memoria, sin guardar archivo)
            # Vocabulario del dominio IoT para evitar alucinaciones en comandos cortos
            transcription_resp = client.audio.transcriptions.create(
                model=self._whisper_model,
                file=(safe_filename, audio_bytes, mime_type),
                language="es",
                prompt=(
                    "Comandos de voz en español para excavadora IoT: "
                    "avanzar, avanza, adelante, retroceder, retrocede, atrás, reversa, "
                    "girar izquierda, girar derecha, subir brazo, bajar brazo, "
                    "girar carro izquierda, girar carro derecha, cabina izquierda, cabina derecha, "
                    "detener, alto, para, stop, prender luces, apagar luces, faros, "
                    "sonido, claxon, bocina, un segundo, dos segundos, tres segundos."
                ),
                temperature=0.0,
            )
            transcript_text = (getattr(transcription_resp, "text", None) or "").strip()

            if not transcript_text:
                return ProviderResult(
                    raw_payload={
                        "valido": False,
                        "transcripcion": "",
                        "codigo": None,
                        "duracion_ms": 0,
                        "motivo": "Silencio detectado: Whisper no identifico palabras.",
                    },
                    provider=self.name,
                    model=self.model_name,
                )

            # Paso 2: Interpretacion estricta en JSON con modelo compatible en Groq
            completion = client.chat.completions.create(
                model=self._chat_model,
                messages=[
                    {"role": "system", "content": VOICE_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": (
                            f'Transcripcion literal del operador: "{transcript_text}"\n'
                            "Responde unicamente con el objeto JSON especificado."
                        ),
                    },
                ],
                response_format={"type": "json_object"},
                temperature=0.0,
            )
            raw_content = completion.choices[0].message.content or ""
            payload = extract_json_object(raw_content)
            # Preservar transcripcion literal obtenida por Whisper
            payload["transcripcion"] = transcript_text

            return ProviderResult(
                raw_payload=payload,
                provider=self.name,
                model=self.model_name,
            )
        except TimeoutError as exc:
            raise AIProviderTimeoutError("Tiempo de espera agotado al consultar Groq.") from exc
        except Exception as exc:
            if _is_quota_error(exc):
                raise AIProviderQuotaError(
                    "Cuota gratuita de Groq alcanzada temporalmente (HTTP 429). "
                    "Espera unos segundos o cambia al proveedor Gemini; no se requiere plan de pago."
                ) from exc
            if isinstance(exc, (AIProviderError, ValueError)):
                raise AIProviderError(str(exc)) from exc
            raise AIProviderError(f"Error al interpretar audio con Groq: {exc}") from exc
