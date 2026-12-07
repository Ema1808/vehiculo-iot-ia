/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/ai-client.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Cliente Fetch para el servicio auxiliar FastAPI (POST /voice/interpret).
 *              Envia FormData autenticado, gestiona timeouts, latencia y errores
 *              (401, 413, 415, 429 cuota gratuita, 502/504). Nunca almacena ni
 *              expone claves de Gemini o Groq en el navegador.
 * ============================================================================
 */

import { CONFIG } from "./config.js";

export class AiVoiceClient {
  constructor(options = {}) {
    this.baseUrl = (options.baseUrl || CONFIG.NETWORK.VOICE_AI_DEFAULT_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? CONFIG.NETWORK.AI_TIMEOUT_MS;
    this.token = options.token || "";
  }

  setBaseUrl(url) {
    this.baseUrl = String(url || "").trim().replace(/\/+$/, "");
  }

  setToken(token) {
    this.token = String(token || "").trim();
  }

  async checkHealth() {
    if (!this.baseUrl) {
      throw new Error("URL del servicio auxiliar de IA no configurada.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${this.baseUrl}${CONFIG.ENDPOINTS.VOICE_HEALTH}`, {
        method: "GET",
        signal: controller.signal,
        headers: { Accept: "application/json" }
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  /**
   * Envia audio en FormData a POST /voice/interpret y retorna la propuesta JSON validada
   */
  async interpretAudio({ blob, filename, durationSec, provider = CONFIG.DEFAULTS.AI_PROVIDER }) {
    if (!this.baseUrl) {
      throw new Error("Configura la URL del servicio auxiliar FastAPI antes de interpretar voz.");
    }
    if (!this.token) {
      throw new Error("Ingresa el token de acceso del servicio auxiliar (VOICE_API_TOKEN) para autenticar.");
    }

    const formData = new FormData();
    formData.append("audio", blob, filename || "comando-voz.webm");
    formData.append("provider", provider);
    if (durationSec != null) {
      formData.append("duration_sec", String(durationSec));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const t0 = performance.now();

    try {
      const response = await fetch(`${this.baseUrl}${CONFIG.ENDPOINTS.VOICE_INTERPRET}`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/json"
        },
        body: formData
      });
      clearTimeout(timer);

      const clientLatencyMs = Math.round(performance.now() - t0);
      const isJson = (response.headers.get("content-type") || "").includes("application/json");
      const data = isJson ? await response.json() : await response.text();

      if (!response.ok) {
        const detail = (typeof data === "object" && data?.detail) ? data.detail : `HTTP ${response.status}`;
        if (response.status === 429) {
          throw new Error(`Cuota gratuita temporalmente agotada (429): ${detail}`);
        }
        if (response.status === 401) {
          throw new Error(`Autenticacion rechazada (401): ${detail}`);
        }
        if (response.status === 413) {
          throw new Error(`Limite de audio excedido (413): ${detail}`);
        }
        if (response.status === 415) {
          throw new Error(`Formato de audio no compatible (415): ${detail}`);
        }
        throw new Error(`Error del servicio IA (${response.status}): ${detail}`);
      }

      return {
        proposal: data,
        clientLatencyMs
      };
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === "AbortError") {
        throw new Error("Tiempo de espera agotado al consultar el servicio auxiliar de IA.");
      }
      throw err;
    }
  }
}
