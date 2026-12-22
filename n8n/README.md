# Flujos de n8n

Flujos listos para importar en n8n que conectan WhatsApp (Cloud API de Meta) con ANAX Reservas. El contrato de la API está en [`docs/API-N8N.md`](../docs/API-N8N.md).

| Archivo                                        | Qué hace                                                                                                                                                                |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`agente-whatsapp.json`](agente-whatsapp.json) | Recibe los mensajes de WhatsApp (texto y audio), los registra en el panel, responde con el agente de IA y registra la respuesta. También recibe los estados de entrega. |
| [`bandeja-salida.json`](bandeja-salida.json)   | Envía por WhatsApp lo que genera el panel (respuestas del negocio, confirmaciones, recordatorios…) y confirma el resultado.                                             |

> Los `.json` se generan con `npm run n8n:build` a partir de [`build.mjs`](build.mjs) y del prompt [`prompt-agente.md`](prompt-agente.md). **Edita esos dos archivos, no los JSON.** Las pruebas fallan si los JSON no están al día.

## Cómo funciona el agente

```text
WhatsApp ─► ¿mensaje o estado?
              │            └─ estado ─► POST /salida/estado (entregado, leído, error)
              ▼
   Datos del mensaje ─► ¿audio? ─► descargar ─► transcribir (Whisper en Groq)
              ▼
   POST /mensajes (el mensaje aparece al momento en el panel)
              ▼
   ¿nuevo y sin persona? ── no ─► fin (aviso repetido de WhatsApp, o una persona lleva la conversación)
              ▼
   Redis: acumular y esperar 15 s ─► ¿es el último mensaje? ── no ─► fin (responde la ejecución del último)
              ▼
   GET /clientes/{tel} ─► ¿sigue sin persona? ─► GET /negocio ─► Contexto
              ▼
   Agente (Groq + memoria Redis 24 h)
     herramientas: consultar_disponibilidad · reservar_cita · cambiar_cita · cancelar_cita · pasar_a_persona
              ▼
   Enviar por WhatsApp ─► POST /mensajes (respuesta del agente con su wamid)
```

- **Todo lo del negocio sale de la API:** servicios, duraciones, profesionales, horario, cierres y normas se leen de `GET /negocio` en cada turno. Lo que el negocio cambie en el panel lo usa el agente al momento, sin tocar el prompt.
- **El cliente solo puede tocar sus citas:** el teléfono de las herramientas es siempre el de WhatsApp, nunca uno que diga la IA. Las citas próximas del cliente (con su localizador) van en el contexto, así que no hace falta preguntarle el día de la cita para cambiarla o cancelarla.
- **Si una persona responde desde el panel, el agente calla**: se comprueba al recibir el mensaje y otra vez justo antes de responder.
- **Si algo falla, el cliente no se queda sin respuesta** (ver [Errores](#errores)).
- **Sin duplicados:** si WhatsApp repite un aviso, la API lo detecta por su `wamid` y el flujo termina.

## Puesta en marcha

### 1. Credenciales en n8n

| Credencial (nombre exacto) | Tipo               | Contenido                                                                                            |
| -------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------- |
| `ANAX Reservas API`        | Header Auth        | Name `Authorization`, Value `Bearer <INTEGRATION_API_KEY>` del negocio.                              |
| `ANAX Reservas aviso`      | Header Auth        | Name `X-Webhook-Secret`, Value = `N8N_WEBHOOK_SECRET` del negocio.                                   |
| `WhatsApp account`         | WhatsApp API       | Token de acceso **permanente** (usuario del sistema de Meta) e id de la cuenta de WhatsApp Business. |
| `WhatsApp OAuth account`   | WhatsApp OAuth API | Id y secreto de la app de Meta (para el trigger).                                                    |
| `Groq account`             | Groq               | Clave de Groq (console.groq.com → API Keys). El plan gratuito basta para un negocio pequeño.         |
| `Redis account`            | Redis              | Servidor Redis (memoria del agente y agrupación de mensajes).                                        |

Si ya existen con esos nombres, n8n las asocia al importar; si no, selecciónalas en cada nodo marcado en rojo.

> **Nunca escribas un token en un nodo** (por ejemplo, en una cabecera `Authorization` de un HTTP Request). Queda guardado en el flujo y en cada exportación. Los nodos que descargan audios y envían mensajes usan la credencial `WhatsApp account`.

### 2. Importar y configurar

1. En n8n: **Workflows → Import from File** con cada JSON.
2. En el nodo **Config** de cada flujo, cambia:

| Campo             | Flujo   | Valor                                                                                                                        |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `apiBase`         | los dos | `https://<dominio-del-negocio>/api/v1`                                                                                       |
| `phoneNumberId`   | los dos | Id del número de WhatsApp (Meta → WhatsApp → Configuración de la API).                                                       |
| `esperaSegundos`  | agente  | Segundos que espera por si el cliente escribe varios mensajes seguidos (15 por defecto).                                     |
| `mostrarPrecios`  | agente  | `true` si el agente puede decir el precio de la lista. Por defecto no da precios.                                            |
| `modeloIA`        | agente  | Modelo de Groq del agente (`openai/gpt-oss-120b`). Cámbialo si Groq lo retira.                                               |
| `telefonoAvisos`  | agente  | Móvil del responsable. Los fallos no previstos aparecen en el panel como la conversación «Avisos de n8n». Vacío = sin aviso. |
| `modeloAudio`     | agente  | Modelo de Groq para transcribir audios (`whisper-large-v3-turbo`).                                                           |
| `plantilla`       | bandeja | Plantilla aprobada en Meta para los mensajes fuera de la ventana de 24 h (ver abajo).                                        |
| `idiomaPlantilla` | bandeja | Idioma de la plantilla (`es`).                                                                                               |
| `tiposTextoLibre` | bandeja | Tipos que se envían como texto libre (dentro de la ventana de 24 h).                                                         |

3. En el negocio, define `N8N_WEBHOOK_URL` con la URL de producción del nodo **Aviso del panel** (bandeja de salida) y `N8N_WEBHOOK_SECRET` con el mismo valor que la credencial `ANAX Reservas aviso`.
4. Activa los dos flujos.

### 3. Plantilla de WhatsApp

Fuera de la ventana de 24 h, Meta solo deja enviar **plantillas aprobadas**. La bandeja usa una única plantilla de utilidad con una variable que contiene el texto que genera el panel. Créala en Meta (Administrador de WhatsApp → Plantillas):

- Nombre: `aviso_cita` (o el que pongas en `plantilla`), categoría **Utilidad**, idioma español.
- Cuerpo: `{{1}}`, o mejor con algo de texto fijo, por ejemplo `Aviso de su cita: {{1}}`.

Si quieres una plantilla distinta por tipo (recordatorio, cancelación…), amplía el nodo **Preparar envío**.

### 4. Un solo webhook por app de Meta

Meta envía los mensajes **y** los estados de entrega al mismo webhook. Por eso el flujo del agente tiene las dos ramas y no hay un tercer flujo de estados. No actives a la vez otro flujo con un WhatsApp Trigger de la misma app (por ejemplo, el flujo antiguo): solo uno recibiría los avisos.

## Errores

El flujo del agente trata los fallos en tres niveles:

| Qué falla                                                  | Qué pasa                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| El audio (descargar o transcribir)                         | Sigue como el texto «[Audio]» y el agente pide al cliente que lo escriba.                                                                                                                                                                                                    |
| Un paso de la respuesta (Redis, API, contexto, IA o envío) | **Error en la respuesta** → la conversación del cliente queda **escalada** en el panel con el paso y el motivo, y el cliente recibe una disculpa («el equipo le contestará en breve»). Si lo que falla es el envío por WhatsApp, no se le escribe otra vez.                  |
| Cualquier otra cosa                                        | El flujo incluye un **Error Trigger**, así que es su propio flujo de errores (no hay que configurarlo en _Workflow settings_). Si `telefonoAvisos` tiene un móvil, el fallo aparece en el panel como la conversación escalada «Avisos de n8n», con el enlace a la ejecución. |

Además, registrar los mensajes en el panel se reintenta 3 veces (la API descarta los repetidos por su `wamid`). El Error Trigger solo actúa en ejecuciones de producción (flujo activo), no al probar a mano.

## Probar

- `npm run test:e2e -- e2e/n8n-flows.spec.ts` ejecuta los nodos de estos flujos contra la API real (expresiones, código, herramientas del agente y bandeja), simulando WhatsApp, Redis y la IA.
- En n8n, con el flujo del agente activo, escribe al número de WhatsApp y comprueba en el panel (**Conversaciones**) que aparecen el mensaje y la respuesta.
