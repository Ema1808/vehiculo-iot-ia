/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/app.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Orquestador principal que conecta AudioManager, AiVoiceClient,
 *              VoiceCommandController, ApiClient, WsClient y UIManager.
 * ============================================================================
 */

import { CONFIG } from "./config.js";
import { AudioManager } from "./audio-manager.js";
import { WakeWordManager } from "./wake-word-manager.js";
import { AiVoiceClient } from "./ai-client.js";
import { ApiClient } from "./api-client.js";
import { WsClient } from "./ws-client.js";
import { VoiceCommandController } from "./command-controller.js";
import { UIManager } from "./ui.js";

class VoiceIoTApp {
  constructor() {
    this.ui = new UIManager();
    this.apiClient = new ApiClient(CONFIG.NETWORK.API_BASE_URL, CONFIG.NETWORK.TIMEOUT_MS);
    this.wsClient = new WsClient(CONFIG.NETWORK.WS_URL, { vehicleId: CONFIG.VEHICLE.DEFAULT_ID });

    // Recuperar configuracion de sesion del servicio auxiliar (nunca claves Gemini/Groq)
    const savedAiUrl = sessionStorage.getItem("voice_ai_url") || CONFIG.NETWORK.VOICE_AI_DEFAULT_URL;
    const savedAiToken = sessionStorage.getItem("voice_ai_token") || "";
    const savedWakeWord = localStorage.getItem("voice_wake_word") || CONFIG.DEFAULTS.WAKE_WORD;
    this.aiClient = new AiVoiceClient({ baseUrl: savedAiUrl, token: savedAiToken });

    this.controller = new VoiceCommandController(this.apiClient, {
      vehicleId: CONFIG.VEHICLE.DEFAULT_ID,
      onStateChange: (state) => this.ui.updateControlState(state),
      onProposalChange: (proposal) => this._handleProposalChange(proposal),
      onHttpResult: (result) => this._handleHttpResult(result),
      onSafetyAlert: (msg) => this.ui.log(`SEGURIDAD: ${msg}`, "danger")
    });

    this.audioManager = new AudioManager({
      onStateChange: (state) => this._handleAudioStateChange(state),
      onWaveformFrame: (buf, rms) => this.ui.drawWaveform(buf, rms),
      onTick: (elapsed, max) => this.ui.updateRecordingTimer(elapsed, max),
      onRecordingComplete: (recording) => this._handleRecordingComplete(recording),
      onError: (err) => {
        this.ui.setRecordingState("IDLE");
        this.ui.log(`Audio: ${err.message}`, "error");
        this._resumeAssistantWakeIfEnabled();
      }
    });

    this.wakeWordManager = new WakeWordManager({
      wakeWord: savedWakeWord,
      voiceFeedbackEnabled: true,
      onStateChange: (state) => this.ui.setAssistantState(state, this.wakeWordManager.wakeWord),
      onWakeDetected: (heard) => this._handleWakeDetected(heard),
      onVoiceDecision: (decision, heard) => this._handleAssistantVoiceDecision(decision, heard),
      onHeardSnippet: (snippet) => this.ui.setAssistantHeard(snippet),
      onError: (err) => this.ui.log(`Asistente: ${err.message}`, "error")
    });

    this.selectedProvider = CONFIG.DEFAULTS.AI_PROVIDER;
    this.expiryIntervalId = null;
    this.healthIntervalId = null;
  }

  init() {
    this.ui.log("Iniciando Control por Voz con IA Multimodal (Practica 5.3)...", "info");
    this._hydrateConfigInputs();
    this._bindDOMEvents();
    this._bindKeyboardShortcuts();
    this._setupWebSocket();
    this._checkAllDiagnostics();
    this._startHealthPolling();

    // Pausar escucha de asistente si la pantalla se oculta
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.wakeWordManager.isEnabled) {
        this.wakeWordManager.stop();
        this.ui.log("Modo Asistente desactivado automaticamente por pantalla oculta.", "warning");
      }
    });

    this.ui.updateControlState({
      isArmed: this.controller.isArmed,
      isLocal: this.controller.isLocalSimulation,
      activeMovement: null
    });
    this.ui.renderProposal(null);
  }

  _hydrateConfigInputs() {
    const inputUrl = document.getElementById("input-ai-url");
    const inputToken = document.getElementById("input-ai-token");
    const selectProvider = document.getElementById("select-ai-provider");
    const inputWakeWord = document.getElementById("input-wake-word");

    if (inputUrl) inputUrl.value = this.aiClient.baseUrl;
    if (inputToken) inputToken.value = this.aiClient.token;
    if (selectProvider) selectProvider.value = this.selectedProvider;
    if (inputWakeWord) inputWakeWord.value = this.wakeWordManager.wakeWord;
    this.ui.setAssistantState("IDLE", this.wakeWordManager.wakeWord);
  }

  _bindDOMEvents() {
    // 1. Grabar / Detener audio explicito
    document.getElementById("btn-record")?.addEventListener("click", async () => {
      if (this.audioManager.isRecording) {
        this.audioManager.stopRecording();
      } else {
        this.controller.cancelPendingProposal();
        this.wakeWordManager.pause();
        try {
          await this.audioManager.startRecording({ autoStopOnSilence: false });
          this.ui.log("Grabando audio del microfono (max 8 s / 2 MB)...", "info");
        } catch {
          // Ya reportado en onError
        }
      }
    });

    // 1b. Activar / Desactivar Modo Asistente tipo Alexa
    document.getElementById("btn-toggle-assistant")?.addEventListener("click", () => {
      if (this.wakeWordManager.isEnabled) {
        this.wakeWordManager.stop();
        this.ui.log("Modo Asistente desactivado.", "info");
      } else {
        const inputWord = document.getElementById("input-wake-word")?.value.trim() || CONFIG.DEFAULTS.WAKE_WORD;
        this.wakeWordManager.setWakeWord(inputWord);
        localStorage.setItem("voice_wake_word", this.wakeWordManager.wakeWord);
        const started = this.wakeWordManager.start("WAKE");
        if (started) {
          this.ui.log(`Modo Asistente activo. Di "${this.wakeWordManager.wakeWord}" para llamarme.`, "success");
        }
      }
    });

    // 1c. Cambiar nombre / palabra de activacion
    document.getElementById("input-wake-word")?.addEventListener("change", (e) => {
      const nextWord = e.target.value.trim() || CONFIG.DEFAULTS.WAKE_WORD;
      e.target.value = nextWord;
      this.wakeWordManager.setWakeWord(nextWord);
      localStorage.setItem("voice_wake_word", nextWord);
      this.ui.setAssistantState(this.wakeWordManager.isEnabled ? this.wakeWordManager.mode : "IDLE", nextWord);
      this.ui.log(`Nombre del asistente actualizado a: "${nextWord}".`, "info");
    });

    // 1d. Activar / silenciar respuesta hablada
    document.getElementById("chk-voice-feedback")?.addEventListener("change", (e) => {
      this.wakeWordManager.setVoiceFeedback(e.target.checked);
    });

    // 2. Cancelar grabacion activa
    document.getElementById("btn-cancel-record")?.addEventListener("click", () => {
      this.audioManager.cancelRecording();
      this.ui.log("Grabacion cancelada y microfono liberado.", "warning");
      this._resumeAssistantWakeIfEnabled();
    });

    // 3. Confirmar propuesta vigente
    document.getElementById("btn-confirm-proposal")?.addEventListener("click", async () => {
      await this._confirmCurrentProposal();
    });

    // 4. Cancelar propuesta pendiente
    document.getElementById("btn-cancel-proposal")?.addEventListener("click", () => {
      this.controller.cancelPendingProposal();
      this.ui.log("Propuesta descartada por el operador.", "warning");
      this._resumeAssistantWakeIfEnabled();
    });

    // 5. STOP prioritario directo (sin IA)
    document.getElementById("btn-stop-direct")?.addEventListener("click", async () => {
      this.audioManager.cancelRecording();
      if (this.wakeWordManager.isEnabled) {
        this.wakeWordManager.stop();
      }
      try {
        await this.controller.triggerDirectStop("STOP_DIRECTO_USUARIO");
      } catch {
        // Manejado en onSafetyAlert
      }
    });

    // 6. Modo local / Enlace AWS Real
    document.getElementById("btn-toggle-mode")?.addEventListener("click", () => {
      const nextLocal = !this.controller.isLocalSimulation;
      this.controller.setLocalSimulation(nextLocal);
      this.ui.log(`Modo cambiado a: ${nextLocal ? "Simulacion Local" : "Enlace AWS Real"}.`, "info");
    });

    // 7. Armar / Desarmar envio real
    document.getElementById("btn-toggle-arm")?.addEventListener("click", () => {
      const nextArmed = !this.controller.isArmed;
      const ok = this.controller.setArmed(nextArmed);
      if (ok) {
        this.ui.log(`Controlador ${nextArmed ? "ARMADO (requiere confirmacion por comando)" : "DESARMADO"}.`, nextArmed ? "warning" : "info");
      }
    });

    // 8. Selector de proveedor IA (Gemini / Groq)
    document.getElementById("select-ai-provider")?.addEventListener("change", (e) => {
      this.selectedProvider = e.target.value;
      this.ui.log(`Proveedor de IA seleccionado: ${this.selectedProvider.toUpperCase()}.`, "info");
    });

    // 9. Guardar URL y token del servicio auxiliar en sessionStorage
    document.getElementById("btn-save-ai-config")?.addEventListener("click", () => {
      const url = document.getElementById("input-ai-url")?.value.trim() || "";
      const token = document.getElementById("input-ai-token")?.value.trim() || "";
      this.aiClient.setBaseUrl(url);
      this.aiClient.setToken(token);
      sessionStorage.setItem("voice_ai_url", url);
      sessionStorage.setItem("voice_ai_token", token);
      this.ui.log("Configuracion del servicio auxiliar guardada en sesion.", "success");
      this._checkAiHealth();
    });

    // Botones rapidos de URL (EC2 HTTPS / Local 8001)
    document.getElementById("btn-preset-ec2")?.addEventListener("click", () => {
      const inputUrl = document.getElementById("input-ai-url");
      if (inputUrl) inputUrl.value = CONFIG.NETWORK.VOICE_AI_DEFAULT_URL;
      this.aiClient.setBaseUrl(CONFIG.NETWORK.VOICE_AI_DEFAULT_URL);
      sessionStorage.setItem("voice_ai_url", CONFIG.NETWORK.VOICE_AI_DEFAULT_URL);
      this._checkAiHealth();
    });
    document.getElementById("btn-preset-local")?.addEventListener("click", () => {
      const inputUrl = document.getElementById("input-ai-url");
      if (inputUrl) inputUrl.value = CONFIG.NETWORK.VOICE_AI_LOCAL_URL;
      this.aiClient.setBaseUrl(CONFIG.NETWORK.VOICE_AI_LOCAL_URL);
      sessionStorage.setItem("voice_ai_url", CONFIG.NETWORK.VOICE_AI_LOCAL_URL);
      this._checkAiHealth();
    });
  }

  _bindKeyboardShortcuts() {
    window.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key.toLowerCase() === "r" && !e.repeat) {
        e.preventDefault();
        document.getElementById("btn-record")?.click();
      } else if (e.key === "Enter" && this.controller.pendingProposal) {
        e.preventDefault();
        this._confirmCurrentProposal();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (this.audioManager.isRecording) {
          this.audioManager.cancelRecording();
        } else if (this.controller.pendingProposal) {
          this.controller.cancelPendingProposal();
          this.ui.log("Propuesta cancelada con Escape.", "warning");
        }
      } else if (e.key.toLowerCase() === "s" && !e.repeat) {
        e.preventDefault();
        document.getElementById("btn-stop-direct")?.click();
      }
    });
  }

  _handleAudioStateChange(state) {
    if (state === "RECORDING") {
      this.ui.setRecordingState("RECORDING");
    } else if (state === "CANCELLED" || state === "IDLE") {
      this.ui.setRecordingState("IDLE");
    }
  }

  async _handleRecordingComplete(recording) {
    const sizeKb = (recording.sizeBytes / 1024).toFixed(1);
    this.ui.setAudioMeta(`${recording.durationSec} s · ${sizeKb} KB · ${recording.mimeType}`);
    this.ui.setRecordingState("INTERPRETING");
    this.ui.log(`Enviando audio (${sizeKb} KB, ${recording.durationSec} s) a ${this.selectedProvider.toUpperCase()}...`, "info");

    try {
      const { proposal, clientLatencyMs } = await this.aiClient.interpretAudio({
        blob: recording.blob,
        filename: recording.filename,
        durationSec: recording.durationSec,
        provider: this.selectedProvider
      });

      this.ui.setNetworkStatus({ ai: "ONLINE" });
      this.ui.setRecordingState("IDLE");
      const evaluated = this.controller.receiveAiProposal(proposal);

      if (evaluated.valido) {
        this.ui.log(
          `Propuesta IA recibida: ${evaluated.nombre_comando} [Cod #${evaluated.codigo} / ID ${evaluated.id_comando}] — Pendiente de confirmacion.`,
          "success",
          clientLatencyMs
        );
        if (this.wakeWordManager.isEnabled) {
          const spokenName = evaluated.nombre_comando.replace(/_/g, " ").toLowerCase();
          await this.wakeWordManager.playChime("confirm");
          await this.wakeWordManager.speak(`Propuesta: ${spokenName}. Di confirmar o cancelar.`);
          if (this.controller.pendingProposal && this.wakeWordManager.isEnabled) {
            this.wakeWordManager.resume("CONFIRM");
          }
        }
      } else {
        this.ui.log(`Propuesta rechazada por IA/Seguridad: ${evaluated.motivo}`, "warning", clientLatencyMs);
        if (this.wakeWordManager.isEnabled) {
          await this.wakeWordManager.playChime("error");
          await this.wakeWordManager.speak("Orden rechazada.");
          this._resumeAssistantWakeIfEnabled();
        }
      }
    } catch (err) {
      this.ui.setRecordingState("IDLE");
      if (String(err.message).includes("429")) {
        this.ui.setNetworkStatus({ ai: "CUOTA 429" });
      }
      this.ui.log(err.message, "error");
      this._resumeAssistantWakeIfEnabled();
    }
  }

  async _handleWakeDetected(heard) {
    this.ui.log(`Llamado detectado ("${heard}"). Respondiendo y abriendo microfono...`, "success");
    this.controller.cancelPendingProposal();
    await this.wakeWordManager.playChime("wake");
    await this.wakeWordManager.speak("¿Sí? Te escucho.");

    if (!this.wakeWordManager.isEnabled) return;
    try {
      await this.audioManager.startRecording({
        autoStopOnSilence: true,
        silenceMs: 1350,
        noSpeechTimeoutMs: 4500
      });
      this.ui.log("Escuchando tu comando (se enviara automaticamente al terminar de hablar)...", "info");
    } catch {
      this._resumeAssistantWakeIfEnabled();
    }
  }

  async _handleAssistantVoiceDecision(decision, heard) {
    this.ui.log(`Respuesta de voz en confirmacion ("${heard}") -> ${decision}.`, "info");
    if (decision === "STOP") {
      await this.controller.triggerDirectStop("STOP_POR_VOZ");
      await this.wakeWordManager.speak("Vehículo detenido.");
      this._resumeAssistantWakeIfEnabled();
    } else if (decision === "CANCEL") {
      this.controller.cancelPendingProposal();
      this.ui.log("Propuesta cancelada por voz.", "warning");
      await this.wakeWordManager.speak("Cancelado.");
      this._resumeAssistantWakeIfEnabled();
    } else if (decision === "CONFIRM") {
      await this._confirmCurrentProposal(true);
    }
  }

  _resumeAssistantWakeIfEnabled() {
    if (this.wakeWordManager.isEnabled && !this.audioManager.isRecording) {
      this.wakeWordManager.resume("WAKE");
    }
  }

  async _confirmCurrentProposal(fromVoice = false) {
    try {
      const result = await this.controller.confirmPendingProposal();
      if (result.mode === "LOCAL") {
        this.ui.log(`Confirmado en Simulación Local: ${result.commandName} [ID ${result.commandId}].`, "info");
      } else {
        this.ui.log(
          `HTTP 200 aceptado por AWS EC2: ${result.commandName} [ID ${result.commandId}].`,
          "success",
          result.latencyMs
        );
      }
      if (this.wakeWordManager.isEnabled) {
        if (fromVoice) {
          await this.wakeWordManager.speak("Confirmado.");
        }
        this._resumeAssistantWakeIfEnabled();
      }
    } catch (err) {
      this.ui.log(err.message, "error");
      if (this.wakeWordManager.isEnabled) {
        await this.wakeWordManager.speak("No se pudo ejecutar. Revisa el estado del sistema.");
        this._resumeAssistantWakeIfEnabled();
      }
    }
  }

  _handleProposalChange(proposal) {
    if (this.expiryIntervalId) {
      clearInterval(this.expiryIntervalId);
      this.expiryIntervalId = null;
    }

    if (!proposal) {
      this.ui.renderProposal(null);
      return;
    }

    if (!proposal.valido) {
      this.ui.renderProposal(proposal, null);
      return;
    }

    const updateCountdown = () => {
      const leftMs = (proposal.expiresAt || 0) - Date.now();
      if (leftMs <= 0) {
        clearInterval(this.expiryIntervalId);
        this.expiryIntervalId = null;
        this.controller.cancelPendingProposal();
        this.ui.log("Propuesta expirada por seguridad (sin confirmacion en 15 s).", "warning");
        this._resumeAssistantWakeIfEnabled();
        return;
      }
      this.ui.renderProposal(proposal, Math.ceil(leftMs / 1000));
    };

    updateCountdown();
    this.expiryIntervalId = setInterval(updateCountdown, 500);
  }

  _handleHttpResult(result) {
    this.ui.renderHttpResult(result);
  }

  _setupWebSocket() {
    this.ui.setNetworkStatus({ wss: "CONNECTING" });

    this.wsClient.onOpen = () => {
      this.ui.setNetworkStatus({ wss: "ONLINE" });
      this.ui.log("Canal WebSocket conectado con AWS EC2 (sin reenvio de comandos previos).", "success");
    };

    this.wsClient.onMessage = (data) => {
      const correlation = this.controller.correlateWsEvent(data);
      this.ui.renderWssEvent(data, correlation);
      if (data?.tipo === "MOVIMIENTO_INDIVIDUAL") {
        this.ui.log(
          `WSS recibido: ${data.comando} [ID ${data.id_comando}] (${data.origen || "remoto"}) — ${correlation.reason}`,
          correlation.correlated ? "success" : "info"
        );
      }
    };

    this.wsClient.onError = () => {
      this.ui.setNetworkStatus({ wss: "ERROR" });
    };

    this.wsClient.onClose = () => {
      this.ui.setNetworkStatus({ wss: "OFFLINE" });
      this.controller.handleConnectionLoss();
    };

    this.wsClient.connect();
  }

  async _checkAllDiagnostics() {
    // 1. API EC2 Health
    try {
      const health = await this.apiClient.checkHealth();
      const online = Boolean(health && (health.estado === "En línea" || health.status === "online" || health.sistema));
      this.ui.setNetworkStatus({ api: online ? "ONLINE" : "OFFLINE" });
    } catch {
      this.ui.setNetworkStatus({ api: "OFFLINE" });
    }

    // 2. RDS Diagnostico (si falla o no hay acceso, muestra Sin verificar)
    try {
      const estado = await this.apiClient.checkRdsStatus();
      this.ui.setNetworkStatus({ rds: estado ? "Disponible" : "Sin verificar" });
    } catch {
      this.ui.setNetworkStatus({ rds: "Sin verificar" });
    }

    // 3. Servicio auxiliar IA
    await this._checkAiHealth();
  }

  async _checkAiHealth() {
    try {
      const aiHealth = await this.aiClient.checkHealth();
      const ok = Boolean(aiHealth && aiHealth.servicio === "voice-ai-interpreter");
      this.ui.setNetworkStatus({ ai: ok ? "ONLINE" : "OFFLINE" });
    } catch {
      this.ui.setNetworkStatus({ ai: "OFFLINE" });
    }
  }

  _startHealthPolling() {
    this.healthIntervalId = setInterval(() => {
      this._checkAllDiagnostics();
    }, CONFIG.NETWORK.POLLING_HEALTH_MS);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.__VOICE_APP__ = new VoiceIoTApp();
  window.__VOICE_APP__.init();
});
