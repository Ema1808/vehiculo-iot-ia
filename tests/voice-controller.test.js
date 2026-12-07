/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: tests/voice-controller.test.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Pruebas unitarias deterministas del frontend ES6+:
 *              validacion de contrato JSON, catalogo real RDS, confirmacion
 *              explicita, expiracion, STOP directo sin IA, desarme por fallo
 *              y no reenvio tras reconexion WSS.
 * ============================================================================
 */

import { VoiceCommandController } from "../assets/js/command-controller.js";
import { WakeWordManager } from "../assets/js/wake-word-manager.js";
import { CONFIG } from "../assets/js/config.js";

export async function runVoiceControllerTests() {
  const results = [];

  function assert(name, condition, details = "") {
    results.push({
      name,
      passed: Boolean(condition),
      details: details || (condition ? "OK" : "Fallo de asercion")
    });
  }

  // 1. Validacion de propuesta valida de catalogo real (LUCES -> codigo 10, ID RDS 25)
  {
    const res = VoiceCommandController.validateProposalContract({
      valido: true,
      transcripcion: "prende las luces",
      codigo: 10,
      duracion_ms: 1000
    });
    assert(
      "1. Propuesta LUCES (cod 10) resuelve al ID real de RDS 25 con duracion 0 ms",
      res.valido === true && res.id_comando === 25 && res.duracion_ms === 0,
      `id=${res.id_comando}, dur=${res.duracion_ms}`
    );
  }

  // 2. Rechazo de codigo desconocido fuera del catalogo real
  {
    const res = VoiceCommandController.validateProposalContract({
      valido: true,
      transcripcion: "vuela",
      codigo: 99,
      duracion_ms: 1000
    });
    assert(
      "2. Codigo desconocido (99) es rechazado por catalogo real de RDS",
      res.valido === false && res.id_comando === null,
      `valido=${res.valido}, motivo=${res.motivo}`
    );
  }

  // 3. Acotamiento de duracion simulada entre 300 y 5000 ms
  {
    const res = VoiceCommandController.validateProposalContract({
      valido: true,
      transcripcion: "avanza mucho tiempo",
      codigo: 1,
      duracion_ms: 25000
    });
    assert(
      "3. Duracion simulada excesiva (25000 ms) se acota al maximo permitido (5000 ms)",
      res.valido === true && res.duracion_ms === 5000,
      `duracion_ms=${res.duracion_ms}`
    );
  }

  // 4. La IA solo propone: recibir propuesta valida NO llama a apiClient hasta confirmar
  {
    let apiCalls = 0;
    const mockApi = { enviarMovimiento: async () => { apiCalls += 1; return { status: 200, latencyMs: 50, data: {} }; } };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "avanza", codigo: 1, duracion_ms: 1500 }, 1000);
    assert(
      "4. Recibir propuesta IA valida NO ejecuta movimiento automaticamente (0 llamadas HTTP)",
      apiCalls === 0 && ctrl.pendingProposal !== null,
      `apiCalls=${apiCalls}`
    );
  }

  // 5. Confirmacion explicita en modo AWS real armado despacha POST con ID real
  {
    const sent = [];
    const mockApi = {
      enviarMovimiento: async (id, origen, vid) => {
        sent.push({ id, origen, vid });
        return { status: 200, latencyMs: 42, data: { ok: true } };
      }
    };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "gira el carro a la izquierda", codigo: 7, duracion_ms: 1000 }, 1000);
    const result = await ctrl.confirmPendingProposal(2000);
    assert(
      "5. Confirmar propuesta vigente armada envia POST con id_comando=7 (GIRAR_CARRO_IZQ)",
      result.accepted === true && sent.length === 1 && sent[0].id === 7 && ctrl.pendingProposal === null,
      `sent=${JSON.stringify(sent)}`
    );
  }

  // 6. Bloqueo de confirmacion cuando el sistema esta desarmado en modo AWS real
  {
    let apiCalls = 0;
    const mockApi = { enviarMovimiento: async () => { apiCalls += 1; return { status: 200, latencyMs: 10, data: {} }; } };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: false });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "sube el brazo", codigo: 5, duracion_ms: 1000 }, 1000);
    let threw = false;
    try {
      await ctrl.confirmPendingProposal(1500);
    } catch {
      threw = true;
    }
    assert(
      "6. Sistema desarmado impide confirmar comandos de movimiento hacia AWS EC2",
      threw && apiCalls === 0,
      `threw=${threw}, apiCalls=${apiCalls}`
    );
  }

  // 7. Expiracion de propuesta despues de 15 segundos
  {
    const mockApi = { enviarMovimiento: async () => ({ status: 200, latencyMs: 10, data: {} }) };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: true, proposalTtlMs: 15000 });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "retrocede", codigo: 2, duracion_ms: 1500 }, 1000);
    let expiredErr = false;
    try {
      await ctrl.confirmPendingProposal(17000);
    } catch {
      expiredErr = true;
    }
    assert(
      "7. Propuesta expirada (> 15 s) es rechazada y limpiada por seguridad",
      expiredErr && ctrl.pendingProposal === null,
      `expiredErr=${expiredErr}`
    );
  }

  // 8. STOP directo prioritario sin pasar por IA desarma y envia ID 9
  {
    const sent = [];
    const mockApi = {
      enviarMovimiento: async (id) => {
        sent.push(id);
        return { status: 200, latencyMs: 25, data: {} };
      }
    };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "avanza", codigo: 1, duracion_ms: 1500 }, 1000);
    await ctrl.triggerDirectStop("STOP_DIRECTO_USUARIO");
    assert(
      "8. STOP directo sin IA cancela propuesta, desarma y envia DETENER [ID: 9]",
      ctrl.isArmed === false && ctrl.pendingProposal === null && sent.length === 1 && sent[0] === CONFIG.CATALOGO.DETENER.id,
      `isArmed=${ctrl.isArmed}, sent=[${sent.join(",")}]`
    );
  }

  // 9. Desarme automatico ante fallo HTTP REST
  {
    const mockApi = {
      enviarMovimiento: async () => {
        throw new Error("Timeout AWS EC2");
      }
    };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "avanza", codigo: 1, duracion_ms: 1500 }, 1000);
    let failed = false;
    try {
      await ctrl.confirmPendingProposal(1200);
    } catch {
      failed = true;
    }
    assert(
      "9. Fallo HTTP REST desarma automaticamente el controlador y limpia movimiento activo",
      failed && ctrl.isArmed === false && ctrl.activeMovement === null,
      `failed=${failed}, isArmed=${ctrl.isArmed}`
    );
  }

  // 10. Perdida de conexion WSS desarma y descarta propuesta para evitar reenvio al reconectar
  {
    const mockApi = { enviarMovimiento: async () => ({ status: 200, latencyMs: 10, data: {} }) };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "baja el brazo", codigo: 6, duracion_ms: 1000 }, 1000);
    ctrl.handleConnectionLoss();
    assert(
      "10. Perdida de conexion desarma y limpia propuesta (sin reproduccion tras reconectar)",
      ctrl.isArmed === false && ctrl.pendingProposal === null,
      `isArmed=${ctrl.isArmed}, pending=${ctrl.pendingProposal}`
    );
  }

  // 11. Correlacion de evento WSS recibido con el ultimo comando HTTP enviado
  {
    const mockApi = { enviarMovimiento: async () => ({ status: 200, latencyMs: 30, data: {} }) };
    const ctrl = new VoiceCommandController(mockApi, { isLocalSimulation: false, isArmed: true });
    ctrl.receiveAiProposal({ valido: true, transcripcion: "sonido", codigo: 11, duracion_ms: 500 }, 1000);
    await ctrl.confirmPendingProposal(1200);
    const corr = ctrl.correlateWsEvent({
      tipo: "MOVIMIENTO_INDIVIDUAL",
      id_vehiculo: 1,
      id_comando: 26,
      comando: "SONIDO",
      origen: CONFIG.NETWORK.ORIGEN_TRANSMISION
    });
    assert(
      "11. Evento WSS MOVIMIENTO_INDIVIDUAL [ID: 26] se correlaciona con solicitud HTTP previa",
      corr.correlated === true,
      corr.reason
    );
  }

  // 12. Palabra de activacion tipo Alexa detecta nombre con prefijo y sin importar mayusculas/acentos
  {
    const ok1 = WakeWordManager.matchesWakeWord("Oye Excavadora", "Excavadora");
    const ok2 = WakeWordManager.matchesWakeWord("hola MÁQUINA", "maquina");
    const no1 = WakeWordManager.matchesWakeWord("avanza hacia adelante", "Excavadora");
    assert(
      "12. WakeWordManager detecta el llamado ('Oye Excavadora') e ignora frases sin el nombre",
      ok1 === true && ok2 === true && no1 === false,
      `ok1=${ok1}, ok2=${ok2}, no1=${no1}`
    );
  }

  // 13. Confirmacion, cancelacion y STOP por voz en Modo Asistente
  {
    const c1 = WakeWordManager.parseVoiceDecision("Sí, confirmar");
    const c2 = WakeWordManager.parseVoiceDecision("cancelar eso");
    const c3 = WakeWordManager.parseVoiceDecision("alto emergencia");
    const c4 = WakeWordManager.parseVoiceDecision("hola mundo");
    assert(
      "13. WakeWordManager clasifica decisiones de voz (CONFIRM, CANCEL, STOP y null)",
      c1 === "CONFIRM" && c2 === "CANCEL" && c3 === "STOP" && c4 === null,
      `c1=${c1}, c2=${c2}, c3=${c3}, c4=${c4}`
    );
  }

  return results;
}
