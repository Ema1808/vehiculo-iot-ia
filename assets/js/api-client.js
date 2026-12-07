/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/api-client.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Cliente HTTP REST para las 21 APIs existentes en AWS EC2.
 *              GET solo consulta; POST /vehiculos/{id}/movimiento envia
 *              comandos previamente validados contra el catalogo real de RDS.
 * ============================================================================
 */

import { CONFIG, findCatalogById } from "./config.js";

export class ApiClient {
  constructor(baseUrl = CONFIG.NETWORK.API_BASE_URL, defaultTimeout = CONFIG.NETWORK.TIMEOUT_MS) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.defaultTimeout = defaultTimeout;
  }

  async request(endpoint, options = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeout || this.defaultTimeout);

    let authHeaders = {};
    if (typeof sessionStorage !== "undefined") {
      const token = sessionStorage.getItem("iot_auth_token");
      if (token) {
        authHeaders = { Authorization: `Bearer ${token}` };
      }
    }

    const fetchConfig = {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...authHeaders,
        ...(options.headers || {})
      }
    };

    const t0 = performance.now();
    try {
      const response = await fetch(url, fetchConfig);
      clearTimeout(timeoutId);
      const latencyMs = Math.round(performance.now() - t0);

      const isJson = (response.headers.get("content-type") || "").includes("application/json");
      const data = isJson ? await response.json() : await response.text();

      if (!response.ok) {
        const detail = (typeof data === "object" && data?.detail)
          ? data.detail
          : `Error HTTP ${response.status}: ${response.statusText}`;
        throw new Error(detail);
      }

      return { data, status: response.status, latencyMs };
    } catch (error) {
      clearTimeout(timeoutId);
      if (error?.name === "AbortError") {
        throw new Error("Tiempo de espera agotado al conectar con AWS EC2.");
      }
      throw error;
    }
  }

  get(endpoint, options = {}) {
    return this.request(endpoint, { ...options, method: "GET" });
  }

  post(endpoint, body = {}, options = {}) {
    return this.request(endpoint, {
      ...options,
      method: "POST",
      body: JSON.stringify(body)
    });
  }

  async checkHealth() {
    const res = await this.get(CONFIG.ENDPOINTS.HEALTH);
    return res.data;
  }

  async checkRdsStatus(vehicleId = CONFIG.VEHICLE.DEFAULT_ID) {
    const res = await this.get(CONFIG.ENDPOINTS.ESTADO(vehicleId));
    return res.data;
  }

  async getComandos(vehicleId = CONFIG.VEHICLE.DEFAULT_ID) {
    const res = await this.get(CONFIG.ENDPOINTS.COMANDOS(vehicleId));
    return res.data;
  }

  async enviarMovimiento(idComando, origen = CONFIG.NETWORK.ORIGEN_TRANSMISION, vehicleId = CONFIG.VEHICLE.DEFAULT_ID) {
    const numId = Number(idComando);
    if (!findCatalogById(numId)) {
      throw new Error(`Comando bloqueado (ID ${idComando}): no existe en el catalogo real de Amazon RDS.`);
    }

    const payload = {
      id_comando: numId,
      origen: String(origen).substring(0, 30)
    };

    return await this.post(CONFIG.ENDPOINTS.MOVIMIENTO(vehicleId), payload);
  }
}
