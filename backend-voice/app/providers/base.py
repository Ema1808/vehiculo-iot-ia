"""Interfaz base abstracta y excepciones tipadas para proveedores de IA de voz."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


class AIProviderError(RuntimeError):
    """Error generico de comunicacion o formato con el proveedor de IA."""


class AIProviderConfigError(AIProviderError):
    """Falta API key o configuracion del proveedor seleccionado."""


class AIProviderQuotaError(AIProviderError):
    """Error HTTP 429: cuota gratuita agotada temporalmente (sin pasar a facturacion)."""


class AIProviderTimeoutError(AIProviderError):
    """Tiempo de espera excedido al consultar el proveedor de IA."""


@dataclass(frozen=True)
class ProviderResult:
    """Resultado crudo devuelto por un proveedor antes del validador determinista."""

    raw_payload: dict
    provider: str
    model: str


class VoiceAIProvider(ABC):
    """Contrato abstracto para cualquier proveedor de interpretacion de voz."""

    name: str
    model_name: str

    @abstractmethod
    def interpret_audio(
        self,
        audio_bytes: bytes,
        mime_type: str,
        filename: str = "grabacion.webm",
    ) -> ProviderResult:
        """Procesa bytes de audio en memoria (sin almacenar en disco) y devuelve JSON crudo."""

    def is_configured(self) -> bool:
        return True
