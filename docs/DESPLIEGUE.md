# Despliegue y operación

ANAX Reservas se distribuye como **imagen Docker** (ver [`Dockerfile`](../Dockerfile)). Cualquier plataforma que construya un Dockerfile y monte un volumen persistente sirve.

Reglas generales:

- **Una instalación por negocio**, con su propio volumen de datos y su dominio.
- **Un solo contenedor por base de datos** (no escalar en réplicas).
- El volumen **`/app/data`** es obligatorio: contiene `reservas.db` y las copias.
- Siempre detrás de **HTTPS** (la cookie del panel se marca `Secure` cuando la petición llega por HTTPS, también tras un proxy con `X-Forwarded-Proto`).

## Easypanel

1. **Create project** (p. ej. `cliente-peluqueria-lola`) → **+ Service → App**.
2. **Source → GitHub**: este repositorio, rama `main` (o una etiqueta de versión, p. ej. `v1.0.0`).
3. **Build → Dockerfile**, ruta `Dockerfile`.
4. **Environment**:

   ```env
   PANEL_PASSWORD=...
   SESSION_SECRET=...
   BUSINESS_NAME=Peluquería Lola
   BUSINESS_SECTOR=peluqueria
   ```

5. **Mounts → Add Volume**: name `data`, mount path **`/app/data`**.
6. **Domains**: añade el dominio del cliente → puerto **3000**, HTTPS activado.
7. **Deploy**. Comprueba `https://<dominio>/api/health`.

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

`scripts/backup.mjs` hace una copia consistente de SQLite en caliente y conserva las `BACKUP_KEEP` más recientes (30 por defecto).

| Entorno      | Comando                                                    | Destino por defecto |
| ------------ | ---------------------------------------------------------- | ------------------- |
| Docker       | `docker exec <contenedor> node scripts/backup.mjs`         | `/app/data/backups` |
| Node / local | `npm run backup` o `node scripts/backup.mjs /ruta/destino` | `./backups`         |

Programa una copia diaria:

- **Easypanel:** usa el cron del servidor (abajo) apuntando al contenedor del servicio, o la función de tareas programadas de tu versión de Easypanel si la tiene, con `node scripts/backup.mjs`.
- **Linux (cron del host):**

  ```cron
  30 3 * * * docker exec reservas-cliente-reservas-1 node scripts/backup.mjs
  ```

Las copias dentro del volumen protegen frente a errores humanos, **no** frente a la pérdida del servidor: sincronízalas también fuera (S3, Backblaze, otro servidor…).

Además, desde el panel (**Configuración → Datos y copias de seguridad → Descargar copia**) se obtiene un JSON completo del estado.

### Restaurar una copia

1. Detén la aplicación (`docker compose stop` o _Stop_ en Easypanel).
2. Guarda aparte el `reservas.db` actual por si acaso.
3. Copia el archivo de la copia (`reservas-AAAA-MM-DD-HHMM.db`) como `/app/data/reservas.db` y borra `reservas.db-wal` y `reservas.db-shm` si existen.
4. Arranca de nuevo y comprueba el panel.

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

| Síntoma                                         | Causa probable y solución                                                          |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| El panel dice «Falta configurar el acceso»      | No está definida `PANEL_PASSWORD`.                                                 |
| Los datos desaparecen tras desplegar            | Falta el volumen en `/app/data`.                                                   |
| Tras entrar, el panel vuelve a pedir contraseña | Se ha cambiado `PANEL_PASSWORD`/`SESSION_SECRET`, o el proxy no reenvía la cookie. |
| `npm ci` falla en Windows compilando SQLite     | Ruta demasiado larga: clona el repositorio en una ruta corta (`C:\dev\…`).         |
| `database is locked`                            | Hay dos procesos usando el mismo archivo. Deja solo uno.                           |
