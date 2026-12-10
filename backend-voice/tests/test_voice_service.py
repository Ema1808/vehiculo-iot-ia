"""Bateria de pruebas unitarias para el servicio auxiliar FastAPI (Practica 5.3).

Valida:
- Contratos Pydantic estrictos y catalogo real de 11 comandos en Amazon RDS.
- Barreras deterministas contra negaciones, ambiguedad, instrucciones multiples,
  silencio y codigos desconocidos.
- Seguridad HTTP: autenticacion (401), tamano > 2 MB (413), MIME invalido (415),
  cuota gratuita agotada (429) en proveedores Gemini/Groq y garantia ejecutado=False.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

# Asegurar importacion de backend-voice/app
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

os.environ["VOICE_API_TOKEN"] = "test-secret-token-53"
os.environ["GEMINI_API_KEY"] = "fake-gemini-key"
os.environ["GROQ_API_KEY"] = "fake-groq-key"

from app.providers.base import AIProviderQuotaError, ProviderResult
from app.safety_validator import enforce_safety_rules, extract_json_object
from app.schemas import REAL_RDS_CATALOG_BY_CODE


class TestSafetyValidatorAndSchemas(unittest.TestCase):
    def test_01_valid_forward_command_and_duration_clamping(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "avanza dos segundos",
            "codigo": 1,
            "duracion_ms": 2000,
            "motivo": "Marcha adelante",
        })
        self.assertTrue(res.valido)
        self.assertEqual(res.codigo, 1)
        self.assertEqual(res.duracion_ms, 2000)

    def test_02_valid_lights_maps_to_rds_id_25_and_zero_duration(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "prende las luces",
            "codigo": 10,
            "duracion_ms": 1500,
            "motivo": "Encender faros",
        })
        self.assertTrue(res.valido)
        self.assertEqual(res.codigo, 10)
        self.assertEqual(REAL_RDS_CATALOG_BY_CODE[res.codigo]["id_comando"], 25)
        self.assertEqual(res.duracion_ms, 0)

    def test_03_valid_horn_maps_to_rds_id_26_even_if_model_returns_id(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "toca el claxon",
            "codigo": 26,
            "duracion_ms": 500,
            "motivo": "Claxon",
        })
        self.assertTrue(res.valido)
        self.assertEqual(res.codigo, 11)
        self.assertEqual(REAL_RDS_CATALOG_BY_CODE[res.codigo]["id_comando"], 26)

    def test_04_rejects_negation_even_if_llm_says_valid(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "no avances todavia",
            "codigo": 1,
            "duracion_ms": 1500,
            "motivo": "LLM equivocado",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)
        self.assertIn("negacion", res.motivo.lower())

    def test_05_rejects_multiple_instructions_compound(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "avanza y luego gira a la derecha",
            "codigo": 1,
            "duracion_ms": 1500,
            "motivo": "LLM equivocado",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_06_rejects_two_actions_without_luego(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "sube el brazo y prende las luces",
            "codigo": 5,
            "duracion_ms": 1000,
            "motivo": "Dos acciones",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_07_allows_single_cabin_rotation_command(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "gira el carro a la izquierda",
            "codigo": 7,
            "duracion_ms": 1000,
            "motivo": "Cabina izquierda",
        })
        self.assertTrue(res.valido)
        self.assertEqual(res.codigo, 7)

    def test_08_rejects_ambiguous_phrase(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "muevete",
            "codigo": 1,
            "duracion_ms": 1000,
            "motivo": "Ambiguo",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_09_rejects_silence_or_empty_transcription(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "   ",
            "codigo": 9,
            "duracion_ms": 0,
            "motivo": "Silencio",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_10_rejects_unknown_catalog_code(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "abre las puertas",
            "codigo": 99,
            "duracion_ms": 1000,
            "motivo": "Desconocido",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_11_rejects_extra_fields_and_excessive_duration(self) -> None:
        res = enforce_safety_rules({
            "valido": True,
            "transcripcion": "avanza",
            "codigo": 1,
            "duracion_ms": 99999,
            "ruta_inventada": "/hack",
        })
        self.assertFalse(res.valido)
        self.assertIsNone(res.codigo)

    def test_12_extracts_json_from_markdown_fence(self) -> None:
        parsed = extract_json_object('```json\n{"valido": true, "transcripcion": "alto", "codigo": 9, "duracion_ms": 0}\n```')
        self.assertEqual(parsed["codigo"], 9)


class TestFastAPIEndpointSecurity(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        try:
            from fastapi.testclient import TestClient
            from app.main import app
            from app.security import rate_limiter

            cls.rate_limiter = rate_limiter
            cls.client = TestClient(app)
            cls.available = True
        except Exception as exc:
            cls.available = False
            cls.skip_reason = f"Dependencias HTTP de test no disponibles: {exc}"

    def setUp(self) -> None:
        if not self.available:
            self.skipTest(self.skip_reason)
        self.rate_limiter.reset()

    def test_13_health_endpoint_reports_non_executing_service(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["servicio"], "voice-ai-interpreter")
        self.assertTrue(body["solo_propuesta"])
        self.assertFalse(body["almacena_audio"])

    def test_14_interpret_rejects_missing_auth_401(self) -> None:
        res = self.client.post(
            "/voice/interpret",
            files={"audio": ("voz.webm", b"0" * 256, "audio/webm")},
            data={"provider": "gemini"},
        )
        self.assertEqual(res.status_code, 401)

    def test_15_interpret_rejects_oversized_audio_413(self) -> None:
        oversized = b"A" * (2 * 1024 * 1024 + 10)
        res = self.client.post(
            "/voice/interpret",
            headers={"Authorization": "Bearer test-secret-token-53"},
            files={"audio": ("grande.webm", oversized, "audio/webm")},
            data={"provider": "gemini"},
        )
        self.assertEqual(res.status_code, 413)

    def test_16_interpret_rejects_invalid_mime_415(self) -> None:
        res = self.client.post(
            "/voice/interpret",
            headers={"Authorization": "Bearer test-secret-token-53"},
            files={"audio": ("malicioso.exe", b"MZ" * 128, "application/octet-stream")},
            data={"provider": "gemini"},
        )
        self.assertEqual(res.status_code, 415)

    def test_17_interpret_returns_validated_proposal_without_executing(self) -> None:
        class FakeProvider:
            def interpret_audio(self, audio_bytes, mime_type, filename="voz.webm"):
                return ProviderResult(
                    raw_payload={
                        "valido": True,
                        "transcripcion": "retrocede un segundo",
                        "codigo": 2,
                        "duracion_ms": 1000,
                        "motivo": "Marcha atras",
                    },
                    provider="gemini",
                    model="gemini-2.5-flash",
                )

        with patch("app.main.build_provider", return_value=FakeProvider()):
            res = self.client.post(
                "/voice/interpret",
                headers={"Authorization": "Bearer test-secret-token-53"},
                files={"audio": ("voz.webm", b"O" * 512, "audio/webm")},
                data={"provider": "gemini", "duration_sec": "1.5"},
            )

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["valido"])
        self.assertEqual(body["codigo"], 2)
        self.assertEqual(body["id_comando"], 2)
        self.assertEqual(body["nombre_comando"], "RETROCEDER")
        self.assertFalse(body["ejecutado"])

    def test_18_interpret_propagates_free_tier_429_cleanly(self) -> None:
        class QuotaProvider:
            def interpret_audio(self, audio_bytes, mime_type, filename="voz.webm"):
                raise AIProviderQuotaError("Cuota gratuita alcanzada (429).")

        with patch("app.main.build_provider", return_value=QuotaProvider()):
            res = self.client.post(
                "/voice/interpret",
                headers={"Authorization": "Bearer test-secret-token-53"},
                files={"audio": ("voz.webm", b"O" * 512, "audio/webm")},
                data={"provider": "groq", "duration_sec": "2.0"},
            )

        self.assertEqual(res.status_code, 429)

    def test_19_accepts_valid_session_jwt_from_control(self) -> None:
        class FakeProvider:
            def interpret_audio(self, audio_bytes, mime_type, filename="voz.webm"):
                return ProviderResult(
                    raw_payload={
                        "valido": True,
                        "transcripcion": "avanza",
                        "codigo": 1,
                        "duracion_ms": 1500,
                        "motivo": "Marcha adelante",
                    },
                    provider="groq",
                    model="openai/gpt-oss-20b",
                )

        with patch("app.security.verify_main_api_jwt", return_value=True), \
             patch("app.main.build_provider", return_value=FakeProvider()):
            res = self.client.post(
                "/voice/interpret",
                headers={"Authorization": "Bearer header.payload.signature"},
                files={"audio": ("voz.webm", b"O" * 512, "audio/webm")},
                data={"provider": "groq", "duration_sec": "1.2"},
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["nombre_comando"], "AVANZAR")


if __name__ == "__main__":
    unittest.main(verbosity=2)
