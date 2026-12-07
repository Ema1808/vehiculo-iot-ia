/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/wake-word-manager.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Motor local de palabra de activacion ("Modo Asistente tipo Alexa")
 *              mediante Web Speech API (sin consumir cuota de Gemini/Groq mientras
 *              espera el llamado), tono sintetico de activacion, respuesta hablada
 *              (speechSynthesis) y deteccion de confirmacion/cancelacion por voz.
 * ============================================================================
 */

export class WakeWordManager {
  constructor(options = {}) {
    this.wakeWord = options.wakeWord || "excavadora";
    this.lang = options.lang || "es-MX";
    this.voiceFeedbackEnabled = options.voiceFeedbackEnabled ?? true;

    // Modos de escucha: "IDLE" | "WAKE" | "CONFIRM"
    this.mode = "IDLE";
    this.isEnabled = false;
    this.isPaused = false;
    this.recognition = null;
    this._restartTimer = null;

    // Callbacks
    this.onStateChange = options.onStateChange || null;
    this.onWakeDetected = options.onWakeDetected || null;
    this.onVoiceDecision = options.onVoiceDecision || null; // "CONFIRM" | "CANCEL" | "STOP"
    this.onHeardSnippet = options.onHeardSnippet || null;
    this.onError = options.onError || null;
  }

  static isSupported() {
    if (typeof window === "undefined") return false;
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  static normalizeText(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Comprueba si la frase escuchada contiene la palabra de activacion configurada
   */
  static matchesWakeWord(transcript, wakeWord) {
    const normTranscript = WakeWordManager.normalizeText(transcript);
    const normWake = WakeWordManager.normalizeText(wakeWord);
    if (!normTranscript || !normWake || normWake.length < 2) return false;

    // Coincidencia exacta de palabra o prefijo comun ("oye excavadora", "hola excavadora")
    const escaped = normWake.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
    return regex.test(normTranscript);
  }

  /**
   * Detecta decision de confirmacion, cancelacion o STOP por voz mientras hay propuesta vigente
   */
  static parseVoiceDecision(transcript) {
    const norm = WakeWordManager.normalizeText(transcript);
    if (!norm) return null;

    if (/\b(detener|alto|stop|parar|para|emergencia)\b/.test(norm)) {
      return "STOP";
    }
    if (/\b(cancelar|cancela|no|rechazar|descartar|olvida)\b/.test(norm)) {
      return "CANCEL";
    }
    if (/\b(confirmar|confirma|ejecutar|ejecuta|adelante|si confirmo|hazlo|autorizo)\b/.test(norm)) {
      return "CONFIRM";
    }
    return null;
  }

  setWakeWord(word) {
    const cleaned = String(word || "").trim();
    if (cleaned.length >= 2) {
      this.wakeWord = cleaned;
    }
  }

  setVoiceFeedback(enabled) {
    this.voiceFeedbackEnabled = Boolean(enabled);
  }

  start(mode = "WAKE") {
    if (!WakeWordManager.isSupported()) {
      const err = new Error("Tu navegador no soporta reconocimiento continuo de palabra de activacion (usa Chrome o Edge).");
      if (typeof this.onError === "function") this.onError(err);
      return false;
    }

    this.isEnabled = true;
    this.isPaused = false;
    this.mode = mode;
    this._startRecognitionInstance();
    this._emitState(mode);
    return true;
  }

  /**
   * Cambia entre esperar la palabra clave ("WAKE") o esperar confirmacion ("CONFIRM")
   */
  setListenMode(mode) {
    if (!this.isEnabled) return;
    this.mode = mode;
    if (!this.isPaused) {
      this._emitState(mode);
      if (!this.recognition) {
        this._startRecognitionInstance();
      }
    }
  }

  /**
   * Pausa temporalmente la escucha para liberar el microfono a MediaRecorder o TTS
   */
  pause() {
    this.isPaused = true;
    this._stopRecognitionInstance();
    if (this.isEnabled) {
      this._emitState("PAUSED");
    }
  }

  resume(mode = null) {
    if (!this.isEnabled) return;
    if (mode) this.mode = mode;
    this.isPaused = false;
    this._startRecognitionInstance();
    this._emitState(this.mode);
  }

  stop() {
    this.isEnabled = false;
    this.isPaused = false;
    this.mode = "IDLE";
    this._stopRecognitionInstance();
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* noop */ }
    }
    this._emitState("IDLE");
  }

  /**
   * Tono sintetico agradable de 2 notas estilo asistente de voz (sin archivos externos)
   */
  async playChime(type = "wake") {
    if (typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = type === "wake" ? [523.25, 783.99] : (type === "confirm" ? [659.25, 987.77] : [440, 330]);

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.15);
      });

      await new Promise((resolve) => setTimeout(resolve, 300));
      try { await ctx.close(); } catch { /* noop */ }
    } catch {
      // Continuar sin sonido si el navegador bloquea autoplay
    }
  }

  /**
   * Respuesta hablada corta del asistente (espera a terminar para no contaminar el microfono)
   */
  speak(text) {
    if (!this.voiceFeedbackEnabled || typeof window === "undefined" || !window.speechSynthesis) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = this.lang;
        utter.rate = 1.1;
        utter.pitch = 1.0;

        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          setTimeout(resolve, 180);
        };

        utter.onend = done;
        utter.onerror = done;
        // Respaldo de seguridad por si algun navegador movil no dispara onend
        setTimeout(done, 3200);
        window.speechSynthesis.speak(utter);
      } catch {
        resolve();
      }
    });
  }

  _startRecognitionInstance() {
    this._stopRecognitionInstance();
    if (!this.isEnabled || this.isPaused || !WakeWordManager.isSupported()) return;

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (!this.isEnabled || this.isPaused) return;

      let latestTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        latestTranscript += " " + (event.results[i][0]?.transcript || "");
      }
      latestTranscript = latestTranscript.trim();
      if (!latestTranscript) return;

      if (typeof this.onHeardSnippet === "function") {
        this.onHeardSnippet(latestTranscript, this.mode);
      }

      if (this.mode === "WAKE") {
        if (WakeWordManager.matchesWakeWord(latestTranscript, this.wakeWord)) {
          this.pause();
          if (typeof this.onWakeDetected === "function") {
            this.onWakeDetected(latestTranscript);
          }
        }
      } else if (this.mode === "CONFIRM") {
        const decision = WakeWordManager.parseVoiceDecision(latestTranscript);
        if (decision) {
          this.pause();
          if (typeof this.onVoiceDecision === "function") {
            this.onVoiceDecision(decision, latestTranscript);
          }
        }
      }
    };

    rec.onerror = (event) => {
      const code = event?.error || "";
      if (code === "no-speech" || code === "aborted") {
        return; // Normal en escucha continua
      }
      if (code === "not-allowed" || code === "service-not-allowed") {
        this.stop();
        if (typeof this.onError === "function") {
          this.onError(new Error("Permiso de microfono denegado para el Modo Asistente."));
        }
      }
    };

    rec.onend = () => {
      this.recognition = null;
      // Reiniciar automaticamente en escucha continua si sigue activo y no pausado
      if (this.isEnabled && !this.isPaused) {
        this._restartTimer = setTimeout(() => {
          this._startRecognitionInstance();
        }, 250);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch {
      // Si el motor ya estaba iniciando, reintentar suavemente
      this._restartTimer = setTimeout(() => this._startRecognitionInstance(), 400);
    }
  }

  _stopRecognitionInstance() {
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
    if (this.recognition) {
      const old = this.recognition;
      this.recognition = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      try { old.abort(); } catch { /* noop */ }
    }
  }

  _emitState(state) {
    if (typeof this.onStateChange === "function") {
      this.onStateChange(state);
    }
  }
}
