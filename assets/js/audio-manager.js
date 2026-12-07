/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/audio-manager.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Captura explicita de microfono sobre HTTPS con getUserMedia y
 *              MediaRecorder, deteccion de MIME compatible (Android/iOS),
 *              limite estricto de 8 s y 2 MB, analizador de onda en tiempo real,
 *              deteccion de silencio y liberacion limpia de pistas.
 * ============================================================================
 */

import { CONFIG } from "./config.js";

export class AudioManager {
  constructor(options = {}) {
    this.maxDurationSec = options.maxDurationSec ?? CONFIG.AUDIO.MAX_DURATION_SEC;
    this.minDurationSec = options.minDurationSec ?? CONFIG.AUDIO.MIN_DURATION_SEC;
    this.maxSizeBytes = options.maxSizeBytes ?? CONFIG.AUDIO.MAX_SIZE_BYTES;
    this.silenceThreshold = options.silenceThreshold ?? CONFIG.AUDIO.SILENCE_RMS_THRESHOLD;

    // Callbacks
    this.onStateChange = options.onStateChange || null;
    this.onWaveformFrame = options.onWaveformFrame || null;
    this.onTick = options.onTick || null;
    this.onRecordingComplete = options.onRecordingComplete || null;
    this.onError = options.onError || null;

    // Estado interno
    this.isRecording = false;
    this.mediaStream = null;
    this.mediaRecorder = null;
    this.audioContext = null;
    this.analyser = null;
    this.chunks = [];
    this.mimeType = "";
    this.startTimeMs = 0;
    this.peakRms = 0;
    this.wasCancelled = false;

    // Auto-detencion por pausa de voz (manos libres para Modo Asistente tipo Alexa)
    this.autoStopEnabled = false;
    this.autoStopSpeechThreshold = 0.02;
    this.autoStopSilenceMs = 1350;
    this.autoStopNoSpeechTimeoutMs = 4500;
    this._hasDetectedSpeech = false;
    this._lastSpeechTimeMs = 0;

    this._rafId = null;
    this._tickIntervalId = null;
    this._autoStopTimerId = null;
  }

  static isSupported() {
    return (
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      typeof MediaRecorder !== "undefined"
    );
  }

  static pickSupportedMimeType() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    for (const candidate of CONFIG.AUDIO.PREFERRED_MIME_TYPES) {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    }
    return "";
  }

  async startRecording(options = {}) {
    if (this.isRecording) return false;

    if (!AudioManager.isSupported()) {
      const err = new Error("Tu navegador no soporta captura de microfono (getUserMedia/MediaRecorder) o requiere HTTPS.");
      this._emitError(err);
      throw err;
    }

    try {
      this.wasCancelled = false;
      this.chunks = [];
      this.peakRms = 0;
      this.autoStopEnabled = Boolean(options.autoStopOnSilence);
      this.autoStopSilenceMs = options.silenceMs ?? 1350;
      this.autoStopNoSpeechTimeoutMs = options.noSpeechTimeoutMs ?? 4500;
      this._hasDetectedSpeech = false;
      this._lastSpeechTimeMs = 0;

      // Solicitar microfono con cancelacion de eco y ruido
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      this.mimeType = AudioManager.pickSupportedMimeType();
      const recorderOptions = this.mimeType ? { mimeType: this.mimeType } : undefined;
      this.mediaRecorder = new MediaRecorder(this.mediaStream, recorderOptions);
      if (!this.mimeType && this.mediaRecorder.mimeType) {
        this.mimeType = this.mediaRecorder.mimeType;
      }

      this._setupWaveformAnalyser(this.mediaStream);

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      };

      this.mediaRecorder.onerror = (event) => {
        const msg = event?.error?.message || "Fallo en MediaRecorder al capturar audio.";
        this._cleanup();
        this._emitError(new Error(msg));
      };

      this.mediaRecorder.onstop = () => {
        this._finalizeRecording();
      };

      this.startTimeMs = performance.now();
      this.isRecording = true;
      this.mediaRecorder.start(200); // Segmentos cada 200 ms para estabilidad movil

      this._startTimers();
      this._emitState("RECORDING");
      return true;
    } catch (err) {
      this._cleanup();
      const friendly = this._mapMediaError(err);
      this._emitError(friendly);
      throw friendly;
    }
  }

  stopRecording() {
    if (!this.isRecording || !this.mediaRecorder) return;
    this.wasCancelled = false;
    if (this.mediaRecorder.state !== "inactive") {
      this.mediaRecorder.stop();
    }
  }

  cancelRecording() {
    if (!this.isRecording) {
      this._cleanup();
      this._emitState("IDLE");
      return;
    }
    this.wasCancelled = true;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      this.mediaRecorder.stop();
    } else {
      this._cleanup();
      this._emitState("CANCELLED");
    }
  }

  _finalizeRecording() {
    const durationSec = Number(((performance.now() - this.startTimeMs) / 1000).toFixed(2));
    const cancelled = this.wasCancelled;
    const peakRms = this.peakRms;
    const effectiveMime = (this.mimeType || "audio/webm").split(";")[0];
    const blob = new Blob(this.chunks, { type: effectiveMime });

    // Liberar microfono y recursos de inmediato
    this._cleanup();

    if (cancelled) {
      this._emitState("CANCELLED");
      return;
    }

    if (durationSec < this.minDurationSec) {
      this._emitState("IDLE");
      this._emitError(new Error(`Grabacion demasiado corta (${durationSec} s). Habla con claridad al menos 0.5 s.`));
      return;
    }

    if (blob.size === 0) {
      this._emitState("IDLE");
      this._emitError(new Error("El audio capturado esta vacio. Verifica el microfono seleccionado."));
      return;
    }

    if (blob.size > this.maxSizeBytes) {
      this._emitState("IDLE");
      this._emitError(new Error(`El audio (${(blob.size / (1024 * 1024)).toFixed(2)} MB) excede el limite de 2 MB.`));
      return;
    }

    // Comprobacion de silencio en cliente (cuando el analizador estuvo activo)
    if (peakRms > 0 && peakRms < this.silenceThreshold) {
      this._emitState("IDLE");
      this._emitError(new Error("Silencio detectado: no se registro nivel de voz suficiente. Acercate al microfono."));
      return;
    }

    const ext = effectiveMime.includes("mp4") ? "m4a" : (effectiveMime.includes("ogg") ? "ogg" : "webm");
    this._emitState("COMPLETED");

    if (typeof this.onRecordingComplete === "function") {
      this.onRecordingComplete({
        blob,
        mimeType: effectiveMime,
        filename: `comando-voz.${ext}`,
        durationSec,
        sizeBytes: blob.size,
        peakRms: Number(peakRms.toFixed(4))
      });
    }
  }

  _setupWaveformAnalyser(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);

      const buffer = new Uint8Array(this.analyser.fftSize);
      const drawLoop = () => {
        if (!this.isRecording || !this.analyser) return;
        this.analyser.getByteTimeDomainData(buffer);

        // Calcular RMS instantaneo para deteccion de silencio
        let sumSq = 0;
        for (let i = 0; i < buffer.length; i++) {
          const centered = (buffer[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / buffer.length);
        if (rms > this.peakRms) {
          this.peakRms = rms;
        }

        // Deteccion automatica de fin de frase en modo manos libres (tipo Alexa)
        if (this.autoStopEnabled && this.isRecording) {
          const now = performance.now();
          const elapsed = now - this.startTimeMs;
          if (rms >= this.autoStopSpeechThreshold) {
            this._hasDetectedSpeech = true;
            this._lastSpeechTimeMs = now;
          } else if (this._hasDetectedSpeech && (now - this._lastSpeechTimeMs) >= this.autoStopSilenceMs) {
            this.stopRecording();
            return;
          } else if (!this._hasDetectedSpeech && elapsed >= this.autoStopNoSpeechTimeoutMs) {
            this.stopRecording();
            return;
          }
        }

        if (typeof this.onWaveformFrame === "function") {
          this.onWaveformFrame(buffer, rms);
        }
        this._rafId = requestAnimationFrame(drawLoop);
      };
      this._rafId = requestAnimationFrame(drawLoop);
    } catch {
      // Continuar grabacion aunque Web Audio API no este disponible
    }
  }

  _startTimers() {
    this._tickIntervalId = setInterval(() => {
      const elapsedSec = (performance.now() - this.startTimeMs) / 1000;
      if (typeof this.onTick === "function") {
        this.onTick(Math.min(this.maxDurationSec, elapsedSec), this.maxDurationSec);
      }
    }, 100);

    this._autoStopTimerId = setTimeout(() => {
      if (this.isRecording) {
        this.stopRecording();
      }
    }, this.maxDurationSec * 1000);
  }

  _cleanup() {
    this.isRecording = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (this._tickIntervalId) clearInterval(this._tickIntervalId);
    if (this._autoStopTimerId) clearTimeout(this._autoStopTimerId);
    this._rafId = null;
    this._tickIntervalId = null;
    this._autoStopTimerId = null;

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try { track.stop(); } catch { /* noop */ }
      }
      this.mediaStream = null;
    }

    if (this.audioContext) {
      try { this.audioContext.close(); } catch { /* noop */ }
      this.audioContext = null;
      this.analyser = null;
    }
    this.mediaRecorder = null;
    this.chunks = [];
  }

  _mapMediaError(err) {
    const name = err?.name || "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return new Error("Permiso de microfono denegado. Habilitalo en el icono de candado del navegador.");
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return new Error("No se encontro ningun microfono conectado en este dispositivo.");
    }
    if (name === "NotReadableError") {
      return new Error("El microfono esta ocupado por otra aplicacion.");
    }
    return err instanceof Error ? err : new Error(String(err));
  }

  _emitState(state) {
    if (typeof this.onStateChange === "function") {
      this.onStateChange(state);
    }
  }

  _emitError(error) {
    if (typeof this.onError === "function") {
      this.onError(error);
    }
  }
}
