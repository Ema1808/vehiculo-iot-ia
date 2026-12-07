/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/command-controller.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Maquina de estados determinista para propuestas de IA por voz.
 *              - La IA SOLO propone; exige confirmacion explicita vigente.
 *              - Inicia desarmado y en modo simulacion local.
 *              - STOP directo sin pasar por IA.
 *              - Un movimiento activo; desarma por fallo, desconexion o pantalla oculta.
 *              - Jamas reenvia propuestas tras reconectar.
 * ============================================================================
 */

import { CONFIG, findCatalogByCode, findCatalogById } from "./config.js";

export class VoiceCommandController {
  constructor(apiClient, options = {}) {
    this.apiClient = apiClient;
    this.vehicleId = options.vehicleId ?? CONFIG.VEHICLE.DEFAULT_ID;
    this.proposalTtlMs = options.proposalTtlMs ?? CONFIG.SAFETY.PROPOSAL_TTL_MS;
    this.minSendIntervalMs = options.minSendIntervalMs ?? CONFIG.SAFETY.SEND_INTERVAL_MIN_MS;

    // Estados de seguridad iniciales
    this.isArmed = options.isArmed ?? CONFIG.DEFAULTS.ARMED; // false
    this.isLocalSimulation = options.isLocalSimulation ?? CONFIG.DEFAULTS.LOCAL_SIMULATION; // true
    this.activeMovement = null;
    this.pendingProposal = null; // { ...proposal, receivedAt, expiresAt }
    this.lastHttpRequest = null; // Para correlacion con eventos WSS
    this.lastSendTime = 0;

    // Callbacks observables
    this.onStateChange = options.onStateChange || null;
    this.onProposalChange = options.onProposalChange || null;
    this.onHttpResult = options.onHttpResult || null;
    this.onSafetyAlert = options.onSafetyAlert || null;

    this._bindVisibilityWatchdog();
  }

  /**
   * Valida defensivamente una propuesta JSON recibida del servicio auxiliar de IA.
   * Nunca ejecuta acciones; solo la deja pendiente de confirmacion humana si es valida.
   */
  receiveAiProposal(rawProposal, now = Date.now()) {
    const validated = VoiceCommandController.validateProposalContract(rawProposal);

    if (!validated.valido) {
      this.pendingProposal = null;
      this._emitProposal(validated);
      return validated;
    }

    this.pendingProposal = {
      ...validated,
      receivedAt: now,
      expiresAt: now + this.proposalTtlMs
    };

    this._emitProposal(this.pendingProposal);
    return this.pendingProposal;
  }

  /**
   * Validacion pura de contrato JSON y catalogo real de Amazon RDS (testeable sin DOM/red)
   */
  static validateProposalContract(proposal) {
    if (!proposal || typeof proposal !== "object") {
      return {
        valido: false,
        transcripcion: "",
        codigo: null,
        id_comando: null,
        nombre_comando: null,
        duracion_ms: 0,
        motivo: "Propuesta vacia o con formato invalido."
      };
    }

    const transcripcion = typeof proposal.transcripcion === "string" ? proposal.transcripcion.trim() : "";
    if (!proposal.valido) {
      return {
        ...proposal,
        valido: false,
        transcripcion,
        codigo: null,
        id_comando: null,
        nombre_comando: null,
        duracion_ms: 0,
        motivo: proposal.motivo || "Propuesta rechazada por reglas de seguridad."
      };
    }

    const entry = findCatalogByCode(proposal.codigo) || findCatalogById(proposal.id_comando);
    if (!entry) {
      return {
        ...proposal,
        valido: false,
        transcripcion,
        codigo: null,
        id_comando: null,
        nombre_comando: null,
        duracion_ms: 0,
        motivo: `Codigo desconocido (${proposal.codigo}): bloqueado contra catalogo real RDS.`
      };
    }

    let duracion = Number(proposal.duracion_ms) || 0;
    if (entry.codigo === 9 || entry.codigo === 10) {
      duracion = 0;
    } else {
      duracion = Math.max(CONFIG.SAFETY.MIN_SIMULATED_MS, Math.min(CONFIG.SAFETY.MAX_SIMULATED_MS, duracion));
    }

    return {
      ...proposal,
      valido: true,
      transcripcion,
      codigo: entry.codigo,
      id_comando: entry.id,
      nombre_comando: entry.nombre,
      duracion_ms: duracion,
      motivo: proposal.motivo || `Listo para confirmar: ${entry.nombre}`
    };
  }

  /**
   * Confirmacion explicita del usuario para ejecutar la propuesta vigente
   */
  async confirmPendingProposal(now = Date.now()) {
    if (!this.pendingProposal || !this.pendingProposal.valido) {
      throw new Error("No hay ninguna propuesta valida pendiente de confirmacion.");
    }

    if (now > this.pendingProposal.expiresAt) {
      this.pendingProposal = null;
      this._emitProposal(null);
      throw new Error("La propuesta expiro por seguridad (mas de 15 s). Vuelve a dictar el comando.");
    }

    const proposal = this.pendingProposal;
    // Consumir la propuesta de inmediato para evitar doble envio accidental
    this.pendingProposal = null;
    this._emitProposal(null);

    if (this.isLocalSimulation) {
      this.activeMovement = proposal.nombre_comando === "DETENER" ? null : proposal.nombre_comando;
      this._emitState();
      const simResult = {
        mode: "LOCAL",
        accepted: true,
        status: "SIMULACION_LOCAL",
        commandId: proposal.id_comando,
        codigo: proposal.codigo,
        commandName: proposal.nombre_comando,
        duracionMs: proposal.duracion_ms,
        latencyMs: 0
      };
      this._emitHttp(simResult);
      return simResult;
    }

    // En modo real: STOP (ID 9) puede enviarse directo; cualquier otro comando exige sistema ARMADO
    if (!this.isArmed && proposal.id_comando !== CONFIG.CATALOGO.DETENER.id) {
      throw new Error("Sistema DESARMADO. Pulsa 'Armar' antes de confirmar comandos hacia AWS EC2.");
    }

    return await this._dispatchRealCommand(proposal.id_comando, proposal.codigo, proposal.nombre_comando, now);
  }

  cancelPendingProposal() {
    this.pendingProposal = null;
    this._emitProposal(null);
  }

  setLocalSimulation(isLocal) {
    this.isLocalSimulation = Boolean(isLocal);
    if (this.isLocalSimulation) {
      this.isArmed = false;
    }
    this._emitState();
  }

  setArmed(armed) {
    const next = Boolean(armed);
    if (next && this.isLocalSimulation) {
      this._emitSafety("Cambia primero a 'Modo: Enlace AWS Real' para armar el envio.");
      return false;
    }
    this.isArmed = next;
    if (!this.isArmed) {
      this.cancelPendingProposal();
    }
    this._emitState();
    return true;
  }

  /**
   * STOP directo prioritario sin pasar por IA (desarma y limpia propuestas pendientes)
   */
  async triggerDirectStop(reason = "STOP_DIRECTO_USUARIO") {
    this.cancelPendingProposal();
    this.activeMovement = null;
    const wasArmed = this.isArmed;
    this.isArmed = false;
    this._emitState();
    this._emitSafety(`STOP prioritario activado (${reason}).`);

    if (this.isLocalSimulation) {
      const simRes = {
        mode: "LOCAL",
        accepted: true,
        status: "STOP_LOCAL",
        commandId: CONFIG.CATALOGO.DETENER.id,
        codigo: CONFIG.CATALOGO.DETENER.codigo,
        commandName: "DETENER",
        latencyMs: 0
      };
      this._emitHttp(simRes);
      return simRes;
    }

    // Enviar STOP real si existe canal API disponible (aunque ya estaba armado o por seguridad)
    if (wasArmed || reason === "STOP_DIRECTO_USUARIO") {
      return await this._dispatchRealCommand(
        CONFIG.CATALOGO.DETENER.id,
        CONFIG.CATALOGO.DETENER.codigo,
        "DETENER",
        Date.now(),
        true
      );
    }
    return null;
  }

  /**
   * Maneja perdida de conexion WSS: desarma y limpia propuestas para NO reenviar al reconectar
   */
  handleConnectionLoss() {
    this.cancelPendingProposal();
    if (this.isArmed) {
      this.isArmed = false;
      this.activeMovement = null;
      this._emitState();
      this._emitSafety("Desconexion detectada: sistema desarmado y propuestas limpiadas (sin reenvio automatico).");
    }
  }

  /**
   * Correlaciona un evento WSS recibido con la ultima solicitud HTTP confirmada
   */
  correlateWsEvent(wsEvent) {
    if (!wsEvent || wsEvent.tipo !== "MOVIMIENTO_INDIVIDUAL") {
      return { correlated: false, reason: "Evento informativo WSS" };
    }
    if (!this.lastHttpRequest) {
      return { correlated: false, reason: "Evento externo (otro cliente)" };
    }
    const sameCmd = Number(wsEvent.id_comando) === Number(this.lastHttpRequest.commandId);
    const sameOrigin = !wsEvent.origen || wsEvent.origen === CONFIG.NETWORK.ORIGEN_TRANSMISION;
    const deltaMs = Date.now() - this.lastHttpRequest.timestamp;
    const correlated = sameCmd && sameOrigin && deltaMs <= 15000;
    return {
      correlated,
      deltaMs,
      reason: correlated ? `Correlacionado con HTTP (${deltaMs} ms)` : "Difusion WSS de otra operacion"
    };
  }

  async _dispatchRealCommand(commandId, codigo, commandName, now, bypassRateLimit = false) {
    if (!bypassRateLimit && now - this.lastSendTime < this.minSendIntervalMs) {
      throw new Error("Espera un instante antes de enviar otro comando (proteccion antirrafaga).");
    }
    this.lastSendTime = now;
    // Registrar solicitud en curso ANTES de esperar HTTP 200, ya que WSS suele difundir antes de cerrar la respuesta REST
    this.lastHttpRequest = { commandId, codigo, commandName, timestamp: Date.now() };

    try {
      const res = await this.apiClient.enviarMovimiento(
        commandId,
        CONFIG.NETWORK.ORIGEN_TRANSMISION,
        this.vehicleId
      );

      this.activeMovement = commandName === "DETENER" ? null : commandName;
      this._emitState();

      const accepted = {
        mode: "AWS_REAL",
        accepted: true,
        status: `HTTP ${res.status} OK`,
        commandId,
        codigo,
        commandName,
        latencyMs: res.latencyMs,
        response: res.data
      };
      this._emitHttp(accepted);
      return accepted;
    } catch (err) {
      // Fallo de comunicacion: desarmar automaticamente
      this.isArmed = false;
      this.activeMovement = null;
      this.cancelPendingProposal();
      this._emitState();

      const failed = {
        mode: "AWS_REAL",
        accepted: false,
        status: "ERROR_HTTP",
        commandId,
        codigo,
        commandName,
        error: err.message
      };
      this._emitHttp(failed);
      this._emitSafety(`Fallo HTTP al enviar ${commandName}: ${err.message}. Sistema desarmado.`);
      throw err;
    }
  }

  _bindVisibilityWatchdog() {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden && (this.isArmed || this.pendingProposal)) {
          this.triggerDirectStop("PANTALLA_OCULTA").catch(() => {});
        }
      });
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => {
        if (this.isArmed) {
          this.isArmed = false;
          this.cancelPendingProposal();
        }
      });
    }
  }

  _emitState() {
    if (typeof this.onStateChange === "function") {
      this.onStateChange({
        isArmed: this.isArmed,
        isLocal: this.isLocalSimulation,
        activeMovement: this.activeMovement,
        hasPendingProposal: Boolean(this.pendingProposal)
      });
    }
  }

  _emitProposal(proposal) {
    if (typeof this.onProposalChange === "function") {
      this.onProposalChange(proposal);
    }
  }

  _emitHttp(result) {
    if (typeof this.onHttpResult === "function") {
      this.onHttpResult(result);
    }
  }

  _emitSafety(message) {
    if (typeof this.onSafetyAlert === "function") {
      this.onSafetyAlert(message);
    }
  }
}
