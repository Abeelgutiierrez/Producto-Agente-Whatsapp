<div align="center">

# ANAX Reservas

**Panel de gestión de citas para pequeños negocios, conectado a un agente de WhatsApp en n8n.**

Clínicas, talleres, peluquerías y centros de estética: los clientes reservan, cambian o cancelan por WhatsApp con el agente (n8n), y el negocio lo ve y lo gestiona todo al instante en su panel.

![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-listo-2496ED?logo=docker&logoColor=white)

</div>

---

## Índice

- [Qué es](#qué-es)
- [Capturas](#capturas)
- [Funcionalidades](#funcionalidades)
- [Arranque rápido (desarrollo)](#arranque-rápido-desarrollo)
- [Variables de entorno](#variables-de-entorno)
- [Poner en marcha para un negocio](#poner-en-marcha-para-un-negocio)
- [Despliegue en producción](#despliegue-en-producción)
- [Copias de seguridad](#copias-de-seguridad)
- [Scripts disponibles](#scripts-disponibles)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Calidad y pruebas](#calidad-y-pruebas)
- [Limitaciones conocidas y hoja de ruta](#limitaciones-conocidas-y-hoja-de-ruta)
- [Documentación adicional](#documentación-adicional)

## Qué es

Este repositorio contiene **el producto** que se instala para cada negocio cliente. Es la versión limpia de la demo comercial (repositorio `Agente-Whatsapp`): sin landing, diagnóstico para anuncios, métricas de campañas ni sesiones de demo por visitante.

Cada instalación da servicio a **un único negocio** y tiene dos piezas:

| Ruta      | Para quién         | Qué es                                                                                                                                          |
| --------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `/panel`  | El negocio (dueño) | Panel privado con contraseña: hoy, agenda, conversaciones, clientes, informes y ajustes. La raíz `/` lleva directamente aquí.                   |
| `/api/v1` | n8n (WhatsApp)     | API de integración con clave: el agente de WhatsApp consulta huecos, reserva y registra conversaciones; el panel le pasa lo que hay que enviar. |

```text
 Cliente ──WhatsApp──► n8n (agente) ──/api/v1──► ANAX Reservas ◄── Panel del negocio (/panel)
         ◄──────────── n8n ◄── bandeja de salida ──┘
```

El agente de WhatsApp se ejecuta en n8n y usa esta API. Los flujos de n8n, listos para importar, están en [`n8n/`](n8n/README.md). No hay página pública de reservas; el canal del cliente es WhatsApp.

Diferencias con la demo:

| Demo (`Agente-Whatsapp`)                            | Producto (este repositorio)                                       |
| --------------------------------------------------- | ----------------------------------------------------------------- |
| Una demo aislada por visitante (cookie, 24 h)       | Un solo negocio por instalación, datos persistentes               |
| Reloj fijo a las 10:00 para repetir la presentación | Hora real del servidor (Europe/Madrid)                            |
| Panel abierto, sin contraseña                       | Panel y API de gestión protegidos con contraseña y sesión firmada |
| Datos ficticios, botón «Usar datos de prueba»       | Agenda vacía de partida (o datos de ejemplo si se pide)           |
| Landing, `/diagnostico`, `/metricas`, QR, vídeo     | Eliminados                                                        |
| Chat de WhatsApp simulado en la web                 | Eliminado: el agente real vive en n8n y usa `/api/v1`             |
| «Restablecer demo»                                  | Copia de seguridad, vaciar agenda con confirmación escrita        |

## Capturas

| Panel: Hoy                                    | En el móvil                                |
| --------------------------------------------- | ------------------------------------------ |
| ![Panel: Hoy](docs/screenshots/panel-hoy.png) | ![Móvil](docs/screenshots/panel-movil.png) |

| Agenda                                       | Conversaciones                                               |
| -------------------------------------------- | ------------------------------------------------------------ |
| ![Agenda](docs/screenshots/panel-agenda.png) | ![Conversaciones](docs/screenshots/panel-conversaciones.png) |

| Clientes                                         | Informes                                         |
| ------------------------------------------------ | ------------------------------------------------ |
| ![Clientes](docs/screenshots/panel-clientes.png) | ![Informes](docs/screenshots/panel-informes.png) |

> Las capturas usan datos de ejemplo ficticios (`SAMPLE_DATA=true`). Se regeneran con `npm run screenshots`.

## Funcionalidades

**Para el negocio (`/panel`)**

- **Hoy:** actividad del agente de WhatsApp, línea del día por profesional, lo que necesita atención y actividad reciente.
- **Agenda:** vista de día/semana, filtros, crear en un hueco, arrastrar para mover, estados, notas e historial de cambios.
- **Conversaciones:** transcripción de cada conversación, escaladas pendientes, respuestas del negocio y lista de espera.
- **Clientes:** búsqueda, segmentos (nuevos, habituales, en riesgo, perdidos), ficha con historial y preferencias.
- **Informes:** impacto del agente, ingresos, tendencia, mapa de calor, desglose por profesional y recomendaciones.
- **¿Funciona bien WhatsApp?** (Informes). Muestra:
  - cuánto tarda el agente en responder y a cuántos mensajes responde;
  - cuántas conversaciones resuelve sin ayuda y cuántas acaban en una reserva, un cambio o una cancelación;
  - si los mensajes que envía el negocio salen, llegan y se leen, con los errores de WhatsApp explicados.

  Si un cliente se queda sin respuesta o los mensajes no salen, aparece en **Hoy → Necesita tu atención**.

- **Configuración:** datos del negocio y color, servicios y precios, equipo, horarios semanales, vacaciones/bloqueos, reglas de reserva (antelación, márgenes, cancelación) y textos de los mensajes.
- **Nueva cita / reprogramar** desde recepción (llamadas y visitas), con disponibilidad en tiempo real.
- Exportación a CSV (Excel) y copia de tablas; descarga de copia de seguridad completa.
- Aviso en pantalla cuando el agente de WhatsApp hace una reserva y resaltado de lo nuevo; se actualiza solo cada 3 s.

**Integración con WhatsApp vía n8n (`/api/v1`)**

- API REST con clave para que el agente de WhatsApp (en n8n) consulte el negocio y los huecos, reserve, cambie o cancele citas y registre las conversaciones en el panel.
- Bandeja de salida: respuestas del negocio, confirmaciones, recordatorios, cambios, cancelaciones, ofertas y avisos de lista de espera que n8n envía por WhatsApp y confirma.
- `atendidaPorPersona`: cuando el negocio responde desde el panel, el agente sabe que debe callar.
- Webhook opcional a n8n para enviar al instante. Contrato completo en [docs/API-N8N.md](docs/API-N8N.md) y [docs/openapi.yaml](docs/openapi.yaml).

**Técnicas**

- Disponibilidad calculada en el servidor y comprobada de nuevo dentro de una transacción al confirmar: dos reservas simultáneas nunca ocupan el mismo hueco.
- Operaciones idempotentes (clave de operación) y control de versión de cada cita.
- Sin API pública: todo exige sesión del panel o la clave de integración. Límite de intentos por IP en el acceso al panel.
- Base de datos SQLite con una tabla por entidad (citas, clientes, conversaciones, bandeja de salida…), claves foráneas, restricciones e índices; solo se escriben las filas que cambian. Esquema en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md#base-de-datos).
- Migraciones SQL versionadas, endpoint de salud (`/api/health`) e imagen Docker con `HEALTHCHECK`.

## Arranque rápido (desarrollo)

Requisitos: **Node.js 24** y npm. En Windows, clona el repositorio en una ruta corta (p. ej. `C:\dev\`): `better-sqlite3` se compila en la instalación y las rutas de más de 260 caracteres fallan.

```powershell
git clone https://github.com/Abeelgutiierrez/Producto-Agente-Whatsapp.git
cd Producto-Agente-Whatsapp
npm ci
Copy-Item .env.example .env.local   # en macOS/Linux: cp .env.example .env.local
```

Edita `.env.local` y pon al menos `PANEL_PASSWORD`. Para ver el panel lleno, añade `SAMPLE_DATA=true`. Después:

```powershell
npm run dev
```

- Panel del negocio: <http://localhost:3000> (redirige a `/panel`)
- API para n8n: <http://localhost:3000/api/v1> (requiere `INTEGRATION_API_KEY`)

La primera vez se crea `data/reservas.db` con los datos iniciales. Los datos de partida (`BUSINESS_NAME`, `BUSINESS_SECTOR`, `SAMPLE_DATA`) **solo se aplican si la base no existe**; para empezar de cero en local, borra la carpeta `data/`.

Para probar desde el móvil en la misma wifi, abre `http://IP-DEL-ORDENADOR:3000` (la IP sale con `ipconfig`).

## Variables de entorno

Todas están documentadas en [`.env.example`](.env.example).

| Variable                                 | Obligatoria | Por defecto         | Para qué sirve                                                                         |
| ---------------------------------------- | :---------: | ------------------- | -------------------------------------------------------------------------------------- |
| `PANEL_PASSWORD`                         |     Sí      | —                   | Contraseña del panel. Sin ella el panel muestra cómo configurarla.                     |
| `SESSION_SECRET`                         | Recomendada | —                   | Secreto para firmar las sesiones. Cambiarlo cierra todas las sesiones.                 |
| `BUSINESS_NAME`                          |     No      | `Mi negocio`        | Nombre inicial del negocio (después se edita en Configuración).                        |
| `BUSINESS_SECTOR`                        |     No      | `clinica`           | `clinica`, `taller`, `peluqueria` u `otro`: servicios y roles de partida.              |
| `SAMPLE_DATA`                            |     No      | `false`             | `true` carga clientes, citas e historial de ejemplo en la primera instalación.         |
| `DATABASE_PATH`                          |     No      | `data/reservas.db`  | Archivo SQLite. En Docker: `/app/data/reservas.db`.                                    |
| `BACKUP_ENCRYPTION_KEY`                  | Recomendada | —                   | Cifra las copias de seguridad. Obligatoria para subirlas a la nube.                    |
| `BACKUP_S3_*`                            | Recomendada | —                   | Almacenamiento S3 (p. ej. Backblaze B2) para las copias. Ver docs/COPIAS-DE-SEGURIDAD. |
| `BACKUP_TIME` / `BACKUP_DIR`             |     No      | `03:30` / `backups` | Hora de la copia diaria (`off` la desactiva) y carpeta de las copias locales.          |
| `PORT`                                   |     No      | `3000`              | Puerto del servidor.                                                                   |
| `INTEGRATION_API_KEY`                    |     No      | —                   | Activa la API de n8n (`/api/v1`) y el envío real de mensajes del panel por WhatsApp.   |
| `N8N_WEBHOOK_URL` / `N8N_WEBHOOK_SECRET` |     No      | —                   | Webhook de n8n al que se avisa cuando hay mensajes para enviar.                        |
| `REMINDER_HOURS`                         |     No      | `24`                | Horas antes de la cita para el recordatorio por WhatsApp (`0` lo desactiva).           |
| `CONVERSATION_RETENTION_MONTHS`          |     No      | `24`                | Meses que se guardan las conversaciones de WhatsApp sin actividad (`0` = sin límite).  |
| `FIXED_NOW`                              |     No      | —                   | Congela el reloj (ISO). **Solo para pruebas automáticas.**                             |

## Poner en marcha para un negocio

Resumen (la guía completa, con checklist, está en [docs/ALTA-NUEVO-CLIENTE.md](docs/ALTA-NUEVO-CLIENTE.md)):

1. Recoger los datos del negocio: servicios con duración y precio, equipo, horarios, vacaciones, política de cancelación y textos.
2. Desplegar una instancia nueva (una por negocio) con su `PANEL_PASSWORD`, `SESSION_SECRET`, `BUSINESS_NAME` y `BUSINESS_SECTOR`.
3. Entrar en `/panel` → **Configuración** y dejar servicios, equipo, horarios y reglas como los del negocio.
4. Configurar dominio con HTTPS y copias de seguridad automáticas.
5. Conectar WhatsApp: definir `INTEGRATION_API_KEY` (y `N8N_WEBHOOK_URL`) y importar en n8n los flujos de [n8n/](n8n/README.md).
6. Hacer una reserva de prueba escribiendo al WhatsApp del negocio, comprobarla en el panel y cancelarla.
7. Entregar al negocio el acceso al panel (`/panel`) y su contraseña por un canal seguro.

## Despliegue en producción

La guía detallada está en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md). Resumen:

**Easypanel (recomendado)**

1. Proyecto nuevo → servicio **App** → Source: **GitHub**, este repositorio, rama `main`.
2. Build: **Dockerfile**.
3. Environment: `PANEL_PASSWORD`, `SESSION_SECRET`, `BUSINESS_NAME`, `BUSINESS_SECTOR`.
4. Mounts: **Volume** con mount path `/app/data` (sin esto se pierden los datos en cada despliegue).
5. Domains: dominio del cliente apuntando al puerto **3000** con HTTPS.
6. Deploy.

**Docker Compose (servidor propio)**

```bash
cp .env.example .env   # y rellena los valores
docker compose up -d --build
```

Comprobación: `curl http://localhost:3000/api/health` → `{"status":"ok","whatsapp":"ok","backups":"ok"}`. `whatsapp` vale `ok`, `atencion`, `problema`, `sin-datos` o `desactivado`, y `backups` dice cómo van las copias. Un monitor externo (por ejemplo UptimeRobot con palabra clave) puede avisar cuando `whatsapp` ponga `problema` o las copias no estén al día.

> Ejecuta **un solo contenedor por base de datos**: SQLite y los límites de peticiones están pensados para un único proceso.

## Copias de seguridad

- **Automáticas:** la aplicación hace cada día una copia comprobada, comprimida y **cifrada**, y la sube a un almacenamiento S3 (Backblaze B2, Cloudflare R2…). Conserva 14 diarias, 8 semanales y 12 mensuales, sin cron. El estado se ve en **Configuración → Copias de seguridad automáticas**, junto al botón **Hacer copia ahora**.
- **Restaurar:** `node scripts/restore.mjs ultima` y reiniciar. La base de datos anterior se conserva.
- **Desde el panel:** **Descargar copia** (JSON completo, útil para auditoría o migraciones).
- Todo el detalle está en [docs/COPIAS-DE-SEGURIDAD.md](docs/COPIAS-DE-SEGURIDAD.md).

## Scripts disponibles

| Comando               | Qué hace                                                            |
| --------------------- | ------------------------------------------------------------------- |
| `npm run dev`         | Servidor de desarrollo (escucha también en la red local).           |
| `npm run build`       | Compilación de producción (`.next/standalone`).                     |
| `npm start`           | Arranca la compilación de producción.                               |
| `npm run check`       | Lint + tipos + pruebas unitarias (lo mínimo antes de cada commit).  |
| `npm test`            | Pruebas de reglas e integración (Vitest).                           |
| `npm run test:e2e`    | Pruebas de navegador (Playwright, puerto 3100, base `data/e2e.db`). |
| `npm run lint`        | ESLint.                                                             |
| `npm run typecheck`   | TypeScript sin emitir.                                              |
| `npm run format`      | Prettier.                                                           |
| `npm run backup`      | Copia de seguridad ahora (comprobada, cifrada y a la nube).         |
| `npm run restore`     | Ver, comprobar y restaurar copias (`-- --lista`, `-- ultima`).      |
| `npm run screenshots` | Regenera `docs/screenshots` (ver cabecera del script).              |

## Estructura del proyecto

```text
.
├── src/
│   ├── app/                    # Rutas de Next.js (App Router)
│   │   ├── page.tsx            # /        → redirige a /panel
│   │   ├── panel/              # /panel   → acceso + panel del negocio
│   │   └── api/
│   │       ├── [...path]/      # API interna del panel (requiere sesión)
│   │       ├── v1/             # API de integración para n8n (WhatsApp)
│   │       ├── auth/           # login / logout del panel
│   │       └── health/         # comprobación de salud
│   ├── components/
│   │   ├── booking-flow.tsx    # Nueva cita / reprogramar (recepción)
│   │   ├── panel.tsx           # Estructura del panel (navegación, avisos, sondeo)
│   │   ├── business/           # Secciones del panel: hoy, agenda, clientes…
│   │   └── settings.tsx        # Configuración del negocio
│   ├── domain/                 # Reglas de negocio puras (sin E/S): tipos,
│   │                           # disponibilidad, operaciones, informes, seed,
│   │                           # integración n8n y bandeja de salida…
│   ├── server/                 # SQLite, migraciones, autenticación, límites,
│   │                           # clave de API y webhook de n8n
│   ├── config/agent.ts         # Parámetros del agente (minutos ahorrados)
│   └── lib/http.ts             # Cliente HTTP del navegador
├── tests/                      # Pruebas unitarias y de integración (Vitest)
├── e2e/                        # Pruebas de navegador (Playwright + axe-core)
├── scripts/                    # backup.mjs, restore.mjs, capture-screenshots.mjs
├── docs/                       # Documentación y capturas
├── Dockerfile · docker-compose.yml · .env.example
└── .github/                    # CI, Dependabot y plantillas
```

La arquitectura (modelo de datos, API, seguridad y decisiones) está explicada en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Calidad y pruebas

```powershell
npm run check
npx playwright install chromium
npm run test:e2e
npm run build
```

- **82 pruebas** de reglas e integración: disponibilidad, reservas concurrentes, idempotencia, cambios y cancelaciones, configuración, informes, almacén, migraciones, copias, sesiones, límites, API de n8n, bandeja de salida, RGPD y flujos de n8n.
- **10 pruebas de navegador**: reserva del agente de WhatsApp con aviso en el panel, flujo completo de la API de n8n, reservas simultáneas, recepción (crear, reprogramar, cancelar), configuración, flujos de n8n ejecutados contra la API, acceso al panel y accesibilidad (WCAG 2 A/AA con axe-core) en escritorio, tablet y móvil.
- La [CI de GitHub](.github/workflows/ci.yml) ejecuta lint, tipos, pruebas, build, pruebas de navegador y la imagen Docker en cada push y pull request.

## Limitaciones conocidas y hoja de ruta

Lo más importante antes de vender:

- **WhatsApp depende de n8n.** Este repositorio no habla directamente con WhatsApp: expone la API (`/api/v1`) para que n8n lo haga. Sin `INTEGRATION_API_KEY` el panel funciona (citas a mano desde recepción), pero no entran reservas por WhatsApp y los mensajes quedan como simulados.
- **Un usuario por negocio** (una contraseña compartida), sin roles.
- Sin pagos, facturación ni historia clínica.

La lista completa y la propuesta de hoja de ruta están en [docs/LIMITACIONES-Y-HOJA-DE-RUTA.md](docs/LIMITACIONES-Y-HOJA-DE-RUTA.md).

## Documentación adicional

| Documento                                                                  | Contenido                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [docs/ALTA-NUEVO-CLIENTE.md](docs/ALTA-NUEVO-CLIENTE.md)                   | Checklist para implantar el producto en un negocio nuevo.          |
| [docs/IMPORTAR-PACIENTES.md](docs/IMPORTAR-PACIENTES.md)                   | Importar pacientes y citas del programa anterior (CSV).            |
| [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)                                   | Easypanel, Docker Compose, dominio, copias y actualizaciones.      |
| [docs/COPIAS-DE-SEGURIDAD.md](docs/COPIAS-DE-SEGURIDAD.md)                 | Copias automáticas cifradas en la nube y cómo restaurarlas.        |
| [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md)                               | Modelo de datos, API, seguridad y decisiones técnicas.             |
| [docs/API-N8N.md](docs/API-N8N.md)                                         | API de integración con n8n/WhatsApp: endpoints, ejemplos y flujos. |
| [docs/openapi.yaml](docs/openapi.yaml)                                     | Especificación OpenAPI 3.1 de `/api/v1`.                           |
| [docs/LIMITACIONES-Y-HOJA-DE-RUTA.md](docs/LIMITACIONES-Y-HOJA-DE-RUTA.md) | Qué no hace todavía y qué viene después.                           |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                         | Flujo de trabajo, ramas, versiones y convenciones.                 |
| [SECURITY.md](SECURITY.md)                                                 | Cómo informar de problemas de seguridad y buenas prácticas.        |

La documentación funcional de cada requisito (estado, decisiones, pruebas y pendientes), las tareas de Jira y las acciones pendientes de puesta en marcha están en Confluence, en el espacio de equipo [Anax Reservas (AR)](https://anaxai.atlassian.net/wiki/spaces/AR/overview).
| [CHANGELOG.md](CHANGELOG.md) | Historial de versiones. |

---

© ANAX. Software propietario: consulta [LICENSE](LICENSE).
