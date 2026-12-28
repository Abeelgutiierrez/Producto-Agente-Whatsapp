#!/bin/sh
# Arranque del contenedor. El volumen de datos puede llegar como carpeta de root
# (Easypanel, montajes de carpetas del servidor) y la aplicación corre como
# «node»: se le da la carpeta y se dejan los permisos de root antes de arrancar.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/data
  find /app/data ! -user node -exec chown -h node:node {} + ||
    echo "[arranque] No se han podido cambiar los permisos de /app/data." >&2
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
