// Lo que el panel y /api/health muestran de las copias de seguridad.
// Nunca incluye claves: solo dónde se guardan y cómo van.
import { keyFingerprint } from "./archive.ts";
import {
  backupHealth,
  readStatus,
  runBackup,
  type BackupHealth,
} from "./run.ts";
import {
  backupConfigError,
  loadBackupConfig,
  schedulerEnabled,
} from "./scheduler.ts";

export type BackupOverview = {
  health: BackupHealth;
  scheduled: boolean;
  time: string | null;
  encrypted: boolean;
  /** Dónde se guardan fuera del servidor (proveedor y bucket), si hay. */
  remote: string | null;
  retention: { daily: number; weekly: number; monthly: number } | null;
  last: {
    at: string;
    bytes: number;
    encrypted: boolean;
    bookings: number;
    clients: number;
    uploadedAt: string | null;
  } | null;
  localCount: number;
  remoteCount: number | null;
  /** Huella de la clave de cifrado (para comprobarla con el gestor de contraseñas). */
  keyFingerprint: string | null;
  keyChanged: { at: string; previous: string } | null;
  /** Aviso externo (BACKUP_PING_URL): null si no está configurado. */
  monitor: { ok: boolean; at: string | null; error?: string } | null;
};

export function backupOverview(now = new Date()): BackupOverview {
  const config = loadBackupConfig();
  if (!config)
    return {
      health: {
        state: "error",
        message: `La configuración de las copias no es válida: ${backupConfigError()}`,
      },
      scheduled: false,
      time: null,
      encrypted: false,
      remote: null,
      retention: null,
      last: null,
      localCount: 0,
      remoteCount: null,
      keyFingerprint: null,
      keyChanged: null,
      monitor: null,
    };
  const status = readStatus(config);
  const scheduled = schedulerEnabled(config);
  const last = status.lastSuccess;
  return {
    health: backupHealth(config, status, now, scheduled),
    scheduled,
    time: config.time,
    encrypted: Boolean(config.encryptionKey),
    remote: config.remote
      ? `${new URL(config.remote.endpoint).host} · ${config.remote.bucket}/${config.remote.prefix}`
      : null,
    retention: config.retention,
    last: last
      ? {
          at: last.at,
          bytes: last.bytes,
          encrypted: last.encrypted,
          bookings: last.summary.bookings,
          clients: last.summary.clients,
          uploadedAt:
            status.remote?.lastUpload?.key.endsWith(last.file) && config.remote
              ? status.remote.lastUpload.at
              : null,
        }
      : null,
    localCount: status.localCount ?? 0,
    remoteCount: config.remote ? (status.remote?.count ?? null) : null,
    keyFingerprint: config.encryptionKey
      ? keyFingerprint(config.encryptionKey)
      : null,
    keyChanged: status.keyChanged
      ? { at: status.keyChanged.at, previous: status.keyChanged.previous }
      : null,
    monitor: config.pingUrl
      ? {
          ok: status.ping?.ok ?? true,
          at: status.ping?.at ?? null,
          error: status.ping?.error,
        }
      : null,
  };
}

/** «Hacer copia ahora» desde el panel. */
export async function backupNow() {
  const config = loadBackupConfig();
  if (!config)
    throw new Error(
      `La configuración de las copias no es válida: ${backupConfigError()}`,
    );
  try {
    await runBackup(config, {
      trigger: "panel",
      log: (m) => console.log(`[copias] ${m}`),
    });
  } catch {
    // El error queda en el estado que se devuelve.
  }
  return backupOverview();
}

/**
 * Copia previa a la importación de pacientes y citas. Si no se puede hacer,
 * la importación no sigue: devuelve el motivo para enseñarlo en el panel.
 */
export async function backupBeforeImport(): Promise<
  { ok: true; file: string } | { ok: false; error: string }
> {
  const config = loadBackupConfig();
  if (!config)
    return {
      ok: false,
      error: `No se puede hacer la copia previa: la configuración de las copias no es válida (${backupConfigError()}).`,
    };
  if (readStatus(config).awaitingRestore)
    return {
      ok: false,
      error:
        "Hay copias de una instalación anterior pendientes de restaurar. Resuélvelo en «Copias de seguridad automáticas» antes de importar.",
    };
  try {
    const run = () =>
      runBackup(config, {
        trigger: "importación",
        log: (m) => console.log(`[copias] ${m}`),
      });
    // El nombre de la copia lleva la hora al segundo: dos importaciones
    // seguidas esperan un segundo en lugar de fallar.
    const result = await run().catch(async (error: Error) => {
      if (!/mismo nombre/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1100));
      return run();
    });
    return { ok: true, file: result.file.split(/[\\/]/).pop()! };
  } catch (error) {
    return {
      ok: false,
      error: `No se ha podido hacer la copia previa, así que no se ha importado nada: ${(error as Error).message}`,
    };
  }
}
