// Una copia de seguridad completa: copia consistente → comprobación →
// compresión y cifrado → prueba de que se puede abrir → conservación local →
// subida a la nube, verificación de lo subido y conservación remota →
// registro en estado.json (lo que muestra el panel).
//
// Se ejecuta también fuera de Next.js (scripts/*.mjs): solo imports relativos .ts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  backupDate,
  backupName,
  fileHash,
  inspectDatabase,
  keyFingerprint,
  pack,
  removeDatabase,
  snapshot,
  unpack,
  type Summary,
} from "./archive.ts";
import type { BackupConfig } from "./config.ts";
import { applyRetention } from "./retention.ts";
import { S3Client } from "./s3.ts";

export type BackupStatus = {
  lastAttempt?: { at: string; ok: boolean; error?: string; trigger: string };
  lastSuccess?: {
    at: string;
    file: string;
    bytes: number;
    sha256: string;
    encrypted: boolean;
    durationMs: number;
    summary: Summary;
    /** Huella de la clave con la que está cifrada (ver keyFingerprint). */
    keyFingerprint?: string;
  };
  /** La clave de cifrado cambió: las copias anteriores necesitan la antigua. */
  keyChanged?: { at: string; previous: string; current: string };
  /** Último aviso externo (BACKUP_PING_URL). */
  ping?: { at: string; ok: boolean; error?: string };
  remote?: {
    /** Última subida verificada. */
    lastUpload?: { at: string; key: string };
    /** Error de la última subida (vacío si fue bien). */
    error?: string;
    count?: number;
  };
  localCount?: number;
  /**
   * Instalación nueva con copias en la nube de una anterior: no se hacen copias
   * automáticas hasta restaurar o confirmar que se empieza de cero (si no, la
   * copia vacía pasaría a ser «la última»).
   */
  awaitingRestore?: { since: string; latest: string; count: number };
  /** Última restauración aplicada al arrancar. */
  restoredAt?: string;
};

export type BackupResult = {
  file: string;
  bytes: number;
  summary: Summary;
  removedLocal: string[];
  remote?: { key: string; removed: string[]; count: number; error?: string };
};

type Log = (message: string) => void;

export const statusPath = (config: BackupConfig) =>
  path.join(config.dir, "estado.json");

export function readStatus(config: BackupConfig): BackupStatus {
  try {
    return JSON.parse(fs.readFileSync(statusPath(config), "utf8"));
  } catch {
    return {};
  }
}
export function writeStatus(config: BackupConfig, status: BackupStatus) {
  fs.mkdirSync(config.dir, { recursive: true });
  const file = statusPath(config);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(status, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** Copias locales (las del formato anterior también cuentan). */
export function localBackups(config: BackupConfig) {
  if (!fs.existsSync(config.dir)) return [];
  return fs
    .readdirSync(config.dir)
    .map((name) => ({
      name,
      file: path.join(config.dir, name),
      date: backupDate(name),
    }))
    .filter((b) => b.date !== null)
    .sort((a, b) => b.date!.getTime() - a.date!.getTime());
}

export function remoteClient(config: BackupConfig) {
  return config.remote ? new S3Client(config.remote) : null;
}
export async function remoteBackups(config: BackupConfig) {
  const client = remoteClient(config);
  if (!client || !config.remote) return [];
  const prefix = config.remote.prefix;
  return (await client.list(prefix))
    .filter((o) => !o.key.slice(prefix.length).includes("/"))
    .map((o) => ({ ...o, date: backupDate(o.key) }))
    .filter((o) => o.date !== null)
    .sort((a, b) => b.date!.getTime() - a.date!.getTime());
}

/** Evita dos copias a la vez (la automática y una manual, por ejemplo). */
function lock(config: BackupConfig) {
  fs.mkdirSync(config.dir, { recursive: true });
  const file = path.join(config.dir, ".copia-en-curso");
  try {
    if (Date.now() - fs.statSync(file).mtimeMs > 2 * 3600_000)
      fs.rmSync(file, { force: true });
  } catch {
    // No hay ninguna en curso.
  }
  try {
    fs.writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch {
    throw new Error(
      "Ya hay una copia de seguridad en curso. Espera a que termine.",
    );
  }
  return () => fs.rmSync(file, { force: true });
}

const sameSummary = (a: Summary, b: Summary) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Avisa al servicio externo (BACKUP_PING_URL). Nunca hace fallar la copia. */
async function ping(
  config: BackupConfig,
  status: BackupStatus,
  ok: boolean,
  message: string,
  log: Log,
) {
  if (!config.pingUrl) {
    delete status.ping;
    return;
  }
  try {
    const response = await fetch(`${config.pingUrl}${ok ? "" : "/fail"}`, {
      method: "POST",
      body: message.slice(0, 10_000),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`respuesta ${response.status}`);
    status.ping = { at: new Date().toISOString(), ok: true };
  } catch (error) {
    const reason = (error as Error).message;
    status.ping = { at: new Date().toISOString(), ok: false, error: reason };
    log(`No se ha podido avisar al servicio de monitorización: ${reason}`);
  }
}

/** Hace una copia de seguridad. Lanza un error si algo falla (y lo registra). */
export async function runBackup(
  config: BackupConfig,
  options: { now?: Date; trigger?: string; log?: Log } = {},
): Promise<BackupResult> {
  const now = options.now || new Date();
  const log = options.log || (() => {});
  const trigger = options.trigger || "manual";
  const started = Date.now();
  const status = readStatus(config);
  const unlock = lock(config);
  const temp = path.join(config.dir, `.temporal-${process.pid}-${started}.db`);
  const check = `${temp}.comprobacion`;
  try {
    // 1. Copia consistente (en caliente) y comprobación de integridad.
    await snapshot(config.databasePath, temp);
    const summary = inspectDatabase(temp);
    // 2. Comprimir y cifrar.
    const encrypted = Boolean(config.encryptionKey);
    const name = backupName(now, encrypted);
    const file = path.join(config.dir, name);
    if (fs.existsSync(file))
      throw new Error(`Ya existe una copia con el mismo nombre: ${name}`);
    await pack(temp, file, config.encryptionKey);
    // 3. Probar que la copia se abre y contiene lo mismo (simulacro de restauración).
    await unpack(file, check, config.encryptionKey);
    if (!sameSummary(inspectDatabase(check), summary)) {
      fs.rmSync(file, { force: true });
      throw new Error(
        "La copia empaquetada no coincide con la base de datos. No se ha guardado.",
      );
    }
    const bytes = fs.statSync(file).size;
    const sha256 = await fileHash(file);
    const fingerprint = config.encryptionKey
      ? keyFingerprint(config.encryptionKey)
      : undefined;
    const previous = status.lastSuccess?.keyFingerprint;
    if (fingerprint && previous && previous !== fingerprint) {
      status.keyChanged = {
        at: now.toISOString(),
        previous,
        current: fingerprint,
      };
      log(
        `ATENCIÓN: la clave de cifrado ha cambiado (huella ${previous} → ${fingerprint}). Las copias anteriores solo se abren con la clave antigua: guárdala también.`,
      );
    }
    log(
      `Copia creada: ${name} (${(bytes / 1024).toFixed(0)} KB, ${encrypted ? "cifrada" : "SIN cifrar"}; ${summary.bookings} citas, ${summary.clients} clientes).`,
    );

    // 4. Conservación local.
    const local = applyRetention(
      localBackups(config),
      config.retention,
      config.timeZone,
    );
    for (const old of local.remove) fs.rmSync(old.file, { force: true });
    if (local.remove.length)
      log(`Copias locales antiguas borradas: ${local.remove.length}.`);

    const result: BackupResult = {
      file,
      bytes,
      summary,
      removedLocal: local.remove.map((b) => b.name),
    };
    status.lastSuccess = {
      at: now.toISOString(),
      file: name,
      bytes,
      sha256,
      encrypted,
      durationMs: 0,
      summary,
      keyFingerprint: fingerprint,
    };
    status.localCount = local.keep.length;

    // 5. Nube: subir, volver a descargar y comparar, y conservación remota.
    const client = remoteClient(config);
    if (!client) delete status.remote;
    if (client && config.remote) {
      const key = `${config.remote.prefix}${name}`;
      status.remote ??= {};
      try {
        await client.put(key, fs.readFileSync(file), { sha256 });
        const echoed = await client.get(key);
        if (createHash("sha256").update(echoed).digest("hex") !== sha256)
          throw new Error(
            "La copia descargada de la nube no coincide con la subida.",
          );
        const removed: string[] = [];
        const listed = await remoteBackups(config);
        if (config.remote.prune) {
          const remote = applyRetention(
            listed,
            config.retention,
            config.timeZone,
          );
          for (const old of remote.remove) {
            await client.delete(old.key);
            removed.push(old.key);
          }
        }
        const count = listed.length - removed.length;
        status.remote = {
          lastUpload: { at: now.toISOString(), key },
          count,
        };
        result.remote = { key, removed, count };
        log(
          `Subida y verificada en la nube: ${key}${removed.length ? ` (${removed.length} antiguas borradas)` : ""}.`,
        );
      } catch (error) {
        const message = (error as Error).message;
        status.remote = { ...status.remote, error: message };
        result.remote = { key, removed: [], count: 0, error: message };
        log(`ERROR al subir la copia a la nube: ${message}`);
      }
    }

    status.lastSuccess.durationMs = Date.now() - started;
    // Hacer una copia a mano confirma que se empieza con los datos actuales.
    delete status.awaitingRestore;
    const remoteError = result.remote?.error;
    status.lastAttempt = {
      at: now.toISOString(),
      ok: !remoteError,
      trigger,
      ...(remoteError
        ? {
            error: `La copia local está hecha, pero no se ha podido subir a la nube: ${remoteError}`,
          }
        : {}),
    };
    await ping(
      config,
      status,
      !remoteError,
      status.lastAttempt.error ||
        `Copia correcta: ${name} (${summary.bookings} citas, ${summary.clients} clientes)${result.remote ? ", subida a la nube y verificada" : ""}.`,
      log,
    );
    writeStatus(config, status);
    return result;
  } catch (error) {
    status.lastAttempt = {
      at: now.toISOString(),
      ok: false,
      trigger,
      error: (error as Error).message,
    };
    log(`ERROR en la copia de seguridad: ${(error as Error).message}`);
    await ping(config, status, false, (error as Error).message, log);
    writeStatus(config, status);
    throw error;
  } finally {
    removeDatabase(temp);
    removeDatabase(check);
    unlock();
  }
}

export type BackupHealth = {
  /** ok · atrasada · error · solo-local · sin-copias · desactivada */
  state:
    "ok" | "atrasada" | "error" | "solo-local" | "sin-copias" | "desactivada";
  message: string;
};

/** Horas sin copia a partir de las cuales se avisa (una diaria + margen). */
export const STALE_HOURS = 30;

/** Resumen del estado de las copias para el panel y /api/health. */
export function backupHealth(
  config: BackupConfig,
  status: BackupStatus,
  now = new Date(),
  scheduled = true,
): BackupHealth {
  const last = status.lastSuccess;
  if (status.awaitingRestore)
    return {
      state: "error",
      message: `Esta instalación es nueva y en la nube hay ${status.awaitingRestore.count} copias de una anterior (la última: ${status.awaitingRestore.latest}). Las copias automáticas están en pausa para no taparlas: restaura la última (node scripts/restore.mjs ultima y reinicia) o, si quieres empezar de cero, pulsa «Hacer copia ahora».`,
    };
  if (status.lastAttempt && !status.lastAttempt.ok)
    return {
      state: "error",
      message: status.lastAttempt.error || "La última copia ha fallado.",
    };
  if (!last)
    return scheduled
      ? {
          state: "sin-copias",
          message: "Todavía no se ha hecho ninguna copia de seguridad.",
        }
      : {
          state: "desactivada",
          message:
            "Las copias automáticas están desactivadas (BACKUP_TIME=off).",
        };
  const hours = (now.getTime() - Date.parse(last.at)) / 3600_000;
  if (scheduled && hours > STALE_HOURS)
    return {
      state: "atrasada",
      message: `La última copia es de hace ${Math.floor(hours / 24) >= 1 ? `${Math.floor(hours / 24)} días` : `${Math.floor(hours)} horas`}: las copias automáticas no se están haciendo.`,
    };
  if (!config.remote)
    return {
      state: "solo-local",
      message:
        "Las copias solo se guardan en este servidor: si se pierde el servidor, se pierden también. Configura el almacenamiento en la nube.",
    };
  if (!last.encrypted)
    return {
      state: "error",
      message: "La última copia no está cifrada.",
    };
  return { state: "ok", message: "Copias al día, cifradas y en la nube." };
}
