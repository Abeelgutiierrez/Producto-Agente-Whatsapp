# Arquitectura

## Visión general

```text
 Cliente ──WhatsApp──► n8n (agente) ──►  /api/v1   (clave INTEGRATION_API_KEY)
                                             │  negocio, disponibilidad, citas,
                                             │  mensajes, bandeja de salida
                                             ▼
 Navegador del negocio ──►  /panel       (login → panel, React; `/` redirige aquí)
                              │  fetch /api/business (sondeo cada 3 s), /api/admin, /api/backup
                              ▼
                     Next.js (Node.js 24, un proceso)
                     src/app/api/[...path]/route.ts  (panel)
                     src/app/api/v1/[[...path]]/route.ts  (n8n)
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

No hay API pública: todo exige la sesión del panel o la clave de integración. La única ruta abierta es `GET /api/health` (estado del servicio y de la base de datos).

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
- **Fuerza bruta:** 10 intentos fallidos cada 15 min por IP en el login (en memoria, un solo proceso).
- **Integración:** `/api/v1` exige `INTEGRATION_API_KEY` (comparada en tiempo constante); sin ella responde `503`. Cambiar o cancelar una cita desde n8n exige localizador y teléfono del cliente.
- **Validación:** todo lo que entra se valida con Zod; el texto libre se sanea (sin caracteres de control ni `< >`).
- **Cabeceras:** `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`; sin `X-Powered-By`.

## Bandeja de salida (WhatsApp)

El dominio nunca llama a servicios externos. Cuando el panel genera un mensaje para un cliente (respuesta en una conversación, confirmación de una cita creada en recepción, cambio o cancelación hecha por el negocio, oferta, lista de espera, recordatorio), lo añade a `outbox` dentro de la misma transacción (`src/domain/outbox.ts`). n8n lo recoge con `GET /api/v1/salida` y confirma con `POST /api/v1/salida/{id}`. Así un fallo de WhatsApp o de n8n nunca deja una cita a medias ni pierde un mensaje. Tras guardar, si hay mensajes nuevos, `src/server/integration.ts` avisa al webhook de n8n (sin datos personales).

Sin `INTEGRATION_API_KEY` no se encola nada y los mensajes quedan como «Simulado».

## Migraciones

`src/server/migrations/NNN_descripcion.sql` se aplican en orden al arrancar y se registran en `schema_migrations`. Para un cambio de esquema, añade un archivo nuevo con el siguiente número; no modifiques uno ya publicado.

Los cambios de forma del JSON (`State`) que no son retrocompatibles deben ir acompañados de una función de actualización del estado al cargarlo y de su prueba.

## Decisiones heredadas de la demo

- La disponibilidad y los precios los calcula **siempre este servidor**: el agente de n8n los consulta por la API y no puede inventarlos.
- El panel se actualiza por **sondeo** (cada 3 s con la pestaña visible, preguntando solo si cambió la revisión) en lugar de WebSockets: más simple de desplegar detrás de cualquier proxy.
- Zona horaria fija **Europe/Madrid** (`src/domain/time.ts`).
