// Copia automática diaria dentro de la propia aplicación (no hace falta cron en
// el servidor ni en Easypanel). Arranca desde src/instrumentation.ts.
//
// - Cada día a BACKUP_TIME (hora de Madrid; 03:30 por defecto).
// - Si la aplicación estaba parada a esa hora, la hace en cuanto arranca.
// - Si falla, lo reintenta cada hora hasta que salga bien.
import fs from "node:fs";
import { backupConfig, type BackupConfig } from "./config.ts";
import {
  readStatus,
  remoteBackups,
  runBackup,
  writeStatus,
  type BackupStatus,
} from "./run.ts";
import { applyPendingRestore } from "./restore.ts";

const RETRY_MS = 3600_000;

function offsetMinutes(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** Momento de hoy (en la zona del negocio) en que toca la copia. */
export function todaySlot(now: Date, time: string, timeZone: string) {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [y, m, d] = day.split("-").map(Number);
  const [h, i] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, i);
  let utc = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  // Ajuste en los días de cambio de hora.
  utc = guess - offsetMinutes(new Date(utc), timeZone) * 60000;
  return new Date(utc);
}

/** ¿Toca hacer copia ahora? */
export function isDue(
  now: Date,
  time: string,
  timeZone: string,
  status: BackupStatus,
) {
  const slot = todaySlot(now, time, timeZone);
  const attempt = status.lastAttempt;
  if (!attempt) return true; // Nunca se ha hecho: la primera, al arrancar.
  const last = Date.parse(attempt.at);
  if (!attempt.ok) return now.getTime() - last >= RETRY_MS;
  if (now < slot) {
    // Todavía no es la hora de hoy: solo si ayer no se llegó a hacer.
    const yesterday = slot.getTime() - 86400_000;
    return last < yesterday;
  }
  return last < slot.getTime();
}

let configError: string | null = null;
/** Error de configuración de las copias (para mostrarlo en el panel). */
export const backupConfigError = () => configError;

export function loadBackupConfig(): BackupConfig | null {
  try {
    const config = backupConfig();
    configError = null;
    return config;
  } catch (error) {
    configError = (error as Error).message;
    return null;
  }
}

/** ¿Están activas las copias automáticas en este proceso? */
export function schedulerEnabled(config: BackupConfig | null) {
  if (!config?.time) return false;
  // En desarrollo y en las pruebas, solo si se pide expresamente.
  return (
    process.env.NODE_ENV === "production" || Boolean(process.env.BACKUP_TIME)
  );
}

/**
 * En una instalación nueva (sin base de datos al arrancar), si en la nube ya hay
 * copias, se pausan las automáticas: la primera sería de un negocio vacío y
 * pasaría a ser «la última» al restaurar. Devuelve true si se ha pausado.
 */
export async function guardFreshInstall(
  config: BackupConfig,
  freshDatabase: boolean,
  log: (message: string) => void,
) {
  if (!freshDatabase || !config.remote) return false;
  const status = readStatus(config);
  if (status.lastAttempt || status.restoredAt) return false;
  const remote = await remoteBackups(config);
  if (!remote.length) return false;
  status.awaitingRestore = {
    since: new Date().toISOString(),
    latest: remote[0].key.slice(config.remote.prefix.length),
    count: remote.length,
  };
  writeStatus(config, status);
  log(
    `ATENCIÓN: instalación nueva y ${remote.length} copias en la nube de una anterior. Copias automáticas en pausa hasta restaurar (node scripts/restore.mjs ultima) o hacer una copia manual.`,
  );
  return true;
}

/** Tras aplicar una restauración al arrancar: se reanudan las copias. */
export function markRestored(config: BackupConfig) {
  const status = readStatus(config);
  delete status.awaitingRestore;
  status.restoredAt = new Date().toISOString();
  writeStatus(config, status);
}

const state = globalThis as unknown as {
  anaxBackupTimer?: ReturnType<typeof setInterval>;
};

export function startBackupScheduler(
  options: { freshDatabase?: boolean } = {},
) {
  if (state.anaxBackupTimer) return;
  const config = loadBackupConfig();
  if (!config) {
    console.error(
      `[copias] Configuración no válida, NO se harán copias automáticas: ${configError}`,
    );
    return;
  }
  if (!schedulerEnabled(config)) {
    console.log("[copias] Copias automáticas desactivadas.");
    return;
  }
  const log = (message: string) => console.log(`[copias] ${message}`);
  let running = true;
  const guard = guardFreshInstall(config, Boolean(options.freshDatabase), log)
    .catch((error) => {
      log(
        `No se ha podido consultar la nube al arrancar: ${(error as Error).message}`,
      );
    })
    .finally(() => {
      running = false;
    });
  const tick = async () => {
    await guard;
    if (running) return;
    const status = readStatus(config);
    if (status.awaitingRestore) return;
    if (!isDue(new Date(), config.time!, config.timeZone, status)) return;
    running = true;
    try {
      await runBackup(config, { trigger: "automática", log });
    } catch {
      // Ya queda registrado en estado.json y en el log; se reintenta en una hora.
    } finally {
      running = false;
    }
  };
  state.anaxBackupTimer = setInterval(tick, 60_000);
  state.anaxBackupTimer.unref?.();
  setTimeout(tick, 15_000).unref?.();
  log(
    `Copia automática diaria a las ${config.time} (hora de Madrid)${config.remote ? `, en la nube: ${config.remote.endpoint}/${config.remote.bucket}/${config.remote.prefix}` : ", solo en este servidor"}${config.encryptionKey ? ", cifrada" : ", SIN cifrar"}.`,
  );
}

/**
 * Al arrancar el servidor (src/instrumentation.ts), antes de abrir la base de
 * datos: aplica una restauración preparada y pone en marcha las copias.
 */
export function startBackups() {
  const config = loadBackupConfig();
  if (config && applyPendingRestore(config.databasePath)) markRestored(config);
  // Sin base de datos al arrancar: instalación nueva (ver guardFreshInstall).
  const freshDatabase = config ? !fs.existsSync(config.databasePath) : false;
  startBackupScheduler({ freshDatabase });
}
