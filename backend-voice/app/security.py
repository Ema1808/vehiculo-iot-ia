"""Controles de seguridad del servicio auxiliar: autenticacion, rate limit y validacion de audio."""

from __future__ import annotations

import secrets
import time
from collections import defaultdict, deque
from fastapi import Header, HTTPException, Request

from app.config import Settings, get_settings


class SlidingWindowRateLimiter:
    """Rate limiter en memoria por IP para proteger cuotas gratuitas de IA."""

    def __init__(self, max_requests: int = 15, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, client_key: str) -> None:
        now = time.monotonic()
        bucket = self._hits[client_key]
        cutoff = now - self.window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            raise HTTPException(
                status_code=429,
                detail="Limite de solicitudes alcanzado. Espera unos segundos antes de volver a grabar.",
            )
        bucket.append(now)

    def reset(self) -> None:
        self._hits.clear()


rate_limiter = SlidingWindowRateLimiter()


def require_voice_auth(
    request: Request,
    authorization: str | None = Header(default=None),
    x_voice_token: str | None = Header(default=None),
) -> str:
    """Exige token de autenticacion valido para POST /voice/interpret."""
    settings = get_settings()
    expected = settings.voice_api_token

    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Servicio auxiliar sin VOICE_API_TOKEN configurado en el servidor.",
        )

    provided = x_voice_token
    if not provided and authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()

    if not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail="Token de autenticacion invalido o ausente para el servicio de voz.",
        )

    # Aplicar rate limit por IP (soportando proxy inverso Nginx)
    forwarded_for = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    client_ip = forwarded_for or (request.client.host if request.client else "unknown")
    rate_limiter.max_requests = settings.rate_limit_requests
    rate_limiter.window_seconds = settings.rate_limit_window_seconds
    rate_limiter.check(client_ip)
    return client_ip


def validate_audio_upload(
    audio_bytes: bytes,
    content_type: str | None,
    duration_sec: float | None,
    settings: Settings,
) -> str:
    """Valida tamano maximo (2 MB), duracion maxima (8 s) y MIME de audio compatible."""
    if not audio_bytes or len(audio_bytes) < 64:
        raise HTTPException(
            status_code=400,
            detail="Archivo de audio vacio o demasiado corto.",
        )

    if len(audio_bytes) > settings.max_audio_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"El audio excede el limite maximo permitido ({settings.max_audio_bytes // (1024 * 1024)} MB).",
        )

    if duration_sec is not None and duration_sec > settings.max_audio_seconds + 0.5:
        raise HTTPException(
            status_code=413,
            detail=f"La grabacion excede la duracion maxima de {settings.max_audio_seconds:.0f} segundos.",
        )

    raw_mime = (content_type or "").split(";")[0].strip().lower()
    if not raw_mime or not any(raw_mime.startswith(prefix) for prefix in settings.allowed_mime_prefixes):
        raise HTTPException(
            status_code=415,
            detail=f"Formato de audio no permitido ({raw_mime or 'desconocido'}). Usa WebM, OGG, MP4/M4A o WAV.",
        )

    return raw_mime
