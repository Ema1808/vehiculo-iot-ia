# IA para IoT — Control por Voz Multimodal (Práctica 5.3)

**Autor:** Emanuel González Mayorga · 2026  
**Vehículo objetivo:** Excavadora IoT (`id_vehiculo = 1`) · **Hardware desconectado**  
**Arquitectura:** Frontend independiente en HTML5, CSS3, Bootstrap 5 y JavaScript ES6+ + Servicio auxiliar independiente Python/FastAPI (`POST /voice/interpret`) con adaptadores intercambiables **Google Gemini** y **Groq**.

> **Principio rector de seguridad:** La IA **únicamente propone** comandos validados contra el catálogo real de Amazon RDS (`ejecutado = false`). **Nunca** ejecuta movimientos, **nunca** genera rutas ni modifica las 21 APIs existentes, `CONTROL` (4.1), visión (5.1), sensores (5.2) ni Amazon RDS.

---

## 1. Arquitectura y Flujo Operativo

```text
[Micrófono HTTPS (máx. 8 s / 2 MB)]
        │ (FormData + Bearer VOICE_API_TOKEN)
        ▼
[Servicio Auxiliar FastAPI: POST /voice/interpret]
   ├── Validación de auth, rate limit, MIME, tamaño (≤ 2 MB) y duración (≤ 8 s)
   ├── Adaptador seleccionable (SOLID - DIP/OCP):
   │     ├── GeminiVoiceProvider (google-genai · Part.from_bytes · application/json)
   │     └── GroqVoiceProvider   (groq · Whisper -> Chat Completions json_object)
   └── Barrera determinista (Pydantic estricto + filtro de negaciones/ambigüedad/múltiples/silencio)
        │ (JSON validado: valido, transcripcion, codigo, id_comando, duracion_ms, ejecutado: false)
        ▼
[Frontend ES6+ · VoiceCommandController]
   ├── 1. Transcripción literal (textContent)
   ├── 2. Propuesta JSON legible (vigencia 15 s)
   ├── 3. Confirmación explícita del operador [Confirmar / Cancelar]
   │      (Modo Simulación Local predeterminado; STOP directo sin IA siempre disponible)
   ▼ (Solo si modo = AWS Real, ARMADO y confirmado)
[21 APIs Existentes en AWS EC2: POST /vehiculos/1/movimiento]
   ├── 4. Aceptación HTTP REST (200 OK) + Persistencia en Amazon RDS
   └── 5. Difusión WSS (wss://vehiculo-iot-excavadora.duckdns.org/ws/vehiculos/1)
          verificada simultáneamente en navegador y cliente externo (Postman / Thunder Client)
```

---

## 2. Árbol de Archivos

```text
vehiculo-iot-ia/
├── index.html                           # Interfaz móvil accesible y escritorio (Bootstrap 5)
├── package.json                         # Script de pruebas unitarias frontend (Node ES6+)
├── vercel.json                          # Cabeceras de seguridad y Permissions-Policy (micrófono)
├── .gitignore                           # Excluye .env, .venv y artefactos locales
├── README.md                            # Documentación integral, tutoriales y seguridad
├── assets/
│   ├── favicon.svg                      # Icono vectorial del sistema de voz IoT
│   ├── css/
│   │   └── style.css                    # Estilos glassmorphism, onda de audio y modo móvil
│   └── js/
│       ├── config.js                    # Contratos reales AWS EC2 V2 y catálogo de 11 comandos RDS
│       ├── audio-manager.js             # getUserMedia, MediaRecorder, onda Canvas, 8 s / 2 MB, silencio
│       ├── ai-client.js                 # Cliente Fetch FormData para POST /voice/interpret + 429
│       ├── api-client.js                # Cliente REST de las 21 APIs (GET consulta, POST movimiento)
│       ├── ws-client.js                 # Cliente WSS con reconexión exponencial limitada y filtro
│       ├── command-controller.js        # Máquina de estados segura (propone -> confirma -> envía)
│       ├── ui.js                        # Renderizado seguro exclusivo con textContent y consola
│       └── app.js                       # Orquestador principal y atajos de teclado
├── tests/
│   ├── voice-controller.test.js         # 11 pruebas unitarias frontend (contrato, confirmación, STOP)
│   └── run-node.js                      # Ejecutor Node.js de pruebas frontend
├── backend-voice/
│   ├── requirements.txt                 # Dependencias FastAPI, Pydantic, google-genai, groq, pytest
│   ├── .env.example                     # Plantilla de variables sin valores reales
│   ├── app/
│   │   ├── config.py                    # Lectura de .env, CORS, modelos y límites de seguridad
│   │   ├── schemas.py                   # Modelos Pydantic v2 estrictos y catálogo real RDS (1..11)
│   │   ├── safety_validator.py          # Prompt maestro y barrera determinista anti-ambigüedad
│   │   ├── security.py                  # Auth Bearer/X-Voice-Token, rate limit por IP y MIME/tamaño
│   │   ├── main.py                      # FastAPI con GET /health y POST /voice/interpret
│   │   └── providers/
│   │       ├── base.py                  # Interfaz abstracta VoiceAIProvider y excepciones (429)
│   │       ├── gemini_provider.py       # Adaptador oficial google-genai (Part.from_bytes)
│   │       ├── groq_provider.py         # Adaptador oficial groq (Whisper + Chat JSON)
│   │       └── factory.py               # Fábrica de proveedores seleccionables
│   └── tests/
│       └── test_voice_service.py        # 18 pruebas unitarias Python (Pydantic, reglas, HTTP 401/413/415/429)
└── docs/
    ├── nginx-ai-voice-snippet.conf      # Bloque Nginx HTTPS (/ai-voice/) para AWS EC2
    └── voice-ai.service                 # Unidad systemd para ejecutar el servicio auxiliar en EC2
```

---

## 3. Contratos Reales Verificados (AWS EC2 V2 + Amazon RDS)

| Elemento | Contrato real |
| :--- | :--- |
| `API_BASE_URL` | `https://vehiculo-iot-excavadora.duckdns.org` |
| `WS_URL` | `wss://vehiculo-iot-excavadora.duckdns.org/ws/vehiculos/1` |
| `SWAGGER_URL` | `https://vehiculo-iot-excavadora.duckdns.org/docs` |
| `VEHICLE_ID` | `1` (`Excavadora IoT`) |
| Salud API (`GET`) | `GET /` $\rightarrow$ `{"sistema": "...", "estado": "En línea", ...}` |
| Diagnóstico RDS (`GET`) | `GET /vehiculos/1/estado` (si falla muestra `Sin verificar`) |
| Catálogo (`GET`) | `GET /vehiculos/1/comandos` |
| Envío de movimiento (`POST`) | `POST /vehiculos/1/movimiento` con `{"id_comando": <int>, "origen": "APP-IA-VOZ-IOT"}` |
| Eventos WSS | `CONEXION_ESTABLECIDA` y `MOVIMIENTO_INDIVIDUAL` |

---

## 4. Tabla de Frases, Sinónimos y Códigos Reales de Amazon RDS

| Código IA | `id_comando` RDS | Comando Real | Frases / Sinónimos aceptados | Duración simulada |
| :---: | :---: | :--- | :--- | :--- |
| **1** | 1 | `AVANZAR` | "avanza", "adelante", "marcha adelante 2 segundos" | 300–5000 ms (def. 1500) |
| **2** | 2 | `RETROCEDER` | "retrocede", "atrás", "reversa" | 300–5000 ms (def. 1500) |
| **3** | 3 | `GIRAR_IZQUIERDA` | "gira a la izquierda", "dobla izquierda" | 300–5000 ms (def. 1000) |
| **4** | 4 | `GIRAR_DERECHA` | "gira a la derecha", "dobla derecha" | 300–5000 ms (def. 1000) |
| **5** | 5 | `SUBIR_BRAZO` | "sube el brazo", "eleva la pluma" | 300–5000 ms (def. 1000) |
| **6** | 6 | `BAJAR_BRAZO` | "baja el brazo", "desciende la pluma" | 300–5000 ms (def. 1000) |
| **7** | 7 | `GIRAR_CARRO_IZQ` | "gira el carro a la izquierda", "cabina izquierda" | 300–5000 ms (def. 1000) |
| **8** | 8 | `GIRAR_CARRO_DER` | "gira el carro a la derecha", "cabina derecha" | 300–5000 ms (def. 1000) |
| **9** | 9 | `DETENER` | "detener", "alto", "para", "stop" (y botón STOP directo sin IA) | 0 ms |
| **10** | 25 | `LUCES` | "prende luces", "enciende faros", "apaga luces" | 0 ms |
| **11** | 26 | `SONIDO` | "suena la bocina", "toca el claxon", "pito" | 300–5000 ms (def. 500) |

**Casos rechazados automáticamente (`valido: false`):** silencio, negaciones ("no avances", "sin subir el brazo"), ambigüedad ("muévete", "haz algo"), órdenes múltiples ("avanza y gira", "sube el brazo y prende luces") y códigos desconocidos.

---

## 5. Tutorial Paso a Paso: APIs Gratuitas (Gemini y Groq) y Ejecución Local

> **Importante sobre cuotas:** Tanto Google AI Studio como Groq Console ofrecen niveles gratuitos sin necesidad de activar facturación, sujetos a límites vigentes por minuto y por día (*rate limits*). El servicio auxiliar captura HTTP `429` y permite alternar entre Gemini y Groq sin activar cuentas de pago.

### 5.1 Obtener clave gratuita de Google Gemini (AI Studio)
1. Ingresa a [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey) con tu cuenta de Google.
2. Haz clic en **Create API key** en un proyecto sin facturación (*Free Tier*).
3. Copia la clave generada (`AIza...`) y guárdala exclusivamente en `backend-voice/.env` bajo `GEMINI_API_KEY`.
4. Modelo predeterminado configurable: `GEMINI_MODEL=gemini-2.5-flash` (SDK oficial `google-genai`).

### 5.2 Obtener clave gratuita de Groq Console
1. Ingresa a [https://console.groq.com/keys](https://console.groq.com/keys) e inicia sesión en el plan gratuito.
2. Haz clic en **Create API Key**, asigna un nombre (ej. `vehiculo-iot-53`) y copia la clave (`gsk_...`).
3. Guárdala exclusivamente en `backend-voice/.env` bajo `GROQ_API_KEY`.
4. Modelos predeterminados configurables: `GROQ_WHISPER_MODEL=whisper-large-v3-turbo` y `GROQ_CHAT_MODEL=llama-3.3-70b-versatile` (SDK oficial `groq`).

### 5.3 Instalación, `.env` y ejecución local del servicio auxiliar
```powershell
cd backend-voice
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Edita .env con VOICE_API_TOKEN, GEMINI_API_KEY y/o GROQ_API_KEY
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

### 5.4 Pruebas en Swagger (`/docs`)
1. Abre `http://127.0.0.1:8001/docs`.
2. Prueba `GET /health` para comprobar que `solo_propuesta: true`, `almacena_audio: false` y qué proveedores están configurados.
3. En `POST /voice/interpret`:
   - Sube un clip de audio corto (`.webm`, `.wav`, `.mp3` o `.m4a`, $\le 2\text{ MB}$).
   - Selecciona `provider`: `gemini` o `groq`.
   - Agrega el header `Authorization: Bearer <tu_VOICE_API_TOKEN>` (o `X-Voice-Token`).
   - Verifica la respuesta JSON estricta (`valido`, `transcripcion`, `codigo`, `id_comando`, `duracion_ms`, `ejecutado: false`).

---

## 6. Pruebas Unitarias y Funcionales

### 6.1 Pruebas unitarias automatizadas
```powershell
# 1. Frontend ES6+ (11 pruebas)
node tests/run-node.js

# 2. Backend FastAPI + Pydantic + Seguridad (18 pruebas)
cd backend-voice
.\.venv\Scripts\python.exe -m unittest tests/test_voice_service.py -v
```

### 6.2 Pruebas funcionales REST + WSS (sin hardware)
1. Abre la app web bajo HTTPS (GitHub Pages o Vercel) y un cliente externo (**Postman** o **Thunder Client**) conectado a `wss://vehiculo-iot-excavadora.duckdns.org/ws/vehiculos/1`.
2. En la app, abre **Servicio Auxiliar FastAPI**, coloca la URL y tu `VOICE_API_TOKEN`, y comprueba `IA: ONLINE`.
3. Prueba primero en **Modo: Simulación Local** con casos de voz: sinónimos ("adelante", "reversa"), negaciones ("no avances"), órdenes compuestas ("avanza y prende luces"), frases ambiguas ("muévete") y silencio.
4. Cambia a **Modo: Enlace AWS Real**, pulsa **Armar**, dicta cada uno de los 11 comandos y confirma explícitamente cada propuesta. Verifica la secuencia separada: **Transcripción** $\rightarrow$ **Propuesta IA** $\rightarrow$ **Confirmación** $\rightarrow$ **HTTP 200 OK** $\rightarrow$ **Evento WSS recibido** tanto en el navegador como en Postman/Thunder Client.
5. Verifica el botón **DETENER DIRECTO (STOP SIN IA)** y comprueba que al ocultar la pestaña o desconectar WSS el sistema se desarma sin reenviar comandos al reconectar.

---

## 7. Despliegue HTTPS en AWS EC2 y Publicación en GitHub Pages

### 7.1 Servicio auxiliar en AWS EC2 detrás de Nginx HTTPS (sin tocar las 21 APIs)
1. Copia la carpeta `backend-voice/` a `/opt/vehiculo-iot-voice` en tu instancia EC2, crea su `.venv` y su `.env` con permisos `chmod 600 .env`.
2. Instala el servicio independiente usando [docs/voice-ai.service](docs/voice-ai.service) (escucha únicamente en `127.0.0.1:8001`).
3. Agrega el bloque `location /ai-voice/` de [docs/nginx-ai-voice-snippet.conf](docs/nginx-ai-voice-snippet.conf) dentro de tu `server { listen 443 ssl; ... }` existente en Nginx (`sudo nginx -t && sudo systemctl reload nginx`).
4. Verifica `https://vehiculo-iot-excavadora.duckdns.org/ai-voice/health`.

### 7.2 Publicación del frontend en GitHub Pages
1. Sube este repositorio a GitHub (`main`).
2. En **Settings → Pages → Build and deployment**, selecciona **Deploy from a branch (`main` / `/ (root)`)**.
3. Accede mediante HTTPS a `https://ema1808.github.io/vehiculo-iot-ia/` (asegúrate de incluir `https://ema1808.github.io` en `CORS_ORIGINS` del `.env` del servidor).

---

## 8. Compatibilidad Android / iOS
- **Android (Chrome):** `MediaRecorder` utiliza `audio/webm;codecs=opus` con soporte completo de `AnalyserNode` para onda de audio en vivo sobre HTTPS.
- **iOS (Safari 14.5+):** `AudioManager.pickSupportedMimeType()` selecciona automáticamente `audio/mp4` (AAC) cuando `audio/webm` no está soportado; el adaptador Groq asigna extensión `.m4a` y Gemini recibe `audio/mp4` en `Part.from_bytes`.
- En ambos sistemas el navegador exige **HTTPS** (o `localhost`) para `getUserMedia` y libera todas las pistas (`track.stop()`) inmediatamente al detener o cancelar.

---

## 9. Checklist de Seguridad
- [x] Comunicación exclusiva sobre **HTTPS** y **WSS** (proxy inverso Nginx en EC2).
- [x] CORS restringido a orígenes autorizados (GitHub Pages y pruebas locales).
- [x] Claves `GEMINI_API_KEY` y `GROQ_API_KEY` únicamente en `.env` del servidor (`.gitignore` protege `.env`; `.env.example` sin secretos).
- [x] Autenticación obligatoria (`Authorization: Bearer` / `X-Voice-Token`) y *rate limit* por IP en `POST /voice/interpret`.
- [x] Validación estricta de tamaño ($\le 2\text{ MB}$), duración ($\le 8\text{ s}$) y tipo MIME de audio; procesamiento 100 % en RAM sin almacenar archivos en disco.
- [x] Ningún acceso directo a MySQL/RDS desde el navegador; si falla el diagnóstico RDS se muestra `Sin verificar`.
- [x] Renderizado exclusivo con `textContent` para transcripciones, JSON y mensajes WSS (prevención XSS).
- [x] La IA solo propone (`ejecutado: false`); exige confirmación humana vigente (15 s), inicio desarmado en modo local, STOP directo sin IA y desarme ante fallo o pérdida de visibilidad.

---

## 10. Guía de Integración Multimodal Futura en `CONTROL` (4.1)
Gracias al principio de inversión de dependencias (SOLID) y a que todos los laboratorios (4.1, 5.1, 5.2 y 5.3) comparten el mismo contrato atómico `POST /vehiculos/{id}/movimiento`:
1. Reutilizar un único `ApiClient` y `WsClient` centrales en `CONTROL`.
2. Montar un **Bus de Entrada Multimodal** con selector exclusivo de modalidad activa (`MANUAL` | `VISION_5_1` | `SENSORES_5_2` | `VOZ_5_3`) donde solo una fuente puede emitir comandos a la vez.
3. Importar `AudioManager`, `AiVoiceClient` y `VoiceCommandController` sin duplicar el catálogo ni las llamadas REST: al confirmar una propuesta de voz, `CONTROL` delegará al mismo `ApiClient.enviarMovimiento()` y registrará `origen: "CONTROL-IA-VOZ"`.
4. Mantener siempre el botón global de **STOP prioritario** en `CONTROL` capaz de cancelar cualquier modalidad activa y enviar `DETENER` (ID 9) al instante.
