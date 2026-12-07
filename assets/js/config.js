/**
 * ============================================================================
 * PROYECTO: IA PARA IoT — CONTROL POR VOZ MULTIMODAL (PRACTICA 5.3)
 * ARCHIVO: assets/js/config.js
 * AUTOR: Emanuel Gonzalez Mayorga · 2026
 * DESCRIPCION: Contratos reales de las 21 APIs en AWS EC2, catalogo real de
 *              11 comandos en Amazon RDS, configuracion del servicio auxiliar
 *              de IA (POST /voice/interpret) y limites de audio/seguridad.
 * ============================================================================
 */

export const CONFIG = {
  // --- 1. CONTRATOS REALES DE RED (AWS EC2 V2 — SIN MODIFICAR LAS 21 APIS) ---
  NETWORK: {
    API_BASE_URL: "https://vehiculo-iot-excavadora.duckdns.org",
    WS_URL: "wss://vehiculo-iot-excavadora.duckdns.org/ws/vehiculos/1",
    SWAGGER_DOCS: "https://vehiculo-iot-excavadora.duckdns.org/docs",
    // Servicio auxiliar FastAPI independiente (local por defecto en dev o proxy HTTPS en EC2)
    VOICE_AI_DEFAULT_URL: "https://vehiculo-iot-excavadora.duckdns.org/ai-voice",
    VOICE_AI_LOCAL_URL: "http://127.0.0.1:8001",
    ORIGEN_TRANSMISION: "APP-IA-VOZ-IOT",
    TIMEOUT_MS: 8000,
    AI_TIMEOUT_MS: 22000,
    POLLING_HEALTH_MS: 15000,
    WS_RECONNECT_MAX: 6,
    WS_RECONNECT_BASE_DELAY_MS: 2000
  },

  // --- 2. VEHICULO OBJETIVO ---
  VEHICLE: {
    DEFAULT_ID: 1,
    NAME: "Excavadora IoT #1 (Control por Voz IA)"
  },

  // --- 3. ENDPOINTS REALES VERIFICADOS (21 APIS FASTAPI + 1 AUXILIAR VOZ) ---
  ENDPOINTS: {
    HEALTH: "/",
    ESTADO: (id = 1) => `/vehiculos/${id}/estado`,
    COMANDOS: (id = 1) => `/vehiculos/${id}/comandos`,
    MOVIMIENTO: (id = 1) => `/vehiculos/${id}/movimiento`,
    AUTH_LOGIN: "/auth/login",
    AUTH_ME: "/auth/me",
    // Unico endpoint auxiliar de interpretacion IA (solo propone, nunca ejecuta)
    VOICE_INTERPRET: "/voice/interpret",
    VOICE_HEALTH: "/health"
  },

  // --- 4. CATALOGO REAL VERIFICADO EN AMAZON RDS (11 COMANDOS) ---
  CATALOGO: {
    AVANZAR: { id: 1, codigo: 1, nombre: "AVANZAR", categoria: "ORUGAS", desc: "Mover orugas adelante", ejemplos: "avanza, adelante, marcha adelante" },
    RETROCEDER: { id: 2, codigo: 2, nombre: "RETROCEDER", categoria: "ORUGAS", desc: "Mover orugas atras", ejemplos: "retrocede, atras, reversa" },
    GIRAR_IZQUIERDA: { id: 3, codigo: 3, nombre: "GIRAR_IZQUIERDA", categoria: "ORUGAS", desc: "Giro orugas izquierda", ejemplos: "gira a la izquierda, dobla izquierda" },
    GIRAR_DERECHA: { id: 4, codigo: 4, nombre: "GIRAR_DERECHA", categoria: "ORUGAS", desc: "Giro orugas derecha", ejemplos: "gira a la derecha, dobla derecha" },
    SUBIR_BRAZO: { id: 5, codigo: 5, nombre: "SUBIR_BRAZO", categoria: "BRAZO", desc: "Elevar brazo / pluma", ejemplos: "sube el brazo, levanta la pluma" },
    BAJAR_BRAZO: { id: 6, codigo: 6, nombre: "BAJAR_BRAZO", categoria: "BRAZO", desc: "Descender brazo / pluma", ejemplos: "baja el brazo, desciende la pluma" },
    GIRAR_CARRO_IZQ: { id: 7, codigo: 7, nombre: "GIRAR_CARRO_IZQ", categoria: "CABINA", desc: "Rotar cabina izquierda", ejemplos: "gira el carro a la izquierda, cabina izquierda" },
    GIRAR_CARRO_DER: { id: 8, codigo: 8, nombre: "GIRAR_CARRO_DER", categoria: "CABINA", desc: "Rotar cabina derecha", ejemplos: "gira el carro a la derecha, cabina derecha" },
    DETENER: { id: 9, codigo: 9, nombre: "DETENER", categoria: "SEGURIDAD", desc: "Parada prioritaria (STOP)", ejemplos: "detener, alto, para, stop" },
    LUCES: { id: 25, codigo: 10, nombre: "LUCES", categoria: "AUXILIAR", desc: "Alternar faros LED", ejemplos: "prende luces, apaga faros" },
    SONIDO: { id: 26, codigo: 11, nombre: "SONIDO", categoria: "AUXILIAR", desc: "Activar claxon / bocina", ejemplos: "suena el claxon, bocina" }
  },

  // --- 5. LIMITES DE AUDIO Y SEGURIDAD OPERATIVA ---
  AUDIO: {
    MAX_DURATION_SEC: 8,
    MIN_DURATION_SEC: 0.4,
    MAX_SIZE_BYTES: 2 * 1024 * 1024, // 2 MB
    SILENCE_RMS_THRESHOLD: 0.008,
    PREFERRED_MIME_TYPES: [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg"
    ]
  },

  SAFETY: {
    PROPOSAL_TTL_MS: 15000, // Vigencia maxima de una propuesta antes de expirar
    MIN_SIMULATED_MS: 300,
    MAX_SIMULATED_MS: 5000,
    SEND_INTERVAL_MIN_MS: 300
  },

  // --- 6. ESTADOS INICIALES SEGUROS ---
  DEFAULTS: {
    ARMED: false,
    LOCAL_SIMULATION: true,
    AI_PROVIDER: "groq",
    WAKE_WORD: "Excavadora"
  }
};

export function findCatalogByCode(code) {
  const num = Number(code);
  return Object.values(CONFIG.CATALOGO).find((item) => item.codigo === num) || null;
}

export function findCatalogById(id) {
  const num = Number(id);
  return Object.values(CONFIG.CATALOGO).find((item) => item.id === num) || null;
}
