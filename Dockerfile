# syntax=docker/dockerfile:1
# Imagen de producción de ANAX Reservas (Easypanel, Coolify, Docker Compose o cualquier host con Docker).

FROM node:24-bookworm-slim AS deps
WORKDIR /app
# better-sqlite3 compila un módulo nativo si no encuentra binario precompilado.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
  NEXT_TELEMETRY_DISABLED=1 \
  PORT=3000 \
  HOSTNAME=0.0.0.0 \
  DATABASE_PATH=/app/data/reservas.db \
  BACKUP_DIR=/app/data/backups
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/src/server/migrations ./src/server/migrations
# Copias de seguridad: scripts/backup.mjs y restore.mjs usan los módulos .ts
# de src/server/backup (Node 24 los ejecuta directamente).
COPY --from=build --chown=node:node /app/scripts/backup.mjs /app/scripts/restore.mjs /app/scripts/usuario-datos.mjs ./scripts/
COPY --chmod=755 scripts/entrada-docker.sh /usr/local/bin/entrada-docker
COPY --from=build --chown=node:node /app/src/server/backup ./src/server/backup
RUN mkdir -p /app/data /app/public && chown node:node /app/data /app/public
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Arranca como root solo para dar a «node» la carpeta de datos (ver el script).
ENTRYPOINT ["entrada-docker"]
CMD ["node", "server.js"]
