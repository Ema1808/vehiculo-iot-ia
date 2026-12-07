"""Esquemas Pydantic estrictos y catalogo real de comandos de Amazon RDS (vehiculo 1)."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

# Catalogo real verificado contra GET /vehiculos/1/comandos en AWS EC2 / Amazon RDS.
# La IA propone un codigo (1..11) y el validador lo resuelve a su id_comando real.
REAL_RDS_CATALOG_BY_CODE: dict[int, dict[str, object]] = {
    1: {"id_comando": 1, "codigo": 1, "nombre": "AVANZAR", "categoria": "ORUGAS", "default_ms": 1500},
    2: {"id_comando": 2, "codigo": 2, "nombre": "RETROCEDER", "categoria": "ORUGAS", "default_ms": 1500},
    3: {"id_comando": 3, "codigo": 3, "nombre": "GIRAR_IZQUIERDA", "categoria": "ORUGAS", "default_ms": 1000},
    4: {"id_comando": 4, "codigo": 4, "nombre": "GIRAR_DERECHA", "categoria": "ORUGAS", "default_ms": 1000},
    5: {"id_comando": 5, "codigo": 5, "nombre": "SUBIR_BRAZO", "categoria": "BRAZO", "default_ms": 1000},
    6: {"id_comando": 6, "codigo": 6, "nombre": "BAJAR_BRAZO", "categoria": "BRAZO", "default_ms": 1000},
    7: {"id_comando": 7, "codigo": 7, "nombre": "GIRAR_CARRO_IZQ", "categoria": "CABINA", "default_ms": 1000},
    8: {"id_comando": 8, "codigo": 8, "nombre": "GIRAR_CARRO_DER", "categoria": "CABINA", "default_ms": 1000},
    9: {"id_comando": 9, "codigo": 9, "nombre": "DETENER", "categoria": "SEGURIDAD", "default_ms": 0},
    10: {"id_comando": 25, "codigo": 10, "nombre": "LUCES", "categoria": "AUXILIAR", "default_ms": 0},
    11: {"id_comando": 26, "codigo": 11, "nombre": "SONIDO", "categoria": "AUXILIAR", "default_ms": 500},
}

# Mapa complementario por id_comando real de RDS (1..9, 25, 26)
REAL_RDS_CATALOG_BY_ID: dict[int, dict[str, object]] = {
    int(entry["id_comando"]): entry for entry in REAL_RDS_CATALOG_BY_CODE.values()
}

MIN_SIMULATED_DURATION_MS = 300
MAX_SIMULATED_DURATION_MS = 5000


class RawAIProposal(BaseModel):
    """Contrato estricto que deben devolver los modelos Gemini o Groq en JSON."""

    model_config = ConfigDict(extra="forbid")

    valido: bool = Field(
        description="True solo si hay una unica orden clara, sin negacion ni ambiguedad, del catalogo."
    )
    transcripcion: str = Field(
        default="",
        max_length=400,
        description="Texto transcrito literal de la voz del usuario.",
    )
    codigo: int | None = Field(
        default=None,
        description="Codigo del catalogo permitido (1..11) o null si valido=false.",
    )
    duracion_ms: int = Field(
        default=0,
        ge=0,
        le=MAX_SIMULATED_DURATION_MS,
        description="Duracion simulada acotada en milisegundos (0 para STOP/LUCES o 300..5000).",
    )
    motivo: str = Field(
        default="",
        max_length=240,
        description="Motivo breve de aceptacion o rechazo.",
    )

    @model_validator(mode="after")
    def validate_contract_coherence(self) -> "RawAIProposal":
        self.transcripcion = self.transcripcion.strip()
        self.motivo = self.motivo.strip()

        if not self.valido:
            self.codigo = None
            self.duracion_ms = 0
            return self

        # Si valido=True, el codigo debe existir en el catalogo real (por codigo 1..11 o id_comando 25/26)
        if self.codigo is None:
            raise ValueError("Propuesta marcada como valida pero sin codigo.")

        entry = REAL_RDS_CATALOG_BY_CODE.get(self.codigo) or REAL_RDS_CATALOG_BY_ID.get(self.codigo)
        if entry is None:
            raise ValueError(f"Codigo fuera del catalogo permitido: {self.codigo}")

        # Normalizar siempre al codigo canonico (1..11)
        self.codigo = int(entry["codigo"])

        # Acotar duracion simulada segun categoria
        if self.codigo in (9, 10):
            self.duracion_ms = 0
        else:
            if self.duracion_ms == 0:
                self.duracion_ms = int(entry["default_ms"])
            else:
                self.duracion_ms = max(
                    MIN_SIMULATED_DURATION_MS,
                    min(MAX_SIMULATED_DURATION_MS, int(self.duracion_ms)),
                )

        return self


class VoiceInterpretResponse(BaseModel):
    """Respuesta publica del endpoint auxiliar POST /voice/interpret (solo propone, nunca ejecuta)."""

    model_config = ConfigDict(extra="forbid")

    valido: bool
    transcripcion: str
    codigo: int | None = None
    id_comando: int | None = None
    nombre_comando: str | None = None
    duracion_ms: int = Field(default=0, ge=0, le=MAX_SIMULATED_DURATION_MS)
    motivo: str = ""
    proveedor: Literal["gemini", "groq"]
    modelo: str
    latencia_ms: int = Field(ge=0)
    propuesta_id: str
    ejecutado: Literal[False] = False
