# API de integración con n8n (WhatsApp)

Contrato entre **n8n** (que habla con WhatsApp) y **ANAX Reservas** (agenda y panel del negocio).

```text
 Cliente ──WhatsApp──► WhatsApp Business API ──► n8n (agente)
                                                   │   ▲
              GET negocio / disponibilidad /       │   │  POST webhook «salida_pendiente»
              clientes · POST citas / mensajes     ▼   │  (opcional, aviso inmediato)
                                           ANAX Reservas  /api/v1
                                                   │
                                     Panel del negocio (/panel)
                                     ve citas y conversaciones,
                                     responde, reprograma, cancela…
                                                   │
              GET salida  ◄────────────────────────┘  mensajes que hay que mandar
              POST salida/{id}  (enviado / error)       por WhatsApp
              POST salida/estado (entregado / leído)
```

**Reparto de responsabilidades**

| n8n                                                                  | ANAX Reservas                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Recibir y enviar mensajes de WhatsApp (Cloud API, plantillas, 24 h). | Fuente de verdad de servicios, horarios, huecos, citas y clientes.  |
| Entender al cliente (agente de IA o flujo guiado).                   | Validar y guardar reservas, cambios y cancelaciones sin solapes.    |
| Registrar la conversación en el panel (`POST /mensajes`).            | Mostrar conversaciones, escaladas y respuestas en el panel.         |
| Callar cuando una persona del negocio lleva la conversación.         | Indicar `atendidaPorPersona` y poner en cola lo que hay que enviar. |
| Enviar la bandeja de salida y confirmar el resultado.                | Generar confirmaciones, cambios, cancelaciones y recordatorios.     |

Especificación OpenAPI (importable en Postman, Insomnia o como herramientas de un agente): [`openapi.yaml`](openapi.yaml).

## Activar la integración

En la instalación del negocio:

| Variable                        | Obligatoria | Descripción                                                                                                        |
| ------------------------------- | :---------: | ------------------------------------------------------------------------------------------------------------------ |
| `INTEGRATION_API_KEY`           |     Sí      | Clave que n8n envía en cada petición. Sin ella `/api/v1` responde `503` y los mensajes del panel siguen simulados. |
| `N8N_WEBHOOK_URL`               |     No      | URL de un nodo **Webhook** de n8n. Se llama cuando hay mensajes nuevos en la bandeja.                              |
| `N8N_WEBHOOK_SECRET`            |     No      | Se envía en la cabecera `X-Webhook-Secret` para que n8n compruebe que el aviso es legítimo.                        |
| `REMINDER_HOURS`                |     No      | Horas antes de la cita en que se pone en cola el recordatorio (24 por defecto; `0` desactiva).                     |
| `CONVERSATION_RETENTION_MONTHS` |     No      | Meses que se guardan las conversaciones de WhatsApp sin actividad (24 por defecto; `0` = sin límite).              |

Genera la clave con:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

En n8n, crea una credencial **Header Auth** con `Authorization` = `Bearer <INTEGRATION_API_KEY>` y úsala en todos los nodos **HTTP Request**. Usa una clave distinta por negocio.

## Convenciones

- Base: `https://<dominio-del-negocio>/api/v1`
- Autenticación: `Authorization: Bearer <clave>` (o `X-API-Key: <clave>`).
- JSON en español. Fechas `AAAA-MM-DD`, horas `HH:mm` en **hora de Madrid**, instantes en ISO 8601 (`2026-09-08T15:00:00.000Z`).
- Teléfonos: cualquier formato con 9–15 cifras. Los de 9 cifras se toman como españoles (`+34`). El número que da WhatsApp (`34611222333`) sirve tal cual.
- Precios en euros (`precioEuros: 42`).
- Errores: `{"error": {"codigo": "...", "mensaje": "..."}}`. El `mensaje` está pensado para poder decírselo al cliente o al agente.

| HTTP | `codigo`                  | Cuándo                                                             |
| ---- | ------------------------- | ------------------------------------------------------------------ |
| 400  | `datos_no_validos`        | Faltan campos o el formato no es correcto.                         |
| 400  | `no_permitido`            | La regla de negocio lo impide (p. ej. cancelar con menos de 24 h). |
| 401  | `no_autorizado`           | Clave ausente o incorrecta.                                        |
| 404  | `no_encontrado`           | Servicio, cita (localizador + teléfono) o mensaje inexistente.     |
| 409  | `conflicto`               | La hora ya no está libre. Vuelve a pedir disponibilidad.           |
| 503  | `integracion_desactivada` | Falta `INTEGRATION_API_KEY`.                                       |

## Endpoints

| Método | Ruta                               | Uso                                                               |
| ------ | ---------------------------------- | ----------------------------------------------------------------- |
| GET    | `/api/v1`                          | Índice de endpoints (comprobar conexión y clave).                 |
| GET    | `/api/v1/negocio`                  | Datos, servicios, equipo, horario y normas (contexto del agente). |
| GET    | `/api/v1/disponibilidad`           | Huecos libres de un servicio.                                     |
| GET    | `/api/v1/clientes/{telefono}`      | ¿Es cliente? Citas próximas y conversación abierta.               |
| GET    | `/api/v1/citas/{codigo}?telefono=` | Consultar una cita.                                               |
| POST   | `/api/v1/citas`                    | Reservar.                                                         |
| POST   | `/api/v1/citas/{codigo}/cambiar`   | Cambiar fecha/hora.                                               |
| POST   | `/api/v1/citas/{codigo}/cancelar`  | Cancelar.                                                         |
| POST   | `/api/v1/mensajes`                 | Registrar mensajes en el panel, escalar o resolver.               |
| GET    | `/api/v1/salida`                   | Mensajes que n8n debe enviar por WhatsApp.                        |
| POST   | `/api/v1/salida/{id}`              | Confirmar envío (`enviado`) o fallo (`error`).                    |
| POST   | `/api/v1/salida/estado`            | Estado de entrega que avisa WhatsApp (`entregado`, `leido`…).     |

### GET /api/v1/negocio

Llámalo al empezar cada conversación (o cachéalo unos minutos) para dar contexto al agente.

```json
{
  "nombre": "Clínica Armonía",
  "lema": "Un espacio para sentirte mejor.",
  "direccion": "Calle Mayor 1, Madrid",
  "telefono": "910 000 000",
  "zonaHoraria": "Europe/Madrid",
  "ahora": "2026-09-07T08:00:00.000Z",
  "abiertoAhora": true,
  "normas": {
    "antelacionMinimaHoras": 1,
    "diasMaximosParaReservar": 60,
    "cancelarOCambiarHastaHorasAntes": 24
  },
  "horario": [
    {
      "dia": "lunes",
      "abierto": true,
      "tramos": [{ "desde": "09:00", "hasta": "20:00" }]
    },
    { "dia": "domingo", "abierto": false, "tramos": [] }
  ],
  "servicios": [
    {
      "id": "fisio",
      "nombre": "Fisioterapia",
      "descripcion": "Recupera movimiento…",
      "duracionMin": 50,
      "precioEuros": 42,
      "profesionales": ["laura", "carlos"]
    }
  ],
  "profesionales": [
    { "id": "laura", "nombre": "Laura", "rol": "Fisioterapeuta" }
  ],
  "bloqueos": [
    { "profesionalId": null, "desde": "…", "hasta": "…", "motivo": "Festivo" }
  ]
}
```

### GET /api/v1/disponibilidad

| Parámetro     | Obligatorio | Descripción                               |
| ------------- | :---------: | ----------------------------------------- |
| `servicio`    |     Sí      | Id del servicio (de `/negocio`).          |
| `desde`       |     No      | `AAAA-MM-DD`. Por defecto, hoy.           |
| `dias`        |     No      | 1–31. Por defecto 7.                      |
| `profesional` |     No      | Id del profesional si el cliente lo pide. |

```json
[
  {
    "fecha": "2026-09-08",
    "dia": "martes 8 de septiembre",
    "horas": ["09:00", "09:10", "17:00"],
    "huecos": [
      {
        "inicio": "2026-09-08T07:00:00.000Z",
        "hora": "09:00",
        "profesionalId": "laura",
        "profesional": "Laura"
      }
    ],
    "motivo": ""
  },
  {
    "fecha": "2026-09-13",
    "dia": "domingo 13 de septiembre",
    "horas": [],
    "huecos": [],
    "motivo": "El equipo no atiende este servicio este día."
  }
]
```

Ofrece al cliente unas pocas `horas` del día que prefiera; `motivo` explica por qué un día no tiene huecos.

### GET /api/v1/clientes/{telefono}

```json
{
  "telefono": "+34611222333",
  "existe": true,
  "clientes": [{ "id": "…", "nombre": "Nerea Gil" }],
  "citasProximas": [
    {
      "codigo": "RS-4F2A9C",
      "texto": "martes 8 de septiembre a las 17:00",
      "…": "…"
    }
  ],
  "visitasAnteriores": 3,
  "conversacion": {
    "id": "…",
    "estado": "consulta",
    "atendidaPorPersona": false,
    "actualizada": "…"
  }
}
```

Úsalo al recibir el primer mensaje: saludar por el nombre, recordar su próxima cita o saber si una persona del negocio ya está hablando con él (`atendidaPorPersona`).

### POST /api/v1/citas

```json
{
  "servicio": "fisio",
  "fecha": "2026-09-08",
  "hora": "17:00",
  "profesional": "laura",
  "nombre": "Nerea Gil",
  "telefono": "34611222333",
  "nota": "Primera visita",
  "operacion": "wamid.HBgLMzQ2MTEyMjIzMzMVAgARGBI",
  "conversacion": [
    { "de": "cliente", "texto": "Quiero fisio mañana por la tarde" },
    { "de": "agente", "texto": "Tengo a las 17:00 con Laura, ¿te va bien?" }
  ]
}
```

- En lugar de `fecha` + `hora` se puede enviar `inicio` (ISO 8601).
- `profesional` es opcional: si falta, se asigna uno libre a esa hora.
- `operacion` (opcional) evita duplicados si n8n reintenta: usa el id del mensaje de WhatsApp. Sin ella se usa teléfono + servicio + hora. Repetir la misma petición devuelve la misma cita.
- `conversacion` (opcional) se añade a la conversación del cliente en el panel. Si ya había una abierta (registrada con `/mensajes`), la cita se enlaza a ella.
- Al reservar por WhatsApp se entiende que el cliente acepta el uso de sus datos para gestionar la cita; informa de ello en el flujo.

Respuesta `201`:

```json
{
  "id": "…",
  "codigo": "RS-4F2A9C",
  "estado": "confirmada",
  "servicioId": "fisio",
  "servicio": "Fisioterapia",
  "profesionalId": "laura",
  "profesional": "Laura",
  "inicio": "2026-09-08T15:00:00.000Z",
  "fin": "2026-09-08T15:50:00.000Z",
  "fecha": "2026-09-08",
  "hora": "17:00",
  "texto": "martes 8 de septiembre a las 17:00",
  "duracionMin": 50,
  "precioEuros": 42,
  "origen": "WhatsApp",
  "mensajeConfirmacion": "Hola Nerea 👋 Tu cita de Fisioterapia en Clínica Armonía está confirmada…"
}
```

`mensajeConfirmacion` es el texto configurado por el negocio, listo para responder al cliente. La cita aparece al instante en el panel con el aviso «Nueva reserva online». Si la hora se ha ocupado entre medias: `409 conflicto`.

### POST /api/v1/citas/{codigo}/cambiar · /cancelar

```json
{ "telefono": "34611222333", "fecha": "2026-09-10", "hora": "10:00" }
```

```json
{ "telefono": "34611222333" }
```

El teléfono debe coincidir con el de la cita (un cliente no puede tocar citas de otro). Se aplican las normas del negocio: si quedan menos horas que `cancelarOCambiarHastaHorasAntes` responde `400 no_permitido` con un mensaje para el cliente; en ese caso, escala la conversación. Devuelve la cita actualizada.

### POST /api/v1/mensajes

Registra lo que se dice en WhatsApp para que el negocio lo vea en **Conversaciones**.

```json
{
  "telefono": "34611222333",
  "nombre": "Nerea Gil",
  "mensajes": [
    { "de": "cliente", "texto": "¿Aceptáis Sanitas?", "id": "wamid.HBgM…" },
    {
      "de": "agente",
      "texto": "Te paso con el equipo para confirmarlo.",
      "id": "wamid.HBgN…"
    }
  ],
  "escalar": true,
  "resolver": false
}
```

- Los mensajes se añaden a la conversación abierta del cliente (no resuelta y con actividad en las últimas 24 h) o se crea una nueva. Si el teléfono no existe se crea el cliente con `nombre` (el nombre del perfil de WhatsApp).
- `escalar: true` la marca como **escalada**: aparece en «Necesita tu atención» y con contador en el panel.
- `resolver: true` la cierra.
- `id` (opcional, **recomendado**): el id del mensaje en WhatsApp (`wamid`). Si n8n reenvía un mensaje con un `id` ya guardado (reintento por timeout, webhook duplicado…), no se guarda otra vez. Lo mismo en `conversacion` de `POST /citas`.

Respuesta `201`:

```json
{
  "id": "…",
  "estado": "escalada",
  "atendidaPorPersona": false,
  "actualizada": "…",
  "nuevos": 2,
  "duplicados": 0
}
```

> **Importante:** si `atendidaPorPersona` es `true`, una persona del negocio ha respondido desde el panel. El agente **no debe contestar**; solo registra los mensajes del cliente. Vuelve a `false` cuando el negocio pulsa «Devolver al agente» o resuelve la conversación.

Registra los mensajes según llegan (uno o varios por llamada) o al cerrar cada turno de conversación.

### GET /api/v1/salida

Mensajes que n8n debe enviar por WhatsApp, del más antiguo al más reciente (`limite` 1–200, por defecto 50). Antes de responder, se añaden los **recordatorios** de las citas que empiezan en las próximas `REMINDER_HOURS` horas (una sola vez por cita).

```json
{
  "mensajes": [
    {
      "id": "8c1f…",
      "telefono": "+34611222333",
      "whatsapp": "34611222333",
      "nombre": "Nerea Gil",
      "tipo": "Respuesta del negocio",
      "texto": "Sí, trabajamos con Sanitas 😊",
      "codigoCita": null,
      "conversacionId": "…",
      "creado": "…",
      "intentos": 0,
      "ultimoError": null
    }
  ]
}
```

Tipos de mensaje:

| `tipo`                                                   | Origen                                                                 | Ventana de 24 h de WhatsApp      |
| -------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------- |
| `Respuesta del negocio`                                  | El negocio contesta en Conversaciones.                                 | Normalmente dentro: texto libre. |
| `Agente`                                                 | El negocio devuelve la conversación al agente.                         | Normalmente dentro.              |
| `Confirmación`                                           | Cita creada en el panel por recepción (las de WhatsApp no la generan). | Fuera: usar plantilla.           |
| `Recordatorio`                                           | `REMINDER_HOURS` antes de la cita.                                     | Fuera: usar plantilla.           |
| `Cambio de cita` / `Cancelación`                         | El negocio reprograma o cancela desde el panel.                        | Fuera: usar plantilla.           |
| `Lista de espera`, `Oferta de huecos`, `Reactivación`, … | Acciones del panel (Clientes, Informes, Hoy).                          | Fuera: plantilla de marketing.   |
| `Mensaje de atención`, otros                             | Botón «WhatsApp» en una cita o ficha de cliente.                       | Depende.                         |

Fuera de la ventana de 24 h, WhatsApp solo permite **plantillas aprobadas**. Usa `tipo` para elegir la plantilla en n8n y pasa `texto` (o sus datos) como variable.

### POST /api/v1/salida/{id}

```json
{ "estado": "enviado", "whatsappId": "wamid.HBgL…" }
```

```json
{ "estado": "error", "detalle": "131047: fuera de la ventana de 24 h" }
```

Con `error` el mensaje vuelve a aparecer en `/salida` hasta 3 intentos. El estado se refleja en la ficha del cliente en el panel («Enviado por WhatsApp» / «Error al enviar…»). Lo enviado se borra de la bandeja a los 30 días.

`whatsappId` (opcional, recomendado) es el id que devuelve WhatsApp al enviar (`messages[0].id`). Con él, el panel puede mostrar después si el mensaje se ha entregado y leído.

Respuesta:

```json
{
  "id": "…",
  "estado": "enviado",
  "intentos": 1,
  "whatsappId": "wamid.HBgL…",
  "entregado": null,
  "leido": null
}
```

### POST /api/v1/salida/estado

Para el webhook de **estados** de WhatsApp (`statuses` en la Cloud API): avisa de que un mensaje enviado se ha entregado, leído o ha fallado.

```json
{ "whatsappId": "wamid.HBgL…", "estado": "leido" }
```

- `estado`: `enviado`, `entregado`, `leido` o `error` (con `detalle`).
- Los avisos pueden llegar repetidos o desordenados: un mensaje leído no vuelve a «entregado».
- En el panel el mensaje pasa a «Entregado por WhatsApp» / «Leído por WhatsApp».
- `404` si no hay ningún mensaje con ese id (por ejemplo, uno enviado por fuera del panel): n8n puede ignorarlo.

## Aviso inmediato (webhook opcional)

Si `N8N_WEBHOOK_URL` está definida, cuando entra algo en la bandeja la aplicación hace (agrupando avisos en 1 s):

```http
POST <N8N_WEBHOOK_URL>
Content-Type: application/json
X-Webhook-Secret: <N8N_WEBHOOK_SECRET>

{ "evento": "salida_pendiente", "pendientes": 2, "fecha": "2026-09-07T08:00:01.000Z" }
```

No lleva datos personales: n8n debe llamar a `GET /salida` para obtener los mensajes. Si el webhook falla no se pierde nada; los mensajes siguen en la bandeja.

## Flujos recomendados en n8n

> **Flujos listos para importar** en [`n8n/`](../n8n/README.md): agente de WhatsApp (con la rama de estados de entrega) y bandeja de salida. Esta sección describe lo que hacen.

### 1. Mensaje entrante (WhatsApp → agente)

1. **WhatsApp Trigger** (mensaje recibido).
2. **HTTP Request** `GET /clientes/{{from}}` → si `conversacion.atendidaPorPersona` es `true`: solo `POST /mensajes` con el mensaje del cliente y **terminar**.
3. **HTTP Request** `GET /negocio` (puede cachearse) → contexto del agente.
4. **AI Agent** (o flujo de botones) con herramientas HTTP:
   - `disponibilidad` → `GET /disponibilidad`
   - `reservar` → `POST /citas`
   - `cambiar` / `cancelar` → `POST /citas/{codigo}/…`
   - `pasar_a_persona` → `POST /mensajes` con `escalar: true`
5. **WhatsApp → Send message** con la respuesta del agente.
6. **HTTP Request** `POST /mensajes` con el mensaje del cliente y la respuesta del agente, cada uno con su `id` de WhatsApp (el del mensaje recibido y el que devuelve el envío).

Reglas para el prompt del agente:

- No inventes huecos ni precios: usa siempre `disponibilidad` y `negocio`.
- Confirma servicio, día, hora y nombre antes de llamar a `reservar`.
- Si la API devuelve `409`, vuelve a consultar la disponibilidad y ofrece otras horas.
- Si devuelve `no_permitido`, explica el motivo (viene en `mensaje`) y ofrece pasar con una persona.
- Tras reservar, responde con `mensajeConfirmacion` y el `codigo`.

### 2. Bandeja de salida (panel → WhatsApp)

1. **Webhook** (la URL de `N8N_WEBHOOK_URL`, comprobando `X-Webhook-Secret`) **y** **Schedule Trigger** cada 5 minutos (para los recordatorios y como red de seguridad).
2. **HTTP Request** `GET /salida`.
3. **Split Out** `mensajes`.
4. **Switch** por `tipo` → **WhatsApp → Send message** (texto libre) o **Send template**.
5. **HTTP Request** `POST /salida/{{id}}` con `enviado` + `whatsappId` (el `messages[0].id` de la respuesta de WhatsApp) o, en la rama de error, `error` + detalle.

### 3. Estados de entrega (WhatsApp → panel)

Meta envía los estados al mismo webhook que los mensajes, así que es una rama del flujo 1, no un flujo aparte (una app de Meta solo tiene un webhook).

1. **WhatsApp Trigger** (el mismo del flujo 1): si el aviso trae `statuses` en lugar de `messages`.
2. **HTTP Request** `POST /salida/estado` con `whatsappId` = `statuses[0].id` y `estado` = `delivered` → `entregado`, `read` → `leido`, `failed` → `error` (con el motivo en `detalle`).
3. Ignorar las respuestas `404`.

## Pruebas rápidas con curl

```bash
BASE=https://reservas.minegocio.es/api/v1
KEY="Authorization: Bearer $INTEGRATION_API_KEY"

curl -s -H "$KEY" $BASE/negocio
curl -s -H "$KEY" "$BASE/disponibilidad?servicio=fisio&dias=3"
curl -s -H "$KEY" -H "Content-Type: application/json" -X POST $BASE/citas \
  -d '{"servicio":"fisio","fecha":"2026-09-08","hora":"17:00","nombre":"Prueba n8n","telefono":"34600000000"}'
curl -s -H "$KEY" $BASE/salida
```

## Seguridad

- La clave da acceso a datos de clientes del negocio: guárdala solo en credenciales de n8n, nunca en el flujo en texto plano ni en el repositorio.
- Usa HTTPS siempre. Cambiar `INTEGRATION_API_KEY` invalida la anterior al instante (tras volver a desplegar).
- Las operaciones sobre una cita exigen localizador **y** teléfono, también desde n8n.
- La API de integración no tiene límite por IP (n8n es un cliente de confianza); protégela con la clave y, si es posible, restringe el acceso por IP en el proxy.
