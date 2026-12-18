#!/usr/bin/env node
/**
 * Genera los flujos de n8n (`n8n/*.json`) a partir de este archivo y de
 * `prompt-agente.md`. Edita aquí y ejecuta `npm run n8n:build`; las pruebas
 * comprueban que los JSON están al día.
 *
 * Los JSON no llevan claves ni ids de credenciales: al importarlos, n8n pide
 * elegir las credenciales de cada nodo (ver n8n/README.md).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// Nombres de las credenciales que se crean en n8n (ver n8n/README.md).
const CRED = {
  api: { httpHeaderAuth: { name: "ANAX Reservas API" } },
  webhook: { httpHeaderAuth: { name: "ANAX Reservas aviso" } },
  whatsapp: { whatsAppApi: { name: "WhatsApp account" } },
  whatsappTrigger: { whatsAppTriggerApi: { name: "WhatsApp OAuth account" } },
  groq: { groqApi: { name: "Groq account" } },
  redis: { redis: { name: "Redis account" } },
};

const cfg = (field) => `$('Config').first().json.${field}`;
const msg = (field) => `$('Datos del mensaje').first().json.${field}`;
const API = `{{ ${cfg("apiBase")} }}`;

/** Ids estables: el mismo nodo conserva su id entre generaciones. */
function nodeId(workflow, name) {
  let h = 0x811c9dc5;
  for (const c of `${workflow}/${name}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const hex = (n) => n.toString(16).padStart(8, "0");
  const a = hex(h);
  const b = hex(Math.imul(h ^ 0x9e3779b9, 0x85ebca6b) >>> 0);
  const c = hex(Math.imul(h ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0);
  const d = hex(Math.imul(h ^ 0x165667b1, 0x9e3779b1) >>> 0);
  return `${a}-${b.slice(0, 4)}-4${b.slice(5, 8)}-a${c.slice(1, 4)}-${c.slice(4)}${d}`;
}

function workflow(name, nodes, edges, extra = {}) {
  const connections = {};
  for (const [from, to, output = 0, type = "main"] of edges) {
    const byType = (connections[from] ??= {});
    const outputs = (byType[type] ??= []);
    while (outputs.length <= output) outputs.push([]);
    outputs[output].push({ node: to, type, index: 0 });
  }
  return {
    name,
    nodes: nodes.map((n) => ({ ...n, id: nodeId(name, n.name) })),
    pinData: {},
    connections,
    active: false,
    settings: { executionOrder: "v1", binaryMode: "separate" },
    tags: [],
    ...extra,
  };
}

const node = (name, type, typeVersion, position, parameters, more = {}) => ({
  parameters,
  type,
  typeVersion,
  position,
  name,
  ...more,
});

const set = (name, position, fields, include = false) =>
  node(name, "n8n-nodes-base.set", 3.4, position, {
    assignments: {
      assignments: fields.map(([field, value, type = "string"], i) => ({
        id: nodeId(name, `${field}${i}`),
        name: field,
        value,
        type,
      })),
    },
    ...(include ? { includeOtherFields: true } : {}),
    options: {},
  });

const condition = (name, position, leftValue, operation, rightValue = "") =>
  node(name, "n8n-nodes-base.if", 2.2, position, {
    conditions: {
      options: {
        caseSensitive: true,
        leftValue: "",
        typeValidation: "loose",
        version: 2,
      },
      conditions: [
        {
          id: nodeId(name, "c"),
          leftValue,
          rightValue,
          operator: operation,
        },
      ],
      combinator: "and",
    },
    options: {},
  });

const isTrue = { type: "boolean", operation: "true", singleValue: true };
const equals = { type: "string", operation: "equals" };
const exists = { type: "array", operation: "exists", singleValue: true };

/** Llamada a la API de ANAX Reservas. */
const api = (name, position, method, path, body, options = {}, more = {}) =>
  node(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    position,
    {
      ...(method === "GET" ? {} : { method }),
      url: `=${API}${path}`,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      ...(body
        ? {
            sendBody: true,
            specifyBody: "json",
            jsonBody: `={{ JSON.stringify(${body}) }}`,
          }
        : {}),
      options,
    },
    { credentials: CRED.api, ...more },
  );

const neverError = { response: { response: { neverError: true } } };
// Reintentos seguros: la API descarta los mensajes repetidos por su wamid.
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 };

const redis = (name, position, parameters) =>
  node(name, "n8n-nodes-base.redis", 1, position, parameters, {
    credentials: CRED.redis,
  });

/** Herramienta del agente: petición a la API con parámetros que rellena la IA. */
const tool = (name, position, description, method, path, body) =>
  node(
    name,
    "n8n-nodes-base.httpRequestTool",
    4.2,
    position,
    {
      toolDescription: description,
      ...(method === "GET" ? {} : { method }),
      url: `=${API}${path}`,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      ...(body
        ? {
            sendBody: true,
            specifyBody: "json",
            jsonBody: `={{ JSON.stringify(${body}) }}`,
          }
        : {}),
      // Los errores (409, 400…) llegan al agente para que sepa qué decir.
      options: neverError,
    },
    { credentials: CRED.api },
  );

const fromAI = (key, description, type = "string") => {
  if (/['"`]/.test(description))
    throw new Error(`Sin comillas: ${description}`);
  return `$fromAI('${key}', '${description}', '${type}')`;
};

const PHONE = msg("telefono");
const CODE = `{{ encodeURIComponent(${fromAI("codigo", "Localizador de la cita (RS-XXXXXX), de las citas próximas del cliente")}) }}`;

// ─── Flujo 1: agente de WhatsApp ────────────────────────────────────────────

const CONTEXT_CODE = `// Resume /negocio y /clientes para el prompt del agente.
const n = $('Negocio').first().json;
const c = $('Cliente').first().json;
const d = $('Datos del mensaje').first().json;
const cfg = $('Config').first().json;
const tz = n.zonaHoraria || 'Europe/Madrid';
const when = (iso, opts) => new Date(iso).toLocaleString('es-ES', { timeZone: tz, ...opts });
const ahora = when(n.ahora, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const equipo = Object.fromEntries((n.profesionales || []).map((p) => [p.id, p.nombre]));

const lineas = [];
lineas.push('### Negocio');
lineas.push('- Nombre: ' + n.nombre);
if (n.direccion) lineas.push('- Dirección: ' + n.direccion);
if (n.telefono) lineas.push('- Teléfono: ' + n.telefono);
lineas.push('- Se puede reservar con al menos ' + n.normas.antelacionMinimaHoras + ' h de antelación y hasta ' + n.normas.diasMaximosParaReservar + ' días vista.');
lineas.push('- Se puede cambiar o cancelar hasta ' + n.normas.cancelarOCambiarHastaHorasAntes + ' h antes de la cita.');
lineas.push('', '### Horario de apertura');
for (const h of n.horario) {
  lineas.push('- ' + h.dia + ': ' + (h.abierto ? h.tramos.map((t) => t.desde + '-' + t.hasta).join(' y ') : 'cerrado'));
}
const cierres = (n.bloqueos || []).filter((b) => !b.profesionalId);
if (cierres.length) {
  lineas.push('', '### Cierres próximos');
  for (const b of cierres) lineas.push('- Del ' + when(b.desde, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' al ' + when(b.hasta, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + (b.motivo ? ' (' + b.motivo + ')' : ''));
}
lineas.push('', '### Servicios');
for (const s of n.servicios) {
  const partes = ['id: ' + s.id, 'duración ' + s.duracionMin + ' min'];
  if (cfg.mostrarPrecios) partes.push('precio ' + s.precioEuros + ' €');
  if (s.profesionales.length) partes.push('con ' + s.profesionales.map((id) => equipo[id] + ' (id: ' + id + ')').join(', '));
  lineas.push('- ' + s.nombre + ' (' + partes.join('; ') + ')' + (s.descripcion ? ': ' + s.descripcion : ''));
}
lineas.push('', '### Cliente que escribe');
lineas.push('- Teléfono de WhatsApp: ' + d.telefono + ' (no se lo pidas)');
// La ficha se crea al registrar el primer mensaje con el nombre del perfil de
// WhatsApp: solo es un cliente conocido si ya ha tenido o tiene citas.
const conocido = c.clientes && c.clientes[0] && (c.visitasAnteriores > 0 || c.citasProximas.length > 0) ? c.clientes[0] : null;
lineas.push(conocido ? '- Cliente conocido: ' + conocido.nombre + ' (' + c.visitasAnteriores + ' visitas anteriores)' : '- Cliente nuevo. Nombre de su perfil de WhatsApp: ' + (d.nombre || 'desconocido') + ' (confírmalo antes de usarlo)');
if (c.citasProximas && c.citasProximas.length) {
  lineas.push('- Citas próximas:');
  for (const b of c.citasProximas) lineas.push('  - ' + b.codigo + ': ' + b.servicio + ', ' + b.texto + (b.profesional ? ' con ' + b.profesional : '') + ' (' + b.estado + ')');
} else {
  lineas.push('- No tiene citas próximas.');
}

return [{ json: {
  negocio: n.nombre,
  telefono: n.telefono || 'teléfono del negocio',
  ahora,
  reglaPrecios: cfg.mostrarPrecios
    ? 'puedes dar el precio de la lista si el cliente lo pregunta; nunca des presupuestos.'
    : 'nunca des precios ni presupuestos; indica que el equipo se los facilitará en la cita.',
  contexto: lineas.join('\\n'),
} }];`;

const OUTPUT_CODE = `// El agente responde {"response": "..."}. Saca el texto aunque venga con ruido.
const raw = $input.item.json.output ?? $input.item.json.text ?? '';
let response = null;

function firstJsonObject(str) {
  const start = str.indexOf('{');
  if (start === -1) return null;
  let depth = 0, inString = false, escape = false;
  for (let i = start; i < str.length; i++) {
    const ch = str[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\\\') { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return str.slice(start, i + 1);
  }
  return null;
}

try {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  response = parsed.response ?? parsed.output?.response ?? null;
} catch (e) {}

if (!response && typeof raw === 'string') {
  const first = firstJsonObject(raw);
  if (first) {
    try {
      const parsed = JSON.parse(first);
      response = parsed.response ?? parsed.output?.response ?? null;
    } catch (e) {}
  }
}

// Nunca se envía JSON roto al cliente.
if (!response) {
  const broken = typeof raw === 'string' && /["']response["']\\s*:/.test(raw);
  response = broken
    ? 'Disculpe, ¿puede repetírmelo? No le he entendido bien.'
    : String(raw).replace(/\`\`\`json|\`\`\`/g, '').trim();
}

return [{ json: { response: response.slice(0, 4000) } }];`;

const AUDIO_NAME_CODE = `// Pone extensión al audio descargado de WhatsApp para que Groq lo acepte.
const ext = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' };
return $input.all().map((item) => {
  const bin = item.binary.data;
  const tipo = (bin.mimeType || '').split(';')[0].trim();
  bin.fileName = 'audio.' + (ext[tipo] || 'ogg');
  return item;
});`;

const STATUS_CODE = `// Estados de WhatsApp (statuses) -> POST /salida/estado.
const map = { sent: 'enviado', delivered: 'entregado', read: 'leido', failed: 'error' };
return ($input.first().json.statuses || [])
  .filter((s) => map[s.status])
  .map((s) => ({ json: {
    whatsappId: s.id,
    estado: map[s.status],
    detalle: (s.errors || []).map((e) => e.code + ': ' + (e.error_data?.details || e.message || e.title)).join(' · ').slice(0, 300),
  } }));`;

const REPLY_ERROR_CODE = `// Ha fallado un paso de la respuesta: se avisa al equipo y se disculpa con el cliente.
const nodo = $prevNode.name;
const e = $input.first().json.error;
const detalle = String((e && (e.message || e.description)) || e || 'Error desconocido').slice(0, 300);
return [{ json: {
  nodo,
  detalle,
  // Si lo que falla es el propio envío por WhatsApp, no se intenta otro mensaje.
  disculpar: nodo !== 'Enviar por WhatsApp',
  disculpa: 'Disculpe, ahora mismo no puedo responderle. El equipo del negocio le contestará en breve.',
} }];`;

const FAILURE_CODE = `// Fallo no previsto (Error Trigger): resumen para el panel.
const { execution: ex = {}, workflow: wf = {} } = $input.first().json;
const texto = '[Fallo en n8n] ' + (wf.name || 'Flujo') + ', paso «' + (ex.lastNodeExecuted || '?') + '»: '
  + String(ex.error?.message || 'error desconocido').slice(0, 300) + (ex.url ? ' · ' + ex.url : '');
return [{ json: { texto: texto.slice(0, 1500) } }];`;

const MESSAGE_FIELDS = [
  ["telefono", "={{ $json.contacts[0].wa_id }}"],
  ["nombre", "={{ ($json.contacts[0].profile?.name || '').slice(0, 60) }}"],
  ["mensajeId", "={{ $json.messages[0].id }}"],
  ["tipo", "={{ $json.messages[0].type }}"],
  [
    "texto",
    `={{ (() => {
  const m = $json.messages[0];
  const labels = { audio: 'Audio', image: 'Imagen', video: 'Vídeo', document: 'Documento', sticker: 'Sticker', location: 'Ubicación', contacts: 'Contacto' };
  if (m.type === 'text') return m.text.body;
  if (m.type === 'button') return m.button.text;
  if (m.type === 'interactive') return m.interactive.button_reply?.title || m.interactive.list_reply?.title || '[Respuesta]';
  const caption = m[m.type]?.caption;
  return '[' + (labels[m.type] || m.type) + ']' + (caption ? ' ' + caption : '');
})().slice(0, 1500) }}`,
  ],
  ["audioId", "={{ $json.messages[0].audio?.id || '' }}"],
];

const prompt = readFileSync(join(here, "prompt-agente.md"), "utf8").trim();

const agentNodes = [
  node(
    "WhatsApp Trigger",
    "n8n-nodes-base.whatsAppTrigger",
    1,
    [0, 300],
    { updates: ["messages"], options: {} },
    {
      webhookId: nodeId("agente", "webhook"),
      credentials: CRED.whatsappTrigger,
    },
  ),
  set(
    "Config",
    [200, 300],
    [
      ["apiBase", "https://reservas.tu-negocio.es/api/v1"],
      ["phoneNumberId", "TU_PHONE_NUMBER_ID"],
      ["esperaSegundos", "15", "number"],
      ["mostrarPrecios", "false", "boolean"],
      // Modelos de Groq (plan gratuito): https://console.groq.com/docs/models
      ["modeloIA", "openai/gpt-oss-120b"],
      ["modeloAudio", "whisper-large-v3-turbo"],
      // Móvil del responsable: los fallos no previstos aparecen en el panel
      // como una conversación «Avisos de n8n». Vacío = no se avisa.
      ["telefonoAvisos", ""],
    ],
    true,
  ),
  condition("¿Es un mensaje?", [400, 300], "={{ $json.messages }}", exists),
  condition("¿Es un estado?", [600, 560], "={{ $json.statuses }}", exists),
  node("Estados de entrega", "n8n-nodes-base.code", 2, [800, 560], {
    jsCode: STATUS_CODE,
  }),
  api(
    "Registrar estado",
    [1000, 560],
    "POST",
    "/salida/estado",
    "{ whatsappId: $json.whatsappId, estado: $json.estado, detalle: $json.detalle || undefined }",
    neverError,
  ),
  set("Datos del mensaje", [600, 300], MESSAGE_FIELDS),
  condition("¿Es audio?", [800, 300], "={{ $json.tipo }}", equals, "audio"),
  node(
    "URL del audio",
    "n8n-nodes-base.whatsApp",
    1.1,
    [1000, 100],
    {
      resource: "media",
      operation: "mediaUrlGet",
      mediaGetId: `={{ ${msg("audioId")} }}`,
    },
    {
      webhookId: nodeId("agente", "media"),
      credentials: CRED.whatsapp,
    },
  ),
  node(
    "Descargar audio",
    "n8n-nodes-base.httpRequest",
    4.2,
    [1150, 100],
    {
      url: "={{ $json.url }}",
      authentication: "predefinedCredentialType",
      nodeCredentialType: "whatsAppApi",
      options: { response: { response: { responseFormat: "file" } } },
    },
    { credentials: CRED.whatsapp },
  ),
  // Groq decide el formato por la extensión: los audios de WhatsApp llegan sin ella.
  node("Nombre del audio", "n8n-nodes-base.code", 2, [1300, 100], {
    jsCode: AUDIO_NAME_CODE,
  }),
  node(
    "Transcribir",
    "n8n-nodes-base.httpRequest",
    4.2,
    [1450, 100],
    {
      method: "POST",
      url: "https://api.groq.com/openai/v1/audio/transcriptions",
      authentication: "predefinedCredentialType",
      nodeCredentialType: "groqApi",
      sendBody: true,
      contentType: "multipart-form-data",
      bodyParameters: {
        parameters: [
          {
            parameterType: "formBinaryData",
            name: "file",
            inputDataFieldName: "data",
          },
          { name: "model", value: `={{ ${cfg("modeloAudio")} }}` },
          { name: "language", value: "es" },
          { name: "response_format", value: "json" },
        ],
      },
      options: {},
    },
    { credentials: CRED.groq },
  ),
  set(
    "Texto del cliente",
    [1600, 300],
    [
      [
        "texto",
        `={{ ($json.text ? '🎤 ' + $json.text : ${msg("texto")}).slice(0, 1500) }}`,
      ],
    ],
  ),
  api(
    "Registrar mensaje del cliente",
    [1800, 300],
    "POST",
    "/mensajes",
    `{ telefono: ${PHONE}, nombre: ${msg("nombre")} || undefined, mensajes: [{ de: 'cliente', texto: $json.texto, id: ${msg("mensajeId")} }] }`,
    {},
    RETRY,
  ),
  // nuevos = 0: WhatsApp ha repetido el aviso de un mensaje ya registrado.
  condition(
    "¿Mensaje nuevo y sin persona?",
    [2000, 300],
    "={{ $json.nuevos > 0 && !$json.atendidaPorPersona }}",
    isTrue,
  ),
  redis("Acumular texto", [2200, 300], {
    operation: "push",
    list: `=anax:buffer:{{ ${PHONE} }}`,
    messageData: `={{ $('Texto del cliente').first().json.texto }}`,
    tail: true,
  }),
  redis("Marcar último mensaje", [2400, 300], {
    operation: "set",
    key: `=anax:ultimo:{{ ${PHONE} }}`,
    value: `={{ ${msg("mensajeId")} }}`,
    expire: true,
    ttl: 600,
  }),
  node(
    "Esperar más mensajes",
    "n8n-nodes-base.wait",
    1.1,
    [2600, 300],
    { amount: `={{ ${cfg("esperaSegundos")} }}` },
    { webhookId: nodeId("agente", "wait") },
  ),
  redis("Leer último", [2800, 300], {
    operation: "get",
    propertyName: "ultimo",
    key: `=anax:ultimo:{{ ${PHONE} }}`,
    keyType: "string",
    options: {},
  }),
  // Solo responde la ejecución del último mensaje: agrupa lo escrito seguido.
  condition(
    "¿Es el último?",
    [3000, 300],
    "={{ $json.ultimo }}",
    equals,
    `={{ ${msg("mensajeId")} }}`,
  ),
  redis("Leer mensajes acumulados", [3200, 300], {
    operation: "get",
    propertyName: "mensajes",
    key: `=anax:buffer:{{ ${PHONE} }}`,
    keyType: "list",
    options: {},
  }),
  redis("Vaciar acumulados", [3400, 300], {
    operation: "delete",
    key: `=anax:buffer:{{ ${PHONE} }}`,
  }),
  set(
    "Turno",
    [3600, 300],
    [
      [
        "mensaje",
        `={{ [].concat($('Leer mensajes acumulados').first().json.mensajes || []).join('\\n') || $('Texto del cliente').first().json.texto }}`,
      ],
    ],
  ),
  api(
    "Cliente",
    [3800, 300],
    "GET",
    `/clientes/{{ encodeURIComponent(${PHONE}) }}`,
  ),
  // Una persona puede haber tomado la conversación durante la espera.
  condition(
    "¿Sigue sin persona?",
    [4000, 300],
    "={{ !$json.conversacion?.atendidaPorPersona }}",
    isTrue,
  ),
  api("Negocio", [4200, 300], "GET", "/negocio"),
  node("Contexto", "n8n-nodes-base.code", 2, [4400, 300], {
    jsCode: CONTEXT_CODE,
  }),
  node("Agente", "@n8n/n8n-nodes-langchain.agent", 3.1, [4600, 300], {
    promptType: "define",
    text: "={{ $('Turno').first().json.mensaje }}",
    options: { systemMessage: `=${prompt}` },
  }),
  node(
    "Modelo",
    "@n8n/n8n-nodes-langchain.lmChatGroq",
    1,
    [4400, 620],
    { model: `={{ ${cfg("modeloIA")} }}`, options: { temperature: 0.3 } },
    { credentials: CRED.groq },
  ),
  node(
    "Memoria",
    "@n8n/n8n-nodes-langchain.memoryRedisChat",
    1.5,
    [4560, 620],
    {
      sessionIdType: "customKey",
      sessionKey: `=anax:chat:{{ ${PHONE} }}`,
      sessionTTL: 86400,
      contextWindowLength: 20,
    },
    { credentials: CRED.redis },
  ),
  tool(
    "consultar_disponibilidad",
    [4720, 620],
    "Consulta los huecos libres reales de un servicio. Devuelve, por día, las horas libres ('horas'), con qué profesional ('huecos') y, si no hay, el motivo. Úsala siempre antes de ofrecer o confirmar una hora.",
    "GET",
    `/disponibilidad?servicio={{ encodeURIComponent(${fromAI("servicio", "Id del servicio (de la lista de servicios)")}) }}&desde={{ ${fromAI("desde", "Primer día a consultar, AAAA-MM-DD")} }}&dias={{ ${fromAI("dias", "Número de días a consultar, de 1 a 31", "number")} }}`,
  ),
  tool(
    "reservar_cita",
    [4880, 620],
    "Crea la cita, solo después de que el cliente la haya confirmado. Devuelve el localizador ('codigo') y 'mensajeConfirmacion'. Si devuelve error 'conflicto', la hora se ha ocupado: consulta de nuevo la disponibilidad.",
    "POST",
    "/citas",
    `{ servicio: ${fromAI("servicio", "Id del servicio")}, fecha: ${fromAI("fecha", "Día de la cita, AAAA-MM-DD")}, hora: ${fromAI("hora", "Hora de inicio, HH:mm (24 h)")}, profesional: ${fromAI("profesional", "Id del profesional solo si el cliente lo ha pedido; vacío si no")} || undefined, nombre: ${fromAI("nombre", "Nombre completo de la persona que acude a la cita")}, nota: ${fromAI("nota", "Nota breve para el negocio (motivo, síntomas…); vacía si no hay")} || '', telefono: ${PHONE} }`,
  ),
  tool(
    "cambiar_cita",
    [5040, 620],
    "Cambia la fecha y hora de una cita próxima del cliente, solo después de que lo haya confirmado. Comprueba antes la disponibilidad.",
    "POST",
    `/citas/${CODE}/cambiar`,
    `{ telefono: ${PHONE}, fecha: ${fromAI("fecha", "Nuevo día, AAAA-MM-DD")}, hora: ${fromAI("hora", "Nueva hora, HH:mm (24 h)")} }`,
  ),
  tool(
    "cancelar_cita",
    [5200, 620],
    "Cancela una cita próxima del cliente, solo después de que lo haya confirmado.",
    "POST",
    `/citas/${CODE}/cancelar`,
    `{ telefono: ${PHONE} }`,
  ),
  tool(
    "pasar_a_persona",
    [5360, 620],
    "Avisa al equipo del negocio para que una persona continúe la conversación (urgencias, quejas, dudas que no puedes resolver o si el cliente lo pide). Después dile al cliente que el equipo le responderá en breve.",
    "POST",
    "/mensajes",
    `{ telefono: ${PHONE}, mensajes: [{ de: 'agente', texto: '[Aviso al equipo] ' + ${fromAI("motivo", "Motivo breve por el que necesita una persona")} }], escalar: true }`,
  ),
  node("Respuesta", "n8n-nodes-base.code", 2, [4900, 300], {
    jsCode: OUTPUT_CODE,
  }),
  node(
    "Enviar por WhatsApp",
    "n8n-nodes-base.whatsApp",
    1.1,
    [5100, 300],
    {
      operation: "send",
      phoneNumberId: `={{ ${cfg("phoneNumberId")} }}`,
      recipientPhoneNumber: `={{ ${PHONE} }}`,
      textBody: "={{ $json.response }}",
      additionalFields: {},
    },
    {
      webhookId: nodeId("agente", "send"),
      credentials: CRED.whatsapp,
    },
  ),
  api(
    "Registrar respuesta",
    [5300, 300],
    "POST",
    "/mensajes",
    `{ telefono: ${PHONE}, mensajes: [{ de: 'agente', texto: $('Respuesta').first().json.response.slice(0, 1500), id: $json.messages?.[0]?.id }] }`,
    {},
    RETRY,
  ),

  // ─── Errores (KAN-7) ───
  // Un paso de la respuesta falla: aviso en el panel y disculpa al cliente.
  node(
    "Error en la respuesta",
    "n8n-nodes-base.code",
    2,
    [4600, 900],
    { jsCode: REPLY_ERROR_CODE },
    { executeOnce: true },
  ),
  api(
    "Avisar al equipo",
    [4800, 900],
    "POST",
    "/mensajes",
    `{ telefono: ${PHONE}, mensajes: [{ de: 'agente', texto: '[Error del agente en «' + $json.nodo + '»] ' + $json.detalle }].concat($json.disculpar ? [{ de: 'agente', texto: $json.disculpa }] : []), escalar: true }`,
    neverError,
  ),
  condition(
    "¿Disculparse?",
    [5000, 900],
    "={{ $('Error en la respuesta').first().json.disculpar }}",
    isTrue,
  ),
  node(
    "Disculpa al cliente",
    "n8n-nodes-base.whatsApp",
    1.1,
    [5200, 900],
    {
      operation: "send",
      phoneNumberId: `={{ ${cfg("phoneNumberId")} }}`,
      recipientPhoneNumber: `={{ ${PHONE} }}`,
      textBody: "={{ $('Error en la respuesta').first().json.disculpa }}",
      additionalFields: {},
    },
    {
      webhookId: nodeId("agente", "sorry"),
      credentials: CRED.whatsapp,
      onError: "continueRegularOutput",
    },
  ),
  // Cualquier otro fallo del flujo: n8n ejecuta este Error Trigger (el flujo es
  // su propio flujo de errores) y se avisa en el panel si hay telefonoAvisos.
  node("Error Trigger", "n8n-nodes-base.errorTrigger", 1, [0, 820], {}),
  condition(
    "¿Es un fallo?",
    [800, 820],
    "={{ !!$json.execution && !!$('Config').first().json.telefonoAvisos }}",
    isTrue,
  ),
  node("Resumen del fallo", "n8n-nodes-base.code", 2, [1000, 820], {
    jsCode: FAILURE_CODE,
  }),
  api(
    "Avisar del fallo",
    [1200, 820],
    "POST",
    "/mensajes",
    "{ telefono: $('Config').first().json.telefonoAvisos, nombre: 'Avisos de n8n', mensajes: [{ de: 'agente', texto: $json.texto }], escalar: true }",
    neverError,
  ),
];

// Si falla el audio, se sigue con «[Audio]» y el agente pide que lo escriba.
export const AUDIO_STEPS = [
  "URL del audio",
  "Descargar audio",
  "Nombre del audio",
  "Transcribir",
];
// Pasos tras los que el cliente se quedaría sin respuesta si fallan.
export const REPLY_STEPS = [
  "Acumular texto",
  "Marcar último mensaje",
  "Leer último",
  "Leer mensajes acumulados",
  "Vaciar acumulados",
  "Cliente",
  "Negocio",
  "Contexto",
  "Agente",
  "Respuesta",
  "Enviar por WhatsApp",
];
for (const n of agentNodes)
  if (AUDIO_STEPS.includes(n.name) || REPLY_STEPS.includes(n.name))
    n.onError = "continueErrorOutput";

const agentEdges = [
  ["WhatsApp Trigger", "Config"],
  ["Config", "¿Es un mensaje?"],
  ["¿Es un mensaje?", "Datos del mensaje", 0],
  ["¿Es un mensaje?", "¿Es un estado?", 1],
  ["¿Es un estado?", "Estados de entrega", 0],
  ["Estados de entrega", "Registrar estado"],
  ["Datos del mensaje", "¿Es audio?"],
  ["¿Es audio?", "URL del audio", 0],
  ["¿Es audio?", "Texto del cliente", 1],
  ["URL del audio", "Descargar audio"],
  ["Descargar audio", "Nombre del audio"],
  ["Nombre del audio", "Transcribir"],
  ["Transcribir", "Texto del cliente"],
  ["Texto del cliente", "Registrar mensaje del cliente"],
  ["Registrar mensaje del cliente", "¿Mensaje nuevo y sin persona?"],
  ["¿Mensaje nuevo y sin persona?", "Acumular texto", 0],
  ["Acumular texto", "Marcar último mensaje"],
  ["Marcar último mensaje", "Esperar más mensajes"],
  ["Esperar más mensajes", "Leer último"],
  ["Leer último", "¿Es el último?"],
  ["¿Es el último?", "Leer mensajes acumulados", 0],
  ["Leer mensajes acumulados", "Vaciar acumulados"],
  ["Vaciar acumulados", "Turno"],
  ["Turno", "Cliente"],
  ["Cliente", "¿Sigue sin persona?"],
  ["¿Sigue sin persona?", "Negocio", 0],
  ["Negocio", "Contexto"],
  ["Contexto", "Agente"],
  ["Modelo", "Agente", 0, "ai_languageModel"],
  ["Memoria", "Agente", 0, "ai_memory"],
  ...[
    "consultar_disponibilidad",
    "reservar_cita",
    "cambiar_cita",
    "cancelar_cita",
    "pasar_a_persona",
  ].map((t) => [t, "Agente", 0, "ai_tool"]),
  ["Agente", "Respuesta"],
  ["Respuesta", "Enviar por WhatsApp"],
  ["Enviar por WhatsApp", "Registrar respuesta"],
  ...AUDIO_STEPS.map((n) => [n, "Texto del cliente", 1]),
  ...REPLY_STEPS.map((n) => [n, "Error en la respuesta", 1]),
  ["Error en la respuesta", "Avisar al equipo"],
  ["Avisar al equipo", "¿Disculparse?"],
  ["¿Disculparse?", "Disculpa al cliente", 0],
  ["Error Trigger", "Config"],
  ["¿Es un estado?", "¿Es un fallo?", 1],
  ["¿Es un fallo?", "Resumen del fallo", 0],
  ["Resumen del fallo", "Avisar del fallo"],
];

// ─── Flujo 2: bandeja de salida (panel → WhatsApp) ──────────────────────────

const PREPARE_CODE = `// Texto libre dentro de la ventana de 24 h; plantilla para el resto.
const cfg = $('Config').first().json;
const libres = new Set(cfg.tiposTextoLibre.split(',').map((t) => t.trim()));
return $input.all().map(({ json: m }) => {
  const cuerpo = libres.has(m.tipo)
    ? { messaging_product: 'whatsapp', to: m.whatsapp, type: 'text', text: { body: m.texto } }
    : {
        messaging_product: 'whatsapp',
        to: m.whatsapp,
        type: 'template',
        template: {
          name: cfg.plantilla,
          language: { code: cfg.idiomaPlantilla },
          components: [{
            type: 'body',
            // WhatsApp no admite saltos de línea en las variables de plantilla.
            parameters: [{ type: 'text', text: m.texto.replace(/\\s*\\n+\\s*/g, ' · ').replace(/ {4,}/g, ' ').slice(0, 1000) }],
          }],
        },
      };
  return { json: { id: m.id, tipo: m.tipo, cuerpo } };
});`;

const outboxNodes = [
  node("Cada 5 minutos", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 200], {
    rule: { interval: [{ field: "minutes", minutesInterval: 5 }] },
  }),
  node(
    "Aviso del panel",
    "n8n-nodes-base.webhook",
    2,
    [0, 400],
    {
      httpMethod: "POST",
      path: "anax-salida",
      authentication: "headerAuth",
      options: {},
    },
    { webhookId: nodeId("salida", "webhook"), credentials: CRED.webhook },
  ),
  set(
    "Config",
    [220, 300],
    [
      ["apiBase", "https://reservas.tu-negocio.es/api/v1"],
      ["phoneNumberId", "TU_PHONE_NUMBER_ID"],
      ["graphVersion", "v21.0"],
      ["plantilla", "aviso_cita"],
      ["idiomaPlantilla", "es"],
      ["tiposTextoLibre", "Respuesta del negocio, Agente"],
    ],
  ),
  api("Mensajes pendientes", [440, 300], "GET", "/salida?limite=50"),
  node("Uno a uno", "n8n-nodes-base.splitOut", 1, [660, 300], {
    fieldToSplitOut: "mensajes",
    options: {},
  }),
  node("Preparar envío", "n8n-nodes-base.code", 2, [880, 300], {
    jsCode: PREPARE_CODE,
  }),
  node(
    "Enviar",
    "n8n-nodes-base.httpRequest",
    4.2,
    [1100, 300],
    {
      method: "POST",
      url: `=https://graph.facebook.com/{{ ${cfg("graphVersion")} }}/{{ ${cfg("phoneNumberId")} }}/messages`,
      authentication: "predefinedCredentialType",
      nodeCredentialType: "whatsAppApi",
      sendBody: true,
      specifyBody: "json",
      jsonBody: "={{ JSON.stringify($json.cuerpo) }}",
      options: {},
    },
    { credentials: CRED.whatsapp, onError: "continueErrorOutput" },
  ),
  api(
    "Confirmar enviado",
    [1320, 200],
    "POST",
    "/salida/{{ $('Preparar envío').item.json.id }}",
    "{ estado: 'enviado', whatsappId: $json.messages?.[0]?.id }",
  ),
  api(
    "Confirmar error",
    [1320, 400],
    "POST",
    "/salida/{{ $('Preparar envío').item.json.id }}",
    "{ estado: 'error', detalle: String($json.error?.message || $json.error?.description || $json.error || 'Error al enviar').slice(0, 300) }",
  ),
];

const outboxEdges = [
  ["Cada 5 minutos", "Config"],
  ["Aviso del panel", "Config"],
  ["Config", "Mensajes pendientes"],
  ["Mensajes pendientes", "Uno a uno"],
  ["Uno a uno", "Preparar envío"],
  ["Preparar envío", "Enviar"],
  ["Enviar", "Confirmar enviado", 0],
  ["Enviar", "Confirmar error", 1],
];

export function buildWorkflows() {
  return {
    "agente-whatsapp.json": workflow(
      "ANAX · Agente de WhatsApp",
      agentNodes,
      agentEdges,
    ),
    "bandeja-salida.json": workflow(
      "ANAX · Bandeja de salida",
      outboxNodes,
      outboxEdges,
    ),
  };
}

export const serialize = (wf) => `${JSON.stringify(wf, null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, wf] of Object.entries(buildWorkflows())) {
    writeFileSync(join(here, file), serialize(wf));
    console.log(`n8n/${file}: ${wf.nodes.length} nodos`);
  }
}
