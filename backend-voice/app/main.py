"""Servicio auxiliar FastAPI para interpretacion de voz con IA (Practica 5.3).

Reglas de arquitectura:
- Expone UNICAMENTE el endpoint auxiliar POST /voice/interpret (y GET /health para diagnostico).
- Solo devuelve propuestas validadas (ejecutado=False): NUNCA ejecuta movimientos ni accede a MySQL/RDS.
- No almacena audio en disco: procesa los bytes en memoria y los descarta al responder.
- No modifica las 21 APIs existentes en AWS EC2.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.providers.base import (
    AIProviderConfigError,
    AIProviderError,
    AIProviderQuotaError,
    AIProviderTimeoutError,
)
from app.providers.factory import build_provider
from app.safety_validator import enforce_safety_rules
from app.schemas import REAL_RDS_CATALOG_BY_CODE, VoiceInterpretResponse
from app.security import require_voice_auth, validate_audio_upload


def create_app() -> FastAPI:
    settings = get_settings()

    application = FastAPI(
        title="Servicio Auxiliar IA por Voz — Excavadora IoT (Practica 5.3)",
        version="1.0.0",
        description=(
            "Endpoint auxiliar POST /voice/interpret con adaptadores Gemini y Groq. "
            "Devuelve unicamente propuestas JSON validadas contra el catalogo real de RDS; "
            "nunca ejecuta movimientos ni modifica las 21 APIs existentes."
        ),
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "X-Voice-Token", "Content-Type", "Accept"],
    )

    @application.get("/health", tags=["Diagnostico"])
    def health_check() -> dict[str, object]:
        current = get_settings()
        return {
            "servicio": "voice-ai-interpreter",
            "estado": "En linea",
            "solo_propuesta": True,
            "almacena_audio": False,
            "default_provider": current.default_ai_provider,
            "providers": {
                "gemini": {
                    "configured": bool(current.gemini_api_key),
                    "model": current.gemini_model,
                },
                "groq": {
                    "configured": bool(current.groq_api_key),
                    "whisper_model": current.groq_whisper_model,
                    "chat_model": current.groq_chat_model,
                },
            },
            "limits": {
                "max_audio_bytes": current.max_audio_bytes,
                "max_audio_seconds": current.max_audio_seconds,
            },
        }

    @application.post(
        "/voice/interpret",
        response_model=VoiceInterpretResponse,
        tags=["IA por Voz"],
        summary="Interpreta audio en memoria y devuelve propuesta JSON validada (no ejecuta)",
    )
    async def interpret_voice(
        audio: UploadFile = File(..., description="Audio grabado (WebM/OGG/MP4/WAV, max 2 MB, max 8 s)"),
        provider: str = Form(default="gemini", description="Proveedor IA seleccionable: gemini | groq"),
        duration_sec: float | None = Form(default=None, description="Duracion reportada de la grabacion en segundos"),
        _client_ip: str = Depends(require_voice_auth),
    ) -> VoiceInterpretResponse:
        started = time.perf_counter()
        current_settings = get_settings()

        # Leer en memoria (con lectura acotada para evitar abuso de RAM)
        audio_bytes = await audio.read(current_settings.max_audio_bytes + 1)
        await audio.close()

        mime_type = validate_audio_upload(
            audio_bytes=audio_bytes,
            content_type=audio.content_type,
            duration_sec=duration_sec,
            settings=current_settings,
        )

        try:
            ai_provider = build_provider(provider, current_settings)
            result = await asyncio.wait_for(
                asyncio.to_thread(
                    ai_provider.interpret_audio,
                    audio_bytes,
                    mime_type,
                    audio.filename or "grabacion.webm",
                ),
                timeout=current_settings.provider_timeout_seconds + 2.0,
            )
        except AIProviderConfigError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except AIProviderQuotaError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except (AIProviderTimeoutError, asyncio.TimeoutError) as exc:
            raise HTTPException(
                status_code=504,
                detail="Tiempo de espera agotado al esperar respuesta del proveedor de IA.",
            ) from exc
        except AIProviderError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        # Defensa en profundidad: validacion Pydantic + reglas deterministas
        validated = enforce_safety_rules(result.raw_payload)
        entry = REAL_RDS_CATALOG_BY_CODE.get(validated.codigo or -1) if validated.valido else None
        latency_ms = max(1, int((time.perf_counter() - started) * 1000))

        return VoiceInterpretResponse(
            valido=validated.valido,
            transcripcion=validated.transcripcion,
            codigo=validated.codigo if entry else None,
            id_comando=int(entry["id_comando"]) if entry else None,
            nombre_comando=str(entry["nombre"]) if entry else None,
            duracion_ms=validated.duracion_ms if entry else 0,
            motivo=validated.motivo,
            proveedor="gemini" if result.provider == "gemini" else "groq",
            modelo=result.model,
            latencia_ms=latency_ms,
            propuesta_id=f"prop-{uuid.uuid4().hex[:10]}",
            ejecutado=False,
        )

    return application


app = create_app()
