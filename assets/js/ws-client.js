/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/ws-client.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Cliente WebSocket (WSS) con reconexion exponencial limitada,
 *              filtrado por id_vehiculo y correlacion de comandos sin reenvio
 *              automatico tras reconectar.
 * ============================================================================
 */

import { CONFIG } from "./config.js";

export class WsClient {
  constructor(url = CONFIG.NETWORK.WS_URL, options = {}) {
    this.url = url;
    this.vehicleId = options.vehicleId ?? CONFIG.VEHICLE.DEFAULT_ID;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? CONFIG.NETWORK.WS_RECONNECT_MAX;
    this.baseDelayMs = options.baseDelayMs ?? CONFIG.NETWORK.WS_RECONNECT_BASE_DELAY_MS;

    this.socket = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.isManualClose = false;

    this.onOpen = options.onOpen || null;
    this.onMessage = options.onMessage || null;
    this.onError = options.onError || null;
    this.onClose = options.onClose || null;
  }

  connect() {
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.isManualClose = false;
    try {
      this.socket = new WebSocket(this.url);
    } catch (err) {
      if (typeof this.onError === "function") this.onError(err);
      this._scheduleReconnect();
      return;
    }

    this.socket.onopen = () => {
      this.reconnectAttempts = 0;
      if (typeof this.onOpen === "function") this.onOpen();
    };

    this.socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        // Filtrar estrictamente por vehiculo objetivo cuando el evento incluya id_vehiculo
        if (parsed && parsed.id_vehiculo != null && Number(parsed.id_vehiculo) !== Number(this.vehicleId)) {
          return;
        }
        if (typeof this.onMessage === "function") {
          this.onMessage(parsed);
        }
      } catch {
        // Ignorar tramas no JSON
      }
    };

    this.socket.onerror = (err) => {
      if (typeof this.onError === "function") this.onError(err);
    };

    this.socket.onclose = (ev) => {
      if (typeof this.onClose === "function") this.onClose(ev);
      if (!this.isManualClose) {
        this._scheduleReconnect();
      }
    };
  }

  disconnect() {
    this.isManualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close(1000, "Desconexion manual");
      this.socket = null;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      return;
    }
    this.reconnectAttempts += 1;
    const delay = Math.min(30000, this.baseDelayMs * Math.pow(1.6, this.reconnectAttempts - 1));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}
