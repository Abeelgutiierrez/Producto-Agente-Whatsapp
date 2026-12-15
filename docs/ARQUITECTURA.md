# Arquitectura

## Visión general

```text
 Navegador del cliente ──►  /            (página pública, React)
                              │  fetch /api/config, /api/availability,
                              │        /api/bookings, /api/manage, /api/conversations
                              ▼
 Navegador del negocio ──►  /panel       (login → panel, React)
                              │  fetch /api/business (sondeo cada 3 s), /api/admin, /api/backup
                              ▼
                     Next.js (Node.js 24, un proceso)
                     src/app/api/[...path]/route.ts
                              │
                     src/domain/*  ← reglas de negocio puras
                              │
                     src/server/db.ts  (Store)
                              │  transacción inmediata por cada escritura
                              ▼
                     SQLite (better-sqlite3, WAL)  →  data/reservas.db
```

- **Next.js 16 (App Router)** sirve tanto la interfaz como la API. Salida `standalone` para Docker.
- **Un negocio por instalación.** Todo el estado del negocio vive en una fila de la tabla `business_state` como JSON (tipo `State` de `src/domain/types.ts`).
- **Dominio puro.** `src/domain` no hace E/S: recibe un `State`, lo valida con Zod, lo modifica y devuelve el resultado. Eso permite probar todas las reglas sin servidor.

## Por qué un estado JSON en SQLite

El volumen de datos de un pequeño negocio (miles de citas al año) cabe holgadamente en memoria. Guardar el estado completo:

- hace cada operación **atómica**: lectura → regla → escritura dentro de `BEGIN IMMEDIATE`, sin condiciones de carrera entre dos reservas al mismo hueco;
- simplifica las copias (un archivo) y las migraciones;
- mantiene el código del dominio igual que el de la demo, ya probado.

Si un cliente creciera mucho (varias sedes, decenas de profesionales, años de historial), el siguiente paso es normalizar tablas (`bookings`, `clients`…) manteniendo la misma API del `Store`. Ver [LIMITACIONES-Y-HOJA-DE-RUTA.md](LIMITACIONES-Y-HOJA-DE-RUTA.md).

## Modelo de datos (`State`)

| Clave           | Contenido                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------- |
| `business`      | Nombre, dirección, color, reglas de reserva y textos de mensajes.                            |
| `services`      | Servicios con duración, precio y estado activo.                                              |
| `professionals` | Equipo.                                                                                      |
| `assignments`   | Qué profesional hace cada servicio.                                                          |
| `schedules`     | Horario semanal por profesional (varios tramos por día).                                     |
| `blocks`        | Vacaciones, festivos y bloqueos (de un profesional o de todo el negocio).                    |
| `clients`       | Clientes con teléfono normalizado, consentimientos y notas internas.                         |
| `bookings`      | Citas: servicio, profesional, horario, precio y margen congelados, estado, origen y versión. |
| `events`        | Historial de cambios de cada cita (quién, cuándo, antes/después).                            |
| `conversations` | Transcripciones del asistente, escaladas y respuestas del negocio.                           |
| `waitlist`      | Lista de espera por servicio.                                                                |
| `messages`      | Mensajes registrados desde el panel (hoy, simulados).                                        |
| `operations`    | Claves de idempotencia de las reservas.                                                      |
| `meta`          | Revisión (para el sondeo del panel), sector y hora actual (`now`).                           |

`meta.now` no se guarda como dato fijo: el `Store` lo sustituye por la hora real en cada lectura (o por `FIXED_NOW` en pruebas).

## API

Todas las respuestas son JSON con `Cache-Control: no-store`. Las peticiones `POST` desde otro origen se rechazan (`403`).

### Públicas (página de reservas)

| Método | Ruta                 | Descripción                                                                                |
| ------ | -------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/api/config`        | Negocio, servicios y profesionales activos.                                                |
| GET    | `/api/availability`  | Huecos libres: `serviceId`, `from` (AAAA-MM-DD), `days` (1-61), `professionalId`.          |
| POST   | `/api/bookings`      | Crea una reserva (idempotente por `operationKey`).                                         |
| POST   | `/api/manage`        | Consultar (`lookup`), cambiar (`change`) o cancelar (`cancel`) con localizador + teléfono. |
| POST   | `/api/conversations` | «Hablar con una persona»: crea una conversación escalada.                                  |
| GET    | `/api/health`        | Estado del servicio y de la base de datos.                                                 |

### Integración con n8n (`/api/v1`, requieren `INTEGRATION_API_KEY`)

Contrato completo en [API-N8N.md](API-N8N.md) y [openapi.yaml](openapi.yaml): negocio, disponibilidad, clientes por teléfono, citas (reservar, cambiar, cancelar), registro de mensajes y bandeja de salida.

### Panel (requieren sesión; si no, `401`)

| Método | Ruta                         | Descripción                                                                                                                                                             |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/business?revision=N`   | Estado completo, o `{ unchanged: true }` si no hay cambios.                                                                                                             |
| GET    | `/api/business-availability` | Disponibilidad para recepción (permite excluir una cita).                                                                                                               |
| GET    | `/api/backup`                | Descarga del estado completo en JSON.                                                                                                                                   |
| POST   | `/api/admin`                 | Acciones: `book`, `change`, `client`, `config`, `message`, `conversation`, `broadcast`, `waitlist`, `clear` (confirmación `VACIAR`), `sample` (confirmación `EJEMPLO`). |
| POST   | `/api/auth/login`            | Formulario con `password`; crea la cookie de sesión.                                                                                                                    |
| POST   | `/api/auth/logout`           | Cierra la sesión.                                                                                                                                                       |

## Seguridad

- **Acceso al panel:** contraseña en `PANEL_PASSWORD`, comparada en tiempo constante. La cookie `reservas_panel` (`HttpOnly`, `SameSite=Lax`, `Secure` con HTTPS) contiene una caducidad de 30 días firmada con HMAC-SHA256. La clave se deriva de `SESSION_SECRET` + contraseña: cambiar cualquiera invalida todas las sesiones.
- **Fuerza bruta:** 10 intentos fallidos cada 15 min por IP en el login; 30 consultas por hora e IP a `/api/manage`; `PUBLIC_WRITES_PER_IP_HOUR` para reservas y mensajes públicos. Los límites son en memoria (un solo proceso).
- **Datos públicos:** `publicBooking` nunca devuelve notas internas ni datos de otros clientes; la gestión de una cita exige localizador y teléfono.
- **Validación:** todo lo que entra se valida con Zod; el texto libre se sanea (sin caracteres de control ni `< >`).
- **Cabeceras:** `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`; sin `X-Powered-By`.

## Bandeja de salida (WhatsApp)

El dominio nunca llama a servicios externos. Cuando el panel genera un mensaje para un cliente (respuesta en una conversación, confirmación de una reserva web o de recepción, cambio o cancelación hecha por el negocio, oferta, lista de espera, recordatorio), lo añade a `outbox` dentro de la misma transacción (`src/domain/outbox.ts`). n8n lo recoge con `GET /api/v1/salida` y confirma con `POST /api/v1/salida/{id}`. Así un fallo de WhatsApp o de n8n nunca deja una cita a medias ni pierde un mensaje. Tras guardar, si hay mensajes nuevos, `src/server/integration.ts` avisa al webhook de n8n (sin datos personales).

Sin `INTEGRATION_API_KEY` no se encola nada y los mensajes quedan como «Simulado», como en la demo.

## Migraciones

`src/server/migrations/NNN_descripcion.sql` se aplican en orden al arrancar y se registran en `schema_migrations`. Para un cambio de esquema, añade un archivo nuevo con el siguiente número; no modifiques uno ya publicado.

Los cambios de forma del JSON (`State`) que no son retrocompatibles deben ir acompañados de una función de actualización del estado al cargarlo y de su prueba.

## Decisiones heredadas de la demo

- El asistente es **determinista** (reglas y botones, sin IA externa): respuestas predecibles, sin coste por conversación y sin riesgo de inventar huecos o precios.
- El panel se actualiza por **sondeo** (cada 3 s con la pestaña visible, preguntando solo si cambió la revisión) en lugar de WebSockets: más simple de desplegar detrás de cualquier proxy.
- Zona horaria fija **Europe/Madrid** (`src/domain/time.ts`).
