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
- **Un negocio por instalación.** Una base de datos SQLite (`DATABASE_PATH`) con una tabla por entidad.
- **Dominio puro.** `src/domain` no hace E/S: recibe un `State` (tipo de `src/domain/types.ts`), lo valida con Zod, lo modifica y devuelve el resultado. Eso permite probar todas las reglas sin servidor.

## Base de datos

SQLite en un solo archivo, sin servidor que instalar ni configurar: para un negocio es suficiente y simplifica despliegue y copias. Modo WAL (lecturas mientras se escribe), `busy_timeout` de 5 s y claves foráneas activadas.

### Cómo se usa

`src/server/db.ts` (`Store`) y `src/server/repository.ts`:

1. Cada operación abre una transacción `BEGIN IMMEDIATE` (una escritura cada vez: dos reservas al mismo hueco nunca se cruzan).
2. Lee las tablas y monta el `State` en memoria; el dominio aplica la regla.
3. Compara con una instantánea tomada al leer y escribe **solo las filas que han cambiado** (y los mensajes nuevos de cada conversación).
4. Al confirmar se comprueban las claves foráneas (diferidas): si algo quedara huérfano, se deshace todo.

El sondeo del panel (cada 3 s) solo lee `meta.revision`; el negocio completo se lee únicamente cuando hay cambios.

Volumen probado (`tests/database.test.ts`): ~19.000 citas y ~7.000 conversaciones (varios años de un negocio con mucha actividad) se leen en ~150 ms y una reserva tarda ~0,5 s. Si algún cliente lo superara, el siguiente paso es archivar el historial antiguo o pasar las consultas del dominio a SQL; el esquema ya lo permite.

### Tablas

| Tabla                   | Contenido                                                                                                        | `State`                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `business`              | Nombre, dirección, color, reglas de reserva y textos de mensajes (una fila).                                     | `business`                 |
| `meta`                  | Revisión (sondeo del panel), sector y versión de datos (una fila).                                               | `meta`                     |
| `services`              | Servicios: duración (min), precio (céntimos), activo, color.                                                     | `services`                 |
| `professionals`         | Equipo.                                                                                                          | `professionals`            |
| `service_professionals` | Qué profesional hace cada servicio (`UNIQUE` por pareja).                                                        | `assignments`              |
| `schedules`             | Horario semanal por profesional (`weekday` 0 = domingo; varios tramos por día).                                  | `schedules`                |
| `blocks`                | Vacaciones, festivos y bloqueos (`professional_id` NULL = todo el negocio).                                      | `blocks`                   |
| `clients`               | Clientes: teléfono normalizado (índice), consentimientos, notas internas y fecha de anonimización.               | `clients`                  |
| `bookings`              | Citas: servicio, profesional, horario, precio y margen acordados, estado, origen, versión. Localizador `UNIQUE`. | `bookings`                 |
| `booking_events`        | Historial de cambios de cada cita (quién, cuándo, antes/después).                                                | `events`                   |
| `operations`            | Claves de idempotencia de las reservas.                                                                          | `operations`               |
| `messages`              | Mensajes a clientes desde el panel y su estado (simulado, en cola, enviado, error).                              | `messages`                 |
| `waitlist`              | Lista de espera por servicio.                                                                                    | `waitlist`                 |
| `conversations`         | Conversaciones de WhatsApp: estado, escalada, atendida por una persona.                                          | `conversations`            |
| `conversation_messages` | Mensajes de cada conversación, en orden (`cliente`, `agente`, `negocio`). Id de WhatsApp `UNIQUE` (sin dobles).  | `conversations[].messages` |
| `outbox`                | Bandeja de salida de WhatsApp que recoge n8n, con id de WhatsApp y fechas de entrega y lectura.                  | `outbox`                   |

Convenciones: fechas en ISO 8601 UTC, importes en céntimos, booleanos 0/1, `position` guarda el orden de cada lista. Los estados, orígenes y remitentes están limitados con `CHECK`. El esquema completo y comentado está en `src/server/migrations/` (`002_normalized_schema.sql` y `003_whatsapp_rgpd.sql`).

Como son tablas normales, se pueden consultar con cualquier cliente SQLite (soporte, informes a medida):

```sql
SELECT s.name, COUNT(*) AS citas, SUM(b.price_cents) / 100.0 AS euros
FROM bookings b JOIN services s ON s.id = b.service_id
WHERE b.status = 'atendida' AND b.start_at >= '2026-01-01'
GROUP BY s.name ORDER BY euros DESC;
```

### Comprobación automática

Con `STORE_VERIFY=1` (activado en todas las pruebas unitarias y de navegador), tras cada escritura se vuelve a leer la base de datos y se compara con el estado guardado. Cualquier campo que no se guarde o se lea mal hace fallar la prueba.

`meta.now` no se guarda como dato fijo: el `Store` lo sustituye por la hora real en cada lectura (o por `FIXED_NOW` en pruebas).

## Protección de datos (RGPD)

`src/domain/privacy.ts`:

- **Acceso y portabilidad:** desde la ficha del cliente, «Descargar sus datos» (`GET /api/client-data?id=`) entrega en JSON todo lo que se guarda de él: datos, citas con su historial, conversaciones, mensajes y lista de espera.
- **Supresión:** «Anonimizar cliente» (confirmación `ANONIMIZAR`) borra nombre, teléfono, correo, notas, conversaciones, mensajes, bandeja de salida, lista de espera y claves de idempotencia. Las citas pasadas se conservan sin nombre ni notas para que ingresos e informes sigan cuadrando. Se niega si el cliente tiene citas pendientes. No se puede deshacer.
- **Conservación limitada:** las conversaciones de WhatsApp sin actividad desde hace más de `CONVERSATION_RETENTION_MONTHS` meses (24 por defecto; `0` = sin límite) se borran al arrancar y cada vez que n8n consulta la bandeja. Las escaladas no se borran solas. Las citas y los clientes no caducan: su conservación depende de las obligaciones del negocio (contabilidad, sanidad).

## API

Todas las respuestas son JSON con `Cache-Control: no-store`. Las peticiones `POST` desde otro origen se rechazan (`403`).

No hay API pública: todo exige la sesión del panel o la clave de integración. La única ruta abierta es `GET /api/health`: estado del servicio y de la base de datos, y un resumen de la salud de WhatsApp (`whatsapp`: ok, atencion, problema, sin-datos o desactivado), sin ningún dato personal.

### Salud de WhatsApp (`src/domain/whatsapp-health.ts`)

Se calcula a partir de datos que ya existen: la hora de cada mensaje de las conversaciones y el estado de cada envío de la bandeja de salida.

- **Turnos:** cada bloque de mensajes seguidos del cliente y la primera respuesta, del agente o de una persona. Con ellos se calcula el tiempo de respuesta del agente (mediana y percentil 90) y el porcentaje de mensajes respondidos.
- **Ahora mismo** (`whatsappNow`):
  - clientes sin respuesta del agente desde hace más de 10 min y menos de 24 h; no cuentan las despedidas como «Perfecto, gracias» ni las conversaciones que lleva una persona;
  - mensajes pendientes de enviar desde hace más de 15 min;
  - errores de envío de las últimas 24 h.
- **Veredicto** (`healthVerdict`):
  - `problema` si hay clientes sin respuesta, mensajes atascados o 3 o más errores en 24 h;
  - `atencion` si hay algún error o clientes esperando a una persona.
- Los códigos de error habituales de la API de WhatsApp se traducen a una explicación con lo que hay que hacer (`explainError`).

### Integración con n8n (`/api/v1`, requieren `INTEGRATION_API_KEY`)

Contrato completo en [API-N8N.md](API-N8N.md) y [openapi.yaml](openapi.yaml): negocio, disponibilidad, clientes por teléfono, citas (reservar, cambiar, cancelar), registro de mensajes y bandeja de salida.

### Panel (requieren sesión; si no, `401`)

| Método | Ruta                         | Descripción                                                                                                                                                                                                      |
| ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/business?revision=N`   | Estado completo, o `{ unchanged: true }` si no hay cambios.                                                                                                                                                      |
| GET    | `/api/business-availability` | Disponibilidad para recepción (permite excluir una cita).                                                                                                                                                        |
| GET    | `/api/backups`               | Estado de las copias de seguridad automáticas (sin claves).                                                                                                                                                      |
| POST   | `/api/backups`               | `{ "action": "run" }`: hace una copia ahora (botón del panel).                                                                                                                                                   |
| GET    | `/api/backup`                | Descarga del estado completo en JSON.                                                                                                                                                                            |
| GET    | `/api/client-data?id=`       | Datos de un cliente en JSON (derecho de acceso, RGPD).                                                                                                                                                           |
| POST   | `/api/admin`                 | Acciones: `book`, `change`, `client`, `anonymize` (confirmación `ANONIMIZAR`), `config`, `message`, `conversation`, `broadcast`, `waitlist`, `clear` (confirmación `VACIAR`), `sample` (confirmación `EJEMPLO`). |
| POST   | `/api/auth/login`            | Formulario con `password`; crea la cookie de sesión.                                                                                                                                                             |
| POST   | `/api/auth/logout`           | Cierra la sesión.                                                                                                                                                                                                |

## Seguridad

- **Acceso al panel:** contraseña en `PANEL_PASSWORD`, comparada en tiempo constante. La cookie `reservas_panel` (`HttpOnly`, `SameSite=Lax`, `Secure` con HTTPS) contiene una caducidad de 30 días firmada con HMAC-SHA256. La clave se deriva de `SESSION_SECRET` + contraseña: cambiar cualquiera invalida todas las sesiones.
- **Fuerza bruta:** 10 intentos fallidos cada 15 min por IP en el login (en memoria, un solo proceso).
- **Integración:** `/api/v1` exige `INTEGRATION_API_KEY` (comparada en tiempo constante); sin ella responde `503`. Cambiar o cancelar una cita desde n8n exige localizador y teléfono del cliente.
- **Validación:** todo lo que entra se valida con Zod; el texto libre se sanea (sin caracteres de control ni `< >`).
- **Cabeceras:** `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`; sin `X-Powered-By`.

## Bandeja de salida (WhatsApp)

El dominio nunca llama a servicios externos. Cuando el panel genera un mensaje para un cliente (respuesta en una conversación, confirmación de una cita creada en recepción, cambio o cancelación hecha por el negocio, oferta, lista de espera, recordatorio), lo añade a `outbox` dentro de la misma transacción (`src/domain/outbox.ts`). n8n lo recoge con `GET /api/v1/salida`, confirma con `POST /api/v1/salida/{id}` (con el id que devuelve WhatsApp) y después informa de la entrega y la lectura con `POST /api/v1/salida/estado`. Así un fallo de WhatsApp o de n8n nunca deja una cita a medias ni pierde un mensaje. Tras guardar, si hay mensajes nuevos, `src/server/integration.ts` avisa al webhook de n8n (sin datos personales).

Sin `INTEGRATION_API_KEY` no se encola nada y los mensajes quedan como «Simulado».

## Migraciones

`src/server/migrations/NNN_descripcion.sql` se aplican en orden al arrancar y se registran en `schema_migrations`. Para un cambio de esquema, añade un archivo nuevo con el siguiente número; no modifiques uno ya publicado.

Al añadir un campo a un tipo de `State`: nueva migración con la columna, y su línea en `src/server/repository.ts`. Si se olvida, `STORE_VERIFY` lo detecta en las pruebas.

**Actualizar desde la 2.0 o anteriores.** Esas versiones guardaban todo el negocio como un JSON en `business_state`. Al arrancar la 2.1 se importa automáticamente a las tablas nuevas (una sola vez) y la tabla antigua queda como `business_state_legacy`, por si hiciera falta volver atrás. Las copias de seguridad antiguas también se pueden restaurar: se importan igual al arrancar.

## Decisiones heredadas de la demo

- La disponibilidad y los precios los calcula **siempre este servidor**: el agente de n8n los consulta por la API y no puede inventarlos.
- El panel se actualiza por **sondeo** (cada 3 s con la pestaña visible, preguntando solo si cambió la revisión) en lugar de WebSockets: más simple de desplegar detrás de cualquier proxy.
- Zona horaria fija **Europe/Madrid** (`src/domain/time.ts`).
