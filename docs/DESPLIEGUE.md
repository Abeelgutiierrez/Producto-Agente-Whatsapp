# Despliegue y operación

ANAX Reservas se distribuye como **imagen Docker** (ver [`Dockerfile`](../Dockerfile)). Cualquier plataforma que construya un Dockerfile y monte un volumen persistente sirve.

Reglas generales:

- **Una instalación por negocio**, con su propio volumen de datos y su dominio.
- **Un solo contenedor por base de datos** (no escalar en réplicas).
- El volumen **`/app/data`** es obligatorio: contiene `reservas.db` y las copias.
- Siempre detrás de **HTTPS** (la cookie del panel se marca `Secure` cuando la petición llega por HTTPS, también tras un proxy con `X-Forwarded-Proto`).

## Easypanel

1. **Create project** (p. ej. `cliente-peluqueria-lola`) → **+ Service → App**.
2. **Source → GitHub**: este repositorio, rama `main` (o una etiqueta de versión posterior a la `v2.5.0`).
3. **Build → Dockerfile**, ruta `Dockerfile`.
4. **Environment**:

   ```env
   PANEL_PASSWORD=...
   SESSION_SECRET=...
   BUSINESS_NAME=Peluquería Lola
   BUSINESS_SECTOR=peluqueria
   INTEGRATION_API_KEY=...
   BACKUP_ENCRYPTION_KEY=...
   ```

   `SESSION_SECRET`, `INTEGRATION_API_KEY` y `BACKUP_ENCRYPTION_KEY` son tres valores distintos; genera cada uno con `openssl rand -hex 32`. Sin `INTEGRATION_API_KEY` no entran reservas por WhatsApp, y `BACKUP_ENCRYPTION_KEY` debe guardarse también fuera del servidor. Para copias en la nube añade las variables `BACKUP_S3_*` ([más abajo](#copias-de-seguridad)).

5. **Mounts → Add Volume**: name `data`, mount path **`/app/data`**. Los permisos se ajustan solos al arrancar.
6. **Domains**: añade el dominio del cliente → puerto **3000**, HTTPS activado. Si el negocio no tiene dominio propio, usa el que Easypanel crea para el servicio (`https://<proyecto>-<servicio>.<id>.easypanel.host`): ya trae HTTPS y no hay que tocar DNS. Se puede cambiar por uno propio más tarde sin perder datos; solo hay que actualizar `apiBase` en n8n.
7. **Deploy** (una sola réplica). Comprueba que `https://<dominio>/api/health` responde `"status":"ok"`.

## Docker Compose (VPS propio)

```bash
git clone https://github.com/Abeelgutiierrez/Producto-Agente-Whatsapp.git reservas-cliente
cd reservas-cliente
cp .env.example .env      # rellena PANEL_PASSWORD, SESSION_SECRET, BUSINESS_NAME…
docker compose up -d --build
docker compose ps         # el estado debe pasar a "healthy"
```

Pon delante un proxy con HTTPS (Caddy, Traefik o Nginx + Let's Encrypt). Ejemplo mínimo con Caddy:

```caddyfile
reservas.minegocio.es {
  reverse_proxy localhost:3000
}
```

## Sin Docker (Node.js 24)

```bash
npm ci
npm run build
PANEL_PASSWORD=... SESSION_SECRET=... DATABASE_PATH=/var/lib/reservas/reservas.db npm start
```

Gestiona el proceso con systemd o pm2 y deja `DATABASE_PATH` fuera de la carpeta del código.

## Copias de seguridad

**La aplicación hace las copias sola**: no hace falta cron ni tareas programadas en Easypanel. Cada día a las 03:30 crea una copia comprobada, comprimida y cifrada en `/app/data/backups` y, si está configurado, la sube a un almacenamiento compatible con S3 (Backblaze B2 tiene 10 GB gratis). Conserva 14 diarias, 8 semanales y 12 mensuales.

Para cada negocio, configura en las variables del servicio:

```env
BACKUP_ENCRYPTION_KEY=<clave larga y aleatoria; guárdala también en el gestor de contraseñas>
BACKUP_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
BACKUP_S3_BUCKET=<un bucket por negocio>
BACKUP_S3_ACCESS_KEY_ID=<keyID>
BACKUP_S3_SECRET_ACCESS_KEY=<applicationKey>
BACKUP_PING_URL=https://hc-ping.com/<uuid>   # aviso por email si fallan (Healthchecks.io)
```

Comprueba en **Configuración → Copias de seguridad automáticas** que pone «Copias al día, cifradas y en la nube», o mira `/api/health`: debe incluir `"backups":"ok"`.

Paso a paso, proveedores, modo reforzado contra borrados, protección de datos y simulacros: **[COPIAS-DE-SEGURIDAD.md](COPIAS-DE-SEGURIDAD.md)**.

| Para…                 | Comando (consola del servicio en Easypanel o `docker exec -it <contenedor> sh`) |
| --------------------- | ------------------------------------------------------------------------------- |
| Hacer una copia ahora | `node scripts/backup.mjs` (o el botón **Hacer copia ahora** del panel)          |
| Ver el estado         | `node scripts/backup.mjs --estado`                                              |
| Ver las copias        | `node scripts/restore.mjs --lista`                                              |
| Comprobar una copia   | `node scripts/restore.mjs --comprobar ultima`                                   |

Desde el panel (**Configuración → Datos y copias de seguridad → Descargar copia**) también se obtiene un JSON completo del estado.

### Restaurar una copia

1. En la consola del servicio: `node scripts/restore.mjs ultima` (o el nombre de una copia de `--lista`). Descarga la copia, la descifra y la comprueba, y la deja preparada sin tocar la base de datos en uso.
2. **Restart** del servicio. Al arrancar se cambia la base de datos por la copia. La anterior queda como `reservas.db.antes-de-restaurar-<fecha>`.
3. Comprueba el panel.

Para anularla antes de reiniciar: `node scripts/restore.mjs --cancelar`. Si se ha perdido el servidor, sigue [COPIAS-DE-SEGURIDAD.md](COPIAS-DE-SEGURIDAD.md#si-se-pierde-el-servidor).

## Actualizar a una versión nueva

1. Lee el [CHANGELOG](../CHANGELOG.md): variables nuevas o pasos manuales.
2. Haz una copia de seguridad.
3. Despliega la nueva versión (Easypanel: _Deploy_; Compose: `git pull && docker compose up -d --build`).
4. Las migraciones de base de datos (`src/server/migrations`) se aplican solas al arrancar.
   - **De 2.1 a 2.2:** la migración 003 solo añade columnas; no hay pasos manuales. Variable nueva opcional: `CONVERSATION_RETENTION_MONTHS` (24 por defecto).
   - **De 2.0 o anteriores a 2.1:** al arrancar, los datos (antes un único JSON) se pasan solos a las tablas nuevas. La tabla antigua queda como `business_state_legacy`. Haz una copia de seguridad antes de actualizar, como siempre.
5. Comprueba `/api/health` y entra en el panel.

## Cambiar la contraseña del panel

Cambia `PANEL_PASSWORD` y vuelve a desplegar. Todas las sesiones abiertas se cierran automáticamente. Para cerrar sesiones sin cambiar la contraseña, cambia `SESSION_SECRET`.

## Solución de problemas

| Síntoma                                         | Causa probable y solución                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| El panel dice «Falta configurar el acceso»      | No está definida `PANEL_PASSWORD`.                                                          |
| Los datos desaparecen tras desplegar            | Falta el volumen en `/app/data`.                                                            |
| Tras entrar, el panel vuelve a pedir contraseña | Se ha cambiado `PANEL_PASSWORD`/`SESSION_SECRET`, o el proxy no reenvía la cookie.          |
| `npm ci` falla en Windows compilando SQLite     | Ruta demasiado larga: clona el repositorio en una ruta corta (`C:\dev\…`).                  |
| `unable to open database file` (health 503)     | La aplicación no puede escribir en `/app/data`: despliega una versión posterior a la 2.5.0. |
| `database is locked`                            | Hay dos procesos usando el mismo archivo. Deja solo uno.                                    |
