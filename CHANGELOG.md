# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [SemVer](https://semver.org/lang/es/).

## [Sin publicar]

### Corregido

- **Arranque en Easypanel con el volumen de datos.** Si la carpeta montada en `/app/data` era de root, la aplicación no podía crear la base de datos (`/api/health` respondía 503). El contenedor ajusta ahora los permisos al arrancar y la aplicación sigue corriendo sin permisos de root. Los scripts de copias también funcionan bien desde la consola de root.
- La CI arranca la imagen con un volumen de root, además de construirla.

## [2.5.0] - 2026-12-22

### Añadido

- **Importar pacientes y citas (KAN-8).** Configuración → **Importar pacientes y citas**: se sube el CSV del programa anterior del negocio (o el que descarga el propio panel) y se pasa al panel una sola vez. Vista previa con lo que entra y las filas que no (con su motivo, descargable en CSV); copia de seguridad antes de guardar; sin duplicados (el paciente se reconoce por teléfono y nombre); solo citas futuras que caben en el horario; sin enviar mensajes a los pacientes. Guía en docs/IMPORTAR-PACIENTES.md.

## [2.4.0] - 2026-12-22

### Añadido

- **Gestión de errores del agente (KAN-7).** Si falla un paso de la respuesta, la conversación queda escalada en el panel con el motivo y el cliente recibe una disculpa; si falla el audio, el agente pide que lo escriba; cualquier otro fallo lo recoge un Error Trigger dentro del propio flujo y se avisa en el panel si `telefonoAvisos` está definido. Registrar mensajes se reintenta (sin duplicados gracias al `wamid`).
- **Copias de seguridad automáticas de verdad** (docs/COPIAS-DE-SEGURIDAD.md). La aplicación hace la copia diaria sola, sin cron (`BACKUP_TIME`, 03:30 por defecto). Cada copia:
  - se hace en caliente y se comprueba (integridad y relaciones);
  - se comprime y se **cifra** con AES-256-GCM (`BACKUP_ENCRYPTION_KEY`);
  - pasa un simulacro de restauración;
  - se sube a un almacenamiento compatible con S3 (Backblaze B2, Cloudflare R2, Wasabi, MinIO, AWS) y se verifica volviendo a descargarla.
- Conservación: todas las de las últimas 48 h, 14 diarias, 8 semanales y 12 mensuales, en el servidor y en la nube.
- Si falla, se reintenta cada hora. Si falla la nube, la copia local se guarda igualmente.
- **Restauración en dos pasos**, apta para Easypanel: `npm run restore` (`scripts/restore.mjs`) prepara la copia y se aplica al reiniciar. La base anterior se conserva.
- Al arrancar un servidor nuevo, si en la nube hay copias de otra instalación, las copias automáticas se pausan para no tapar «la última» con una copia vacía.
- **Aviso por email** si las copias fallan o dejan de hacerse (`BACKUP_PING_URL`, compatible con Healthchecks.io y Uptime Kuma).
- **Huella de la clave de cifrado** en el panel y en `restore.mjs --huella`, para comprobar la clave guardada sin mostrarla. Se avisa si la clave cambia.
- `scripts/simulacro-desastre.mjs`: simulacro completo con la imagen Docker y un S3 real (Garage). Destruye el servidor, restaura en uno nuevo y comprueba que los datos son idénticos.
- Panel → Configuración: bloque **Copias de seguridad automáticas** con el estado, avisos y el botón **Hacer copia ahora**. `/api/health` incluye `backups` para la monitorización externa.
- **¿Funciona bien WhatsApp?** (Informes, KAN-9). Muestra:
  - tiempo de respuesta del agente (mediana y 9 de cada 10) y porcentaje de mensajes respondidos;
  - conversaciones resueltas sin ayuda y con resultado (reserva, cambio o cancelación);
  - embudo de los mensajes del negocio (enviados, entregados y leídos);
  - errores de envío explicados con lo que hay que hacer.
- Frase de estado con el veredicto (todo bien, atención o problema) y acceso a la conversación afectada.
- **Hoy → Necesita tu atención:** avisa de clientes a los que el agente no ha respondido en más de 10 min y de mensajes que no salen por WhatsApp. No cuenta las despedidas que no piden respuesta.
- `/api/health` incluye `whatsapp` para que un monitor externo pueda avisar.

### Cambiado

- **La IA del agente pasa de OpenAI a Groq**, que tiene plan gratuito: el agente usa `openai/gpt-oss-120b` y los audios se transcriben con `whisper-large-v3-turbo`. Los dos modelos se eligen en el nodo **Config** (`modeloIA`, `modeloAudio`). La credencial `OpenAI account` se sustituye por `Groq account`.
- Nuevo nodo **Nombre del audio**: pone extensión al audio de WhatsApp, que Groq necesita para reconocer el formato.
- `BACKUP_KEEP` pasa a ser `BACKUP_KEEP_DAILY`. El nombre antiguo se sigue aceptando.
- Las copias nuevas se llaman `reservas-AAAAMMDD-HHMMSS.db.gz[.enc]`. Las antiguas `.db` se pueden seguir restaurando.

## [2.3.0] - 2026-12-17

### Añadido

- **Flujos de n8n listos para importar** (`n8n/`), conectados a la API: agente de WhatsApp (texto y audio, registro en el panel, agrupación de mensajes seguidos, herramientas de disponibilidad, reserva, cambio, cancelación y paso a una persona, estados de entrega) y bandeja de salida (texto libre o plantilla según el tipo, con confirmación del envío).
- El agente toma servicios, horario, normas y citas del cliente de la API en cada turno: lo que cambie el negocio en el panel se aplica sin tocar el prompt.
- Los flujos se generan desde `n8n/build.mjs` y `n8n/prompt-agente.md` (`npm run n8n:build`), sin claves ni ids de credenciales.
- Pruebas: los JSON están al día y sin secretos, y `e2e/n8n-flows.spec.ts` ejecuta sus nodos contra la API real.

## [2.2.0] - 2026-12-17

Cierra los pendientes de la base de datos que afectaban a la integración con n8n y a la protección de datos.

### Añadido

- **Mensajes de WhatsApp sin duplicados.** `POST /api/v1/mensajes` y la `conversacion` de `POST /api/v1/citas` aceptan el `id` de WhatsApp (`wamid`) de cada mensaje; si n8n lo reenvía, no se guarda dos veces (índice `UNIQUE`). La respuesta de `/mensajes` indica `nuevos` y `duplicados`.
- **Estado de entrega.** `POST /api/v1/salida/{id}` acepta `whatsappId` y el nuevo `POST /api/v1/salida/estado` recibe `entregado`, `leido` o `error` desde el webhook de estados de WhatsApp. El panel muestra «Entregado por WhatsApp» / «Leído por WhatsApp».
- **RGPD en la ficha del cliente:** «Descargar sus datos» (JSON con todo lo guardado) y «Anonimizar cliente» (borra sus datos personales y conversaciones y conserva las citas, sin datos personales, para los informes).
- **Conservación limitada:** las conversaciones de WhatsApp sin actividad se borran pasados `CONVERSATION_RETENTION_MONTHS` meses (24 por defecto; `0` = sin límite).
- Migración `003_whatsapp_rgpd.sql` (solo añade columnas e índices).

### Corregido

- Las ventanas de confirmación abiertas desde la ficha de un cliente quedaban detrás de ella.

## [2.1.0] - 2026-12-17

### Cambiado

- **Base de datos normalizada.** El negocio deja de guardarse como un único JSON (`business_state`) y pasa a 15 tablas SQLite: negocio, servicios, equipo, horarios, bloqueos, clientes, citas, historial, idempotencia, mensajes, lista de espera, conversaciones, mensajes de conversación y bandeja de salida. Con claves foráneas, `CHECK`, `UNIQUE` e índices.
- Cada operación escribe solo las filas que cambian (antes reescribía todo el negocio).
- El sondeo del panel solo consulta la revisión; el negocio completo se lee cuando hay cambios.

### Añadido

- Migración automática de instalaciones y copias anteriores (la tabla antigua se conserva como `business_state_legacy`).
- `STORE_VERIFY=1` en las pruebas: tras cada escritura se relee la base de datos y se compara con lo guardado.
- Pruebas de la base de datos: esquema, integridad, restricciones, escrituras mínimas, importación de datos antiguos y volumen (~19.000 citas).

## [2.0.0] - 2026-12-15

El producto es el **panel del negocio** más la **API para n8n**. El canal del cliente es WhatsApp (agente en n8n); se retira todo lo que en la demo simulaba ese canal en la web.

### Eliminado

- Página pública de reservas en `/` (chat de WhatsApp simulado, formulario y gestión de cita por localizador). `/` redirige ahora a `/panel`.
- API pública: `/api/config`, `/api/availability`, `/api/bookings`, `/api/manage`, `/api/conversations` y la variable `PUBLIC_WRITES_PER_IP_HOUR`.
- Estilos heredados de la demo y de la landing (≈4.000 líneas de CSS sin uso).

### Cambiado

- Toda la API interna exige sesión del panel; la única ruta abierta es `/api/health`.
- «Nueva cita» y «Reprogramar» del panel son ahora un flujo de recepción (textos para el personal, cliente existente o nuevo, procedencia y estado).
- El panel ya no enlaza a una página de reservas; el estado vacío explica cómo entran las reservas por WhatsApp.
- Pruebas de navegador reescritas sobre el panel y la API de n8n (reserva del agente con aviso en el panel, reservas simultáneas).

## [1.1.0] - 2026-12-15

### Añadido

- **API de integración `/api/v1` para n8n (WhatsApp)**, con clave `INTEGRATION_API_KEY`: negocio, disponibilidad, cliente por teléfono, reservar, consultar, cambiar y cancelar citas, y registro de conversaciones (con escalado y `atendidaPorPersona`).
- **Bandeja de salida**: respuestas del negocio, confirmaciones de reservas web y de recepción, cambios y cancelaciones del negocio, ofertas, lista de espera y recordatorios (`REMINDER_HOURS`), con confirmación de envío y reintentos.
- Aviso opcional a n8n por webhook (`N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`).
- El panel muestra «En cola / Enviado por WhatsApp» en lugar de «Simulado» cuando la integración está activa.
- Documentación `docs/API-N8N.md` y especificación `docs/openapi.yaml`.

### Cambiado

- CI: acciones de GitHub actualizadas a `checkout@v5` y `setup-node@v5`.

## [1.0.0] - 2026-12-15

Primera versión del producto, separada de la demo comercial (`Agente-Whatsapp`).

### Añadido

- Página pública de reservas en `/` con asistente de chat, formulario y gestión de cita.
- Panel del negocio en `/panel` protegido con contraseña (`PANEL_PASSWORD`) y sesión firmada de 30 días.
- Cierre de sesión y protección `401` de toda la API de gestión.
- Límite de peticiones por IP en el acceso, las reservas públicas y la consulta por localizador.
- Almacén de un solo negocio con migraciones SQL versionadas.
- Configuración inicial por variables (`BUSINESS_NAME`, `BUSINESS_SECTOR`, `SAMPLE_DATA`).
- Copias de seguridad: `npm run backup` (SQLite en caliente con rotación) y descarga JSON desde el panel.
- `/api/health`, `HEALTHCHECK` en Docker, `docker-compose.yml` y cabeceras de seguridad.
- «Hablar con una persona» pide nombre y teléfono reales.
- CI en GitHub Actions (lint, tipos, pruebas, build, e2e y Docker), Dependabot y plantillas.
- Documentación: README, alta de cliente, despliegue, arquitectura, limitaciones y hoja de ruta.

### Cambiado respecto a la demo

- Hora real del servidor en lugar del reloj fijo de demostración.
- Agenda vacía de partida; los datos de ejemplo solo con `SAMPLE_DATA=true` o desde Configuración.
- Localizador `RS-XXXXXX`; base de datos `data/reservas.db` (`DATABASE_PATH`).
- «Restablecer demo» sustituido por copia de seguridad y vaciado con confirmación escrita.

### Eliminado

- Landing comercial y landings por sector, `/diagnostico`, `/metricas`, formulario de contacto, analítica de embudo, QR, vídeo, sesiones de demo por visitante, pantalla de elección de sector, vista simultánea y llamadas a la acción comerciales.
