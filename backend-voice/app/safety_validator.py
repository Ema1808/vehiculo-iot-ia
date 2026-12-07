"""Validador determinista de seguridad y prompt maestro compartido para Gemini y Groq.

Defensa en profundidad: incluso si un modelo de IA responde valido=true, este modulo
rechaza silencio, negaciones, ordenes ambiguas, instrucciones multiples y codigos
fuera del catalogo real de Amazon RDS.
"""

from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from app.schemas import (
    MAX_SIMULATED_DURATION_MS,
    MIN_SIMULATED_DURATION_MS,
    REAL_RDS_CATALOG_BY_CODE,
    REAL_RDS_CATALOG_BY_ID,
    RawAIProposal,
)

VOICE_SYSTEM_PROMPT = """Eres un interprete estricto de comandos de voz para una Excavadora IoT (Vehiculo ID 1).
Tu UNICA tarea es escuchar/leer la orden del operador en espanol y devolver EXCLUSIVAMENTE un objeto JSON valido.
NUNCA inventes comandos, NUNCA inventes rutas, NUNCA ejecutes acciones.

CATALOGO PERMITIDO (usa EXACTAMENTE estos codigos):
- codigo 1  (AVANZAR): avanzar, adelante, mover adelante, marcha adelante, ir al frente.
- codigo 2  (RETROCEDER): retroceder, atras, reversa, marcha atras, dar marcha atras.
- codigo 3  (GIRAR_IZQUIERDA): girar a la izquierda, doblar izquierda, orugas izquierda, vuelta izquierda.
- codigo 4  (GIRAR_DERECHA): girar a la derecha, doblar derecha, orugas derecha, vuelta derecha.
- codigo 5  (SUBIR_BRAZO): subir brazo, elevar brazo, levantar brazo, subir pluma, elevar pluma.
- codigo 6  (BAJAR_BRAZO): bajar brazo, descender brazo, bajar pluma.
- codigo 7  (GIRAR_CARRO_IZQ): girar carro izquierda, girar cabina izquierda, rotar cabina a la izquierda, torreta izquierda.
- codigo 8  (GIRAR_CARRO_DER): girar carro derecha, girar cabina derecha, rotar cabina a la derecha, torreta derecha.
- codigo 9  (DETENER): detener, alto, para, parar, stop, freno, emergencia, detente.
- codigo 10 (LUCES): luces, prender luces, encender luces, apagar luces, faros, focos.
- codigo 11 (SONIDO): sonido, claxon, bocina, pito, sonar bocina, tocar claxon.

REGLAS ESTRICTAS DE RECHAZO (devuelve valido=false, codigo=null, duracion_ms=0):
1. Silencio, ruido ininteligible o transcripcion vacia.
2. Negaciones o prohibiciones ("no avances", "nunca gires", "sin mover el brazo", "no prendas las luces", "tampoco retrocedas").
3. Instrucciones multiples o secuencias ("avanza y gira", "sube el brazo y luego retrocede", "prende luces y avanza").
4. Ordenes ambiguas o incompletas ("muevete", "gira", "haz algo", "un poco", "mueve el brazo", "para alla").
5. Cualquier accion que no exista en los 11 codigos anteriores (ej. "acelera al maximo", "abre puertas", "vuela").

DURACION SIMULADA:
- Para codigo 9 (DETENER) y 10 (LUCES): duracion_ms = 0.
- Para el resto: si el operador menciona segundos (ej. "2 segundos"), conviertelo a ms acotado entre 300 y 5000.
- Si no menciona duracion, usa 1500 para avanzar/retroceder, 1000 para giros/brazo y 500 para sonido.

FORMATO JSON OBLIGATORIO (sin texto extra ni markdown):
{
  "valido": true | false,
  "transcripcion": "texto literal detectado",
  "codigo": 1..11 o null,
  "duracion_ms": 0..5000,
  "motivo": "explicacion breve"
}
"""

_NEGATION_PATTERN = re.compile(
    r"\b(no|nunca|jamas|sin|tampoco|evita|evitar|ni|dejes\s+de|no\s+te)\b",
    re.IGNORECASE,
)

_MULTI_CONNECTOR_PATTERN = re.compile(
    r"\b(y\s+luego|despues|luego|tambien|ademas|y\s+despues|mientras)\b|\bprimero\b.+\b(segundo|despues|luego)\b",
    re.IGNORECASE,
)

# Palabras clave de acciones distintas para detectar ordenes compuestas con "y" o coma
_ACTION_FAMILIES: dict[str, re.Pattern[str]] = {
    "avanzar": re.compile(r"\b(avanz\w*|adelante|frente)\b", re.IGNORECASE),
    "retroceder": re.compile(r"\b(retroced\w*|atras|reversa)\b", re.IGNORECASE),
    "izq_oruga": re.compile(r"\b(gir\w*\s+(a\s+la\s+)?izquierd\w*|dobl\w*\s+(a\s+la\s+)?izquierd\w*)\b", re.IGNORECASE),
    "der_oruga": re.compile(r"\b(gir\w*\s+(a\s+la\s+)?derech\w*|dobl\w*\s+(a\s+la\s+)?derech\w*)\b", re.IGNORECASE),
    "subir_brazo": re.compile(r"\b(sub\w*|elev\w*|levant\w*)\s+(el\s+|la\s+)?(brazo|pluma)\b", re.IGNORECASE),
    "bajar_brazo": re.compile(r"\b(baj\w*|descend\w*)\s+(el\s+|la\s+)?(brazo|pluma)\b", re.IGNORECASE),
    "cabina_izq": re.compile(r"\b(carro|cabina|torreta)\b.*\bizquierd\w*\b|\bizquierd\w*\b.*\b(carro|cabina|torreta)\b", re.IGNORECASE),
    "cabina_der": re.compile(r"\b(carro|cabina|torreta)\b.*\bderech\w*\b|\bderech\w*\b.*\b(carro|cabina|torreta)\b", re.IGNORECASE),
    "detener": re.compile(r"\b(deten\w*|alto|parar|para\b|stop|fren\w*)\b", re.IGNORECASE),
    "luces": re.compile(r"\b(luc\w*|faro\w*|foco\w*)\b", re.IGNORECASE),
    "sonido": re.compile(r"\b(sonido|claxon|bocina|pit\w*)\b", re.IGNORECASE),
}

_AMBIGUOUS_PHRASES = {
    "muevete",
    "mueve",
    "mover",
    "gira",
    "girar",
    "brazo",
    "mueve el brazo",
    "cabina",
    "gira la cabina",
    "gira el carro",
    "haz algo",
    "un poco",
    "para alla",
    "para aca",
    "hola",
    "prueba",
    "test",
    "ok",
    "si",
    "listo",
}


def _normalize_text(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    ascii_only = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    cleaned = re.sub(r"[^\w\s]", " ", ascii_only.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Extrae y parsea de forma segura un objeto JSON desde la respuesta textual del LLM."""
    if not raw_text or not raw_text.strip():
        raise ValueError("El proveedor de IA devolvio una respuesta vacia.")

    text = raw_text.strip()
    # Remover cercas markdown si el modelo las incluyera por error
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        # Intentar extraer el primer bloque JSON balanceado
        match = re.search(r"\{.*\}", text, flags=re.DOTALL)
        if not match:
            raise ValueError("Respuesta de IA no contiene un JSON valido.") from exc
        parsed = json.loads(match.group(0))

    if not isinstance(parsed, dict):
        raise ValueError("La respuesta JSON de la IA debe ser un objeto.")
    return parsed


def _reject(transcripcion: str, motivo: str) -> RawAIProposal:
    safe_trans = (transcripcion or "").strip()[:395]
    safe_motivo = " ".join((motivo or "Propuesta rechazada.").split())[:235]
    return RawAIProposal(
        valido=False,
        transcripcion=safe_trans,
        codigo=None,
        duracion_ms=0,
        motivo=safe_motivo,
    )


def enforce_safety_rules(raw_payload: dict[str, Any]) -> RawAIProposal:
    """Valida estrictamente con Pydantic y aplica barreras deterministas de seguridad."""
    # 1. Validacion estructural estricta Pydantic
    try:
        proposal = RawAIProposal.model_validate(raw_payload)
    except Exception as exc:
        trans = str(raw_payload.get("transcripcion", "")).strip() if isinstance(raw_payload, dict) else ""
        return _reject(trans, f"Propuesta rechazada por contrato estricto: {exc}")

    # 2. Silencio o transcripcion vacia
    norm = _normalize_text(proposal.transcripcion)
    if not norm or len(norm) < 2:
        return _reject(proposal.transcripcion, "Silencio o audio sin voz inteligible.")

    # Si el propio modelo ya la marco como invalida, respetar el rechazo
    if not proposal.valido:
        return _reject(
            proposal.transcripcion,
            proposal.motivo or "Instruccion rechazada por no corresponder a una orden valida.",
        )

    # 3. Rechazar negaciones (ej. "no avances", "nunca gires", "sin subir brazo")
    if _NEGATION_PATTERN.search(norm):
        return _reject(
            proposal.transcripcion,
            "Orden rechazada por contener una negacion o prohibicion.",
        )

    # 4. Rechazar conectores secuenciales / multiples instrucciones
    if _MULTI_CONNECTOR_PATTERN.search(norm):
        return _reject(
            proposal.transcripcion,
            "Orden rechazada por contener multiples instrucciones encadenadas.",
        )

    # Detectar dos o mas familias de acciones distintas (ej. "avanza y prende luces")
    matched_families = [
        name for name, pattern in _ACTION_FAMILIES.items() if pattern.search(norm)
    ]
    # Nota: "girar carro izquierda" coincide con izq_oruga y cabina_izq; filtrar solapamiento esperado
    if "cabina_izq" in matched_families and "izq_oruga" in matched_families:
        matched_families.remove("izq_oruga")
    if "cabina_der" in matched_families and "der_oruga" in matched_families:
        matched_families.remove("der_oruga")

    if len(matched_families) > 1:
        return _reject(
            proposal.transcripcion,
            f"Orden rechazada por incluir multiples acciones ({', '.join(matched_families)}).",
        )

    # 5. Rechazar frases genericas / ambiguas
    if norm in _AMBIGUOUS_PHRASES:
        return _reject(
            proposal.transcripcion,
            "Orden ambigua: especifica una sola accion concreta del catalogo.",
        )

    # 6. Verificar codigo contra catalogo real de Amazon RDS
    entry = REAL_RDS_CATALOG_BY_CODE.get(proposal.codigo or -1) or REAL_RDS_CATALOG_BY_ID.get(proposal.codigo or -1)
    if not entry:
        return _reject(
            proposal.transcripcion,
            f"Codigo desconocido ({proposal.codigo}): fuera del catalogo real de RDS.",
        )

    # 7. Garantizar duracion acotada
    duracion = proposal.duracion_ms
    if int(entry["codigo"]) in (9, 10):
        duracion = 0
    else:
        duracion = max(MIN_SIMULATED_DURATION_MS, min(MAX_SIMULATED_DURATION_MS, duracion))

    return RawAIProposal(
        valido=True,
        transcripcion=proposal.transcripcion,
        codigo=int(entry["codigo"]),
        duracion_ms=duracion,
        motivo=proposal.motivo or f"Propuesta valida para {entry['nombre']}.",
    )
