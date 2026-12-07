/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/ui.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Controlador de interfaz accesible, onda de audio en Canvas,
 *              visualizacion segura (exclusivamente textContent para datos
 *              remotos), indicadores API/WSS/RDS/IA y consola con hora/latencia.
 * ============================================================================
 */

export class UIManager {
  constructor() {
    this._cacheDOM();
    this._drawIdleWaveform();
  }

  _cacheDOM() {
    // Badges superiores
    this.badgeApi = document.getElementById("badge-api-status");
    this.badgeWss = document.getElementById("badge-wss-status");
    this.badgeRds = document.getElementById("badge-rds-status");
    this.badgeAi = document.getElementById("badge-ai-status");

    // Estado operativo
    this.badgeMode = document.getElementById("badge-mode-status");
    this.badgeArmed = document.getElementById("badge-armed-status");
    this.lblActiveMove = document.getElementById("hud-active-movement");

    // Microfono y onda
    this.btnRecord = document.getElementById("btn-record");
    this.btnCancelRecord = document.getElementById("btn-cancel-record");
    this.lblRecordTimer = document.getElementById("record-timer");
    this.lblAudioMeta = document.getElementById("audio-meta");
    this.waveCanvas = document.getElementById("audio-waveform");
    this.waveCtx = this.waveCanvas ? this.waveCanvas.getContext("2d") : null;

    // Modo Asistente tipo Alexa
    this.assistantBox = document.getElementById("assistant-box");
    this.btnToggleAssistant = document.getElementById("btn-toggle-assistant");
    this.lblAssistantStatus = document.getElementById("assistant-status-text");
    this.lblAssistantHeard = document.getElementById("assistant-heard-text");

    // Transcripcion y propuesta JSON
    this.lblTranscription = document.getElementById("hud-transcription");
    this.lblProposalBadge = document.getElementById("hud-proposal-badge");
    this.lblProposalCode = document.getElementById("hud-proposal-code");
    this.lblProposalDuration = document.getElementById("hud-proposal-duration");
    this.lblProposalReason = document.getElementById("hud-proposal-reason");
    this.lblProposalJson = document.getElementById("hud-proposal-json");
    this.lblProposalExpiry = document.getElementById("hud-proposal-expiry");
    this.btnConfirm = document.getElementById("btn-confirm-proposal");
    this.btnCancelProposal = document.getElementById("btn-cancel-proposal");

    // Etapas HTTP y WSS (claramente diferenciadas)
    this.lblHttpStatus = document.getElementById("hud-http-status");
    this.lblHttpLatency = document.getElementById("hud-http-latency");
    this.lblWssEvent = document.getElementById("hud-wss-event");
    this.lblWssCorrelation = document.getElementById("hud-wss-correlation");
    this.lblAiLatency = document.getElementById("hud-ai-latency");

    // Botones de modo y armado
    this.btnToggleMode = document.getElementById("btn-toggle-mode");
    this.btnToggleArm = document.getElementById("btn-toggle-arm");

    // Consola
    this.auditTerminal = document.getElementById("audit-terminal");
  }

  setNetworkStatus({ api = null, wss = null, rds = null, ai = null }) {
    if (api && this.badgeApi) {
      this.badgeApi.textContent = `API: ${api}`;
      this.badgeApi.className = `badge ${api === "ONLINE" ? "bg-success" : "bg-danger"}`;
    }
    if (wss && this.badgeWss) {
      this.badgeWss.textContent = `WSS: ${wss}`;
      this.badgeWss.className = `badge ${wss === "ONLINE" ? "bg-success" : (wss === "CONNECTING" ? "bg-warning text-dark" : "bg-danger")}`;
    }
    if (rds && this.badgeRds) {
      this.badgeRds.textContent = `RDS: ${rds}`;
      this.badgeRds.className = `badge ${rds === "Disponible" ? "bg-success" : (rds === "Sin verificar" ? "bg-secondary" : "bg-danger")}`;
    }
    if (ai && this.badgeAi) {
      this.badgeAi.textContent = `IA: ${ai}`;
      this.badgeAi.className = `badge ${ai === "ONLINE" ? "bg-success" : (ai === "CUOTA 429" ? "bg-warning text-dark" : "bg-danger")}`;
    }
  }

  updateControlState({ isArmed, isLocal, activeMovement }) {
    if (this.badgeMode) {
      this.badgeMode.textContent = isLocal ? "MODO: LOCAL" : "MODO: AWS REAL";
      this.badgeMode.className = `badge ${isLocal ? "bg-info text-dark" : "bg-success"}`;
    }
    if (this.badgeArmed) {
      this.badgeArmed.textContent = isArmed ? "ARMADO" : "DESARMADO";
      this.badgeArmed.className = `badge ${isArmed ? "bg-danger" : "bg-secondary"}`;
    }
    if (this.lblActiveMove) {
      this.lblActiveMove.textContent = activeMovement || "SIN MOVIMIENTO ACTIVO";
    }
    if (this.btnToggleMode) {
      this.btnToggleMode.className = isLocal
        ? "btn btn-outline-info btn-sm-mobile fw-semibold w-100"
        : "btn btn-success btn-sm-mobile fw-semibold w-100";
      this.btnToggleMode.textContent = isLocal ? "Modo: Simulación Local" : "Modo: Enlace AWS Real";
    }
    if (this.btnToggleArm) {
      this.btnToggleArm.className = isArmed
        ? "btn btn-danger btn-sm-mobile fw-bold w-100"
        : "btn btn-outline-warning btn-sm-mobile fw-bold w-100";
      this.btnToggleArm.textContent = isArmed ? "Desarmar" : "Armar";
    }
  }

  setRecordingState(state) {
    if (!this.btnRecord) return;
    if (state === "RECORDING") {
      this.btnRecord.classList.add("recording-pulse", "btn-danger");
      this.btnRecord.classList.remove("btn-primary");
      this.btnRecord.textContent = "Detener y Enviar a IA";
      if (this.btnCancelRecord) this.btnCancelRecord.disabled = false;
    } else if (state === "INTERPRETING") {
      this.btnRecord.classList.remove("recording-pulse", "btn-danger");
      this.btnRecord.classList.add("btn-secondary");
      this.btnRecord.disabled = true;
      this.btnRecord.textContent = "Interpretando con IA...";
      if (this.btnCancelRecord) this.btnCancelRecord.disabled = true;
    } else {
      this.btnRecord.classList.remove("recording-pulse", "btn-danger", "btn-secondary");
      this.btnRecord.classList.add("btn-primary");
      this.btnRecord.disabled = false;
      this.btnRecord.textContent = "Grabar Comando de Voz";
      if (this.btnCancelRecord) this.btnCancelRecord.disabled = true;
      if (this.lblRecordTimer) this.lblRecordTimer.textContent = "0.0 s / 8.0 s";
      this._drawIdleWaveform();
    }
  }

  updateRecordingTimer(elapsedSec, maxSec) {
    if (this.lblRecordTimer) {
      this.lblRecordTimer.textContent = `${elapsedSec.toFixed(1)} s / ${maxSec.toFixed(1)} s`;
    }
  }

  setAudioMeta(text) {
    if (this.lblAudioMeta) {
      this.lblAudioMeta.textContent = text;
    }
  }

  setAssistantState(state, wakeWord = "Excavadora") {
    if (this.assistantBox) {
      this.assistantBox.classList.remove("assistant-wake", "assistant-confirm");
      if (state === "WAKE") this.assistantBox.classList.add("assistant-wake");
      if (state === "CONFIRM") this.assistantBox.classList.add("assistant-confirm");
    }

    if (this.btnToggleAssistant) {
      const isOn = state !== "IDLE";
      this.btnToggleAssistant.className = isOn
        ? "btn btn-info btn-sm fw-bold text-dark"
        : "btn btn-outline-info btn-sm fw-bold";
      this.btnToggleAssistant.textContent = isOn
        ? "Desactivar Modo Asistente"
        : "Activar Modo Asistente (Tipo Alexa)";
    }

    if (this.lblAssistantStatus) {
      if (state === "WAKE") {
        this.lblAssistantStatus.className = "text-info fw-semibold";
        this.lblAssistantStatus.textContent = `Escuchando... Di "${wakeWord}" para llamarme`;
      } else if (state === "CONFIRM") {
        this.lblAssistantStatus.className = "text-success fw-semibold";
        this.lblAssistantStatus.textContent = `Esperando voz: di "confirmar" o "cancelar"`;
      } else if (state === "PAUSED") {
        this.lblAssistantStatus.className = "text-warning fw-semibold";
        this.lblAssistantStatus.textContent = "Te escucho... dicta tu orden ahora";
      } else {
        this.lblAssistantStatus.className = "text-secondary";
        this.lblAssistantStatus.textContent = `Inactivo · Actívalo y di "${wakeWord}"`;
      }
    }

    if (state === "IDLE" && this.lblAssistantHeard) {
      this.lblAssistantHeard.textContent = "";
    }
  }

  setAssistantHeard(snippet) {
    if (this.lblAssistantHeard) {
      this.lblAssistantHeard.textContent = snippet ? `"${snippet}"` : "";
    }
  }

  drawWaveform(timeDomainArray, rms) {
    if (!this.waveCtx || !this.waveCanvas) return;
    const { width, height } = this.waveCanvas;
    const ctx = this.waveCtx;
    ctx.fillStyle = "#060b14";
    ctx.fillRect(0, 0, width, height);

    ctx.lineWidth = 2;
    ctx.strokeStyle = rms > 0.02 ? "#38bdf8" : "#64748b";
    ctx.beginPath();

    const sliceWidth = width / timeDomainArray.length;
    let x = 0;
    for (let i = 0; i < timeDomainArray.length; i++) {
      const v = timeDomainArray[i] / 128.0;
      const y = (v * height) / 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += sliceWidth;
    }
    ctx.lineTo(width, height / 2);
    ctx.stroke();
  }

  _drawIdleWaveform() {
    if (!this.waveCtx || !this.waveCanvas) return;
    const { width, height } = this.waveCanvas;
    const ctx = this.waveCtx;
    ctx.fillStyle = "#060b14";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
  }

  renderProposal(proposal, remainingSec = null) {
    if (!proposal) {
      if (this.lblProposalBadge) {
        this.lblProposalBadge.textContent = "SIN PROPUESTA";
        this.lblProposalBadge.className = "badge bg-secondary";
      }
      if (this.lblProposalCode) this.lblProposalCode.textContent = "--";
      if (this.lblProposalDuration) this.lblProposalDuration.textContent = "--";
      if (this.lblProposalReason) this.lblProposalReason.textContent = "Graba un comando de voz para generar una propuesta validada.";
      if (this.lblProposalJson) this.lblProposalJson.textContent = "{}";
      if (this.lblProposalExpiry) this.lblProposalExpiry.textContent = "";
      if (this.btnConfirm) this.btnConfirm.disabled = true;
      if (this.btnCancelProposal) this.btnCancelProposal.disabled = true;
      return;
    }

    // Todos los textos remotos se asignan exclusivamente con textContent
    if (this.lblTranscription) {
      this.lblTranscription.textContent = proposal.transcripcion || "(Sin voz transcrita)";
    }
    if (this.lblProposalBadge) {
      this.lblProposalBadge.textContent = proposal.valido ? `PROPUESTA: ${proposal.nombre_comando}` : "PROPUESTA RECHAZADA";
      this.lblProposalBadge.className = `badge ${proposal.valido ? "bg-success" : "bg-danger"}`;
    }
    if (this.lblProposalCode) {
      this.lblProposalCode.textContent = proposal.valido
        ? `Código #${proposal.codigo} (ID RDS: ${proposal.id_comando})`
        : "N/A (Rechazado)";
    }
    if (this.lblProposalDuration) {
      this.lblProposalDuration.textContent = proposal.valido ? `${proposal.duracion_ms} ms (simulada)` : "0 ms";
    }
    if (this.lblProposalReason) {
      this.lblProposalReason.textContent = proposal.motivo || "";
    }
    if (this.lblProposalJson) {
      const displayObj = {
        valido: proposal.valido,
        transcripcion: proposal.transcripcion,
        codigo: proposal.codigo,
        id_comando: proposal.id_comando,
        nombre_comando: proposal.nombre_comando,
        duracion_ms: proposal.duracion_ms,
        proveedor: proposal.proveedor,
        ejecutado: false
      };
      this.lblProposalJson.textContent = JSON.stringify(displayObj, null, 2);
    }
    if (this.lblAiLatency && proposal.latencia_ms != null) {
      this.lblAiLatency.textContent = `${proposal.latencia_ms} ms (${proposal.proveedor || "IA"})`;
    }
    if (this.lblProposalExpiry) {
      this.lblProposalExpiry.textContent = (proposal.valido && remainingSec != null)
        ? `Vigencia: ${remainingSec} s`
        : "";
    }

    if (this.btnConfirm) this.btnConfirm.disabled = !proposal.valido;
    if (this.btnCancelProposal) this.btnCancelProposal.disabled = !proposal.valido;
  }

  renderHttpResult(result) {
    if (!this.lblHttpStatus) return;
    if (!result) {
      this.lblHttpStatus.textContent = "Sin envios";
      this.lblHttpStatus.className = "badge bg-secondary";
      return;
    }

    if (result.mode === "LOCAL") {
      this.lblHttpStatus.textContent = `${result.status}: ${result.commandName} [ID ${result.commandId}]`;
      this.lblHttpStatus.className = "badge bg-info text-dark";
    } else if (result.accepted) {
      this.lblHttpStatus.textContent = `${result.status}: ${result.commandName} [ID ${result.commandId}]`;
      this.lblHttpStatus.className = "badge bg-success";
    } else {
      this.lblHttpStatus.textContent = `ERROR: ${result.error || "Fallo REST"}`;
      this.lblHttpStatus.className = "badge bg-danger";
    }

    if (this.lblHttpLatency) {
      this.lblHttpLatency.textContent = result.latencyMs != null ? `${result.latencyMs} ms` : "--";
    }
  }

  renderWssEvent(event, correlation = null) {
    if (!this.lblWssEvent) return;
    if (typeof event === "object" && event !== null) {
      const tipo = event.tipo || "EVENTO";
      const cmd = event.comando || (event.id_comando != null ? `ID ${event.id_comando}` : "");
      const origen = event.origen ? `[${event.origen}]` : "";
      this.lblWssEvent.textContent = `${tipo}: ${cmd} ${origen}`.trim();
    } else {
      this.lblWssEvent.textContent = String(event);
    }
    if (this.lblWssCorrelation && correlation) {
      this.lblWssCorrelation.textContent = correlation.reason || "";
    }
  }

  log(message, type = "info", latencyMs = null) {
    if (!this.auditTerminal) return;
    const timeStr = new Date().toLocaleTimeString("es-MX", { hour12: false });
    const entry = document.createElement("div");

    let colorClass = "text-light";
    if (type === "success") colorClass = "text-success";
    if (type === "warning") colorClass = "text-warning";
    if (type === "error" || type === "danger") colorClass = "text-danger";
    if (type === "info") colorClass = "text-info";

    const latencySuffix = latencyMs != null ? ` (${latencyMs} ms)` : "";
    entry.className = `${colorClass} mb-1`;
    entry.textContent = `[${timeStr}] ${message}${latencySuffix}`;

    this.auditTerminal.appendChild(entry);
    this.auditTerminal.scrollTop = this.auditTerminal.scrollHeight;
    while (this.auditTerminal.children.length > 80) {
      this.auditTerminal.removeChild(this.auditTerminal.firstChild);
    }
  }
}
