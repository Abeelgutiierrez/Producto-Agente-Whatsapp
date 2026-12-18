# Copias de seguridad

Toda la información de un negocio (configuración, equipo, clientes, citas y conversaciones de WhatsApp) está en un único archivo SQLite: `/app/data/reservas.db` en Docker. Si ese archivo se pierde o se estropea y no hay copia, se pierde el negocio entero. Por eso la aplicación hace las copias **sola**, las **comprueba**, las **cifra** y las guarda **fuera del servidor**.

## Qué hace la aplicación

Cada día a las **03:30** (hora de Madrid, `BACKUP_TIME`), sin cron ni tareas en Easypanel:

1. **Copia en caliente.** Usa la copia en línea de SQLite: es consistente aunque haya reservas entrando en ese momento.
2. **Comprobación.** Revisa la integridad de SQLite y de las relaciones entre tablas, y que el archivo sea de ANAX Reservas. Una copia dañada no se guarda.
3. **Compresión y cifrado.** Comprime con gzip (unas 8 veces menos) y cifra con AES-256-GCM a partir de `BACKUP_ENCRYPTION_KEY`. Si alguien modifica un solo byte, o la clave no es la correcta, la copia no se abre: nunca se restaura una copia alterada.
4. **Simulacro de restauración.** Descifra y abre la copia recién hecha, y comprueba que contiene lo mismo que la base de datos (clientes, citas, conversaciones y versión).
5. **Copia en el servidor**, en `/app/data/backups`.
6. **Copia en la nube** (almacenamiento compatible con S3). Después la vuelve a descargar y compara su huella (SHA-256) con la original.
7. **Limpieza.** Conserva todas las copias de las últimas 48 horas, más **14 diarias, 8 semanales y 12 mensuales**: un año de historial en unas 36 copias.
8. **Registro.** Anota el resultado en `/app/data/backups/estado.json`, que es lo que muestra el panel.

Además:

- Si la aplicación estaba parada a la hora de la copia, la hace en cuanto arranca.
- Si una copia falla, lo reintenta cada hora hasta que sale bien.
- Si falla la nube, la copia local se guarda igualmente y el panel avisa en rojo.

Una copia de un negocio con un año de datos (unas 1.000 citas) ocupa unos 200 KB. Un año de historial cabe holgado en cualquier plan gratuito.

### Dónde se ve

- **Panel → Configuración → Copias de seguridad automáticas.** Muestra la última copia, cuándo se hace, dónde se guarda, si está cifrada y cuántas se conservan. El botón **Hacer copia ahora** sirve, por ejemplo, antes de un cambio importante. El bloque se pone en ámbar si las copias solo están en el servidor y en rojo si fallan o llevan más de 30 horas sin hacerse.
- **`GET /api/health`** devuelve `"backups": "ok" | "solo-local" | "atrasada" | "error" | "sin-copias" | "desactivada"`. Con un monitor externo gratuito, como UptimeRobot con «palabra clave», puedes recibir un aviso cuando no diga `"ok"`.
- **Registro del servicio** (Easypanel → Logs). Las líneas empiezan por `[copias]`.

## Puesta en marcha (una vez por negocio)

### 1. Clave de cifrado

Genera una clave larga y aleatoria:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- Ponla en `BACKUP_ENCRYPTION_KEY`.
- **Guárdala también fuera del servidor**, en el gestor de contraseñas del equipo, con el nombre del negocio. Si se pierde el servidor y no tienes la clave, las copias de la nube no sirven de nada: nadie puede abrirlas, tampoco nosotros.
- No la cambies sin motivo. Las copias hechas con la clave anterior solo se abren con esa clave.

### 2. Almacenamiento en la nube (gratis)

Vale cualquier almacenamiento compatible con S3. Recomendado, **Backblaze B2**: tiene plan gratuito de 10 GB y región en la UE (Ámsterdam), lo que conviene por el RGPD. Comprueba sus condiciones actuales al darte de alta.

1. Crea la cuenta en backblaze.com → **B2 Cloud Storage** y elige la región **EU Central**.
2. **Buckets → Create a Bucket.**
   - Nombre único, por ejemplo `anax-copias-clinica-lola`.
   - **Private.**
   - Cifrado del servidor activado.
   - Apunta el **Endpoint**, por ejemplo `s3.eu-central-003.backblazeb2.com`.
3. **Application Keys → Add a New Application Key.**
   - Acceso **solo a ese bucket**.
   - Permisos **Read and Write**.
   - Copia el `keyID` y la `applicationKey`. Solo se muestra una vez.
4. Variables del servicio:

   ```env
   BACKUP_ENCRYPTION_KEY=<la clave del paso 1>
   BACKUP_S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
   BACKUP_S3_BUCKET=anax-copias-clinica-lola
   BACKUP_S3_ACCESS_KEY_ID=<keyID>
   BACKUP_S3_SECRET_ACCESS_KEY=<applicationKey>
   ```

5. Despliega y comprueba que aparece **Copias al día, cifradas y en la nube**: pulsa **Hacer copia ahora** o espera a la primera copia, que se hace al arrancar.

**Un bucket y una clave por negocio.** Si un servidor se viera comprometido, solo quedarían expuestas, y cifradas, las copias de ese negocio.

Otros proveedores:

| Proveedor     | `BACKUP_S3_ENDPOINT`                        | Región                                  |
| ------------- | ------------------------------------------- | --------------------------------------- |
| Backblaze B2  | `https://s3.<región>.backblazeb2.com`       | Se deduce sola                          |
| Cloudflare R2 | `https://<cuenta>.r2.cloudflarestorage.com` | `auto` (se deduce sola)                 |
| AWS S3        | `https://s3.<región>.amazonaws.com`         | Se deduce sola                          |
| Wasabi        | `https://s3.<región>.wasabisys.com`         | Se deduce sola                          |
| MinIO propio  | `https://minio.midominio.es`                | `BACKUP_S3_REGION` si no es `us-east-1` |

### 3. Modo reforzado contra borrados (opcional)

Si alguien entra en el servidor, podría usar la clave del almacenamiento para borrar también las copias de la nube. Para impedirlo:

- Crea la _Application Key_ **sin permiso de borrado**: en B2, solo `listBuckets`, `listFiles`, `readFiles` y `writeFiles`.
- Pon `BACKUP_S3_PRUNE=false`: la aplicación ya no borra copias en la nube.
- En el bucket, configura una **regla de ciclo de vida** que borre lo antiguo. En B2: _Lifecycle Settings → Keep prior versions for…_ o una regla personalizada de, por ejemplo, 400 días.
- Si el proveedor lo permite, activa **Object Lock** (copias inmutables durante N días).

### 4. Aviso por email si las copias se paran (recomendado)

El panel avisa en rojo, pero nadie lo mira a diario, y si se cae el servidor entero el panel tampoco se ve. Para cubrirlo hay un «interruptor de hombre muerto»: tras cada copia, la aplicación avisa a un servicio externo. Si un día no recibe el aviso, ese servicio te manda un email.

1. Crea una cuenta gratuita en [healthchecks.io](https://healthchecks.io). El plan gratuito incluye 20 comprobaciones.
2. **Add Check**, con un nombre como «Copias · Clínica Lola»:
   - **Period** 1 día y **Grace** 6 horas;
   - las notificaciones por email al equipo.
3. Copia su URL (`https://hc-ping.com/<uuid>`) en `BACKUP_PING_URL`.

Con cada copia correcta se envía un ping. Si falla, se envía `/fail` con el motivo y el email llega al momento. Si no llega nada en 30 horas (servidor caído, copias paradas, configuración rota…), también avisa. Vale igualmente un _push monitor_ de Uptime Kuma.

### 5. Guardar la clave y su huella

En el gestor de contraseñas, guarda **para cada negocio**:

- `BACKUP_ENCRYPTION_KEY`;
- su **huella**, que aparece en el panel en _Cifrado_ o con `node scripts/restore.mjs --huella`, por ejemplo `3f9a-c201`;
- el bucket, el endpoint y las claves de acceso del almacenamiento.

La huella sirve para comprobar, sin enseñar la clave, que la que tienes guardada es la que usa el servidor. Si alguien cambia la clave, el panel lo avisa: las copias anteriores solo se abren con la clave antigua.

## Restaurar

La copia se restaura en dos pasos para que funcione en Docker y Easypanel, donde no se puede ejecutar nada con la aplicación parada:

1. **Con la aplicación en marcha:** se prepara la copia. Se descarga, se descifra y se comprueba. La base de datos en uso no se toca.
2. **Al reiniciar:** antes de abrir la base de datos, la aplicación la cambia por la copia preparada. **La actual no se borra**: queda como `reservas.db.antes-de-restaurar-<fecha>`.

En Easypanel, abre la **consola** del servicio (pestaña _Console_). En Docker, usa `docker exec -it <contenedor> sh`. Después:

```bash
node scripts/restore.mjs --lista                 # copias locales y en la nube
node scripts/restore.mjs --comprobar ultima      # la abre y la comprueba (no toca nada)
node scripts/restore.mjs ultima                  # la deja preparada
```

Después, **Restart** del servicio. En el log aparece `[copias] Base de datos restaurada…`.

- En lugar de `ultima` se puede indicar una copia concreta de `--lista`: `reservas-20261218-023000.db.gz.enc` (local) o `nube:reservas-20261218-023000.db.gz.enc` (nube).
- Para anular una restauración preparada antes de reiniciar: `node scripts/restore.mjs --cancelar`.
- Sin Docker y **con la aplicación parada**: `node scripts/restore.mjs ultima --aplicar-ya`.
- Para revisar una copia en otro equipo: `node scripts/restore.mjs --exportar <copia> copia.db`. Hacen falta las variables de la clave y, si está en la nube, las del almacenamiento.

### Si se pierde el servidor

1. Despliega la aplicación en un servidor nuevo, como siempre (ver [DESPLIEGUE.md](DESPLIEGUE.md)), con **las mismas** `BACKUP_ENCRYPTION_KEY` y `BACKUP_S3_*`.
2. Al arrancar sin base de datos y ver copias en la nube, la aplicación **pausa las copias automáticas**. Si no lo hiciera, la primera copia sería de un negocio vacío y pasaría a ser «la última». El panel lo indica en rojo.
3. En la consola: `node scripts/restore.mjs ultima` y **Restart**. Las copias automáticas se reanudan solas.
4. Si de verdad quieres empezar de cero, pulsa **Hacer copia ahora** en el panel.

### Simulacro de desastre completo

`scripts/simulacro-desastre.mjs` comprueba de principio a fin, en un equipo con Docker, que se puede recuperar un negocio tras perder el servidor:

1. Construye la imagen de producción y la arranca con un almacenamiento S3 real (Garage, servidor S3 de código abierto; la imagen ocupa 12 MB).
2. Hace la copia y la sube.
3. **Destruye el servidor y su volumen.**
4. Levanta uno nuevo y vacío, restaura desde la nube y comprueba que los datos son exactamente los mismos, que las copias se reanudan y que con otra clave no se abre.

```bash
node scripts/simulacro-desastre.mjs
```

Al terminar borra todo lo que ha creado. Conviene repetirlo tras cambios en el código de copias o en el Dockerfile.

Último resultado: **superado** el 18-12-2026. Restauró 70 clientes, 976 citas y 369 conversaciones idénticas en un servidor nuevo, con una copia cifrada de 143 KB.

### Simulacro en el servidor real (recomendado cada 3 meses)

Una copia que nunca se ha restaurado no está probada del todo. Cada 3 meses, ejecuta en la consola:

```bash
node scripts/restore.mjs --comprobar ultima
```

Debe mostrar el número de clientes y citas esperado. La aplicación ya hace este mismo simulacro con cada copia nueva, pero esta prueba confirma también que **la clave guardada fuera** y el acceso a la nube siguen funcionando.

## Variables

| Variable                      | Por defecto                               | Qué hace                                                                                |
| ----------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `BACKUP_TIME`                 | `03:30`                                   | Hora de la copia diaria (Madrid). `off` la desactiva. En desarrollo, solo si se define. |
| `BACKUP_ENCRYPTION_KEY`       | (vacía)                                   | Clave de cifrado, de 20 caracteres o más. Obligatoria para usar la nube.                |
| `BACKUP_DIR`                  | `backups` (`/app/data/backups` en Docker) | Carpeta de las copias locales y de `estado.json`.                                       |
| `BACKUP_KEEP_DAILY`           | `14`                                      | Copias diarias que se conservan (antes `BACKUP_KEEP`, que se sigue aceptando).          |
| `BACKUP_KEEP_WEEKLY`          | `8`                                       | Copias semanales.                                                                       |
| `BACKUP_KEEP_MONTHLY`         | `12`                                      | Copias mensuales.                                                                       |
| `BACKUP_S3_ENDPOINT`          | (vacía)                                   | Dirección del almacenamiento (`https://…`).                                             |
| `BACKUP_S3_BUCKET`            | (vacía)                                   | Bucket.                                                                                 |
| `BACKUP_S3_ACCESS_KEY_ID`     | (vacía)                                   | Id de la clave de acceso.                                                               |
| `BACKUP_S3_SECRET_ACCESS_KEY` | (vacía)                                   | Secreto de la clave de acceso.                                                          |
| `BACKUP_S3_REGION`            | Se deduce del endpoint                    | Región de la firma, si no se deduce.                                                    |
| `BACKUP_S3_PREFIX`            | `anax-reservas/`                          | Carpeta dentro del bucket.                                                              |
| `BACKUP_PING_URL`             | (vacía)                                   | Aviso externo (Healthchecks.io): ping tras cada copia, `/fail` si falla.                |
| `BACKUP_S3_PRUNE`             | `true`                                    | `false`: la aplicación no borra copias de la nube (modo reforzado).                     |

Si la configuración está incompleta, por ejemplo con almacenamiento pero sin clave de cifrado, la aplicación **no hace copias automáticas**. Lo indica en el log y en rojo en el panel, para que no pase desapercibido.

## Protección de datos

- Las copias contienen datos personales. Van cifradas, en la UE y se conservan como máximo 12 meses.
- Anonimizar a un cliente o borrar conversaciones antiguas no cambia las copias ya hechas: esos datos desaparecen de ellas cuando caducan, como mucho en 12 meses. Indícalo en la política de privacidad del negocio («las copias de seguridad se conservan hasta 12 meses»).
- Si se restaura una copia antigua, hay que volver a aplicar las anonimizaciones hechas después de la fecha de esa copia.

## Cómo está hecho (para desarrollo)

| Archivo                                     | Qué contiene                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/server/backup/archive.ts`              | Copia en caliente, comprobación, compresión y cifrado (formato `ANAXBAK1`).    |
| `src/server/backup/s3.ts`                   | Cliente S3 mínimo con firma AWS Signature V4, sin dependencias.                |
| `src/server/backup/retention.ts`            | Qué copias se conservan.                                                       |
| `src/server/backup/run.ts`                  | Una copia completa y su registro (`estado.json`).                              |
| `src/server/backup/restore.ts`              | Restauración en dos pasos.                                                     |
| `src/server/backup/scheduler.ts`            | Copia diaria dentro de la aplicación y protección de las instalaciones nuevas. |
| `src/instrumentation.ts`                    | Al arrancar: aplica la restauración preparada e inicia las copias.             |
| `scripts/backup.mjs`, `scripts/restore.mjs` | Línea de comandos.                                                             |

Los módulos de `src/server/backup` se ejecutan también fuera de Next.js: los scripts los cargan con Node 24, que entiende TypeScript directamente. Por eso solo usan imports relativos con extensión `.ts`. Las pruebas están en `tests/backup.test.ts`:

- firma comprobada con los ejemplos oficiales de AWS;
- cifrado y detección de manipulación;
- conservación y hora de la copia;
- copia, subida, restauración e instalación nueva contra un S3 simulado.
