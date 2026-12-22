// Restauración en dos pasos, pensada para Docker/Easypanel (donde no se puede
// ejecutar nada con la aplicación parada):
//
// 1. prepareRestore: descarga (si está en la nube), descifra y comprueba la
//    copia, y la deja preparada junto a la base de datos como «.restaurar».
//    No toca la base de datos en uso.
// 2. applyPendingRestore: al arrancar la aplicación, antes de abrir la base de
//    datos, cambia la actual por la preparada. La actual no se borra: queda
//    como «.antes-de-restaurar-<fecha>».
//
// Se ejecuta también fuera de Next.js (scripts/*.mjs): solo imports relativos .ts.
import fs from "node:fs";
import path from "node:path";
import {
  backupDate,
  inspectDatabase,
  removeDatabase,
  unpack,
  type Summary,
} from "./archive.ts";
import type { BackupConfig } from "./config.ts";
import { localBackups, remoteBackups, remoteClient } from "./run.ts";

export const pendingPath = (databasePath: string) =>
  `${databasePath}.restaurar`;

type Log = (message: string) => void;

/**
 * Busca una copia. `source` puede ser:
 * - «ultima»: la más reciente (de la nube si está configurada; si no, local);
 * - «nube:<nombre o clave>»: una copia concreta de la nube;
 * - el nombre de una copia local o la ruta a un archivo.
 */
export async function fetchBackup(
  config: BackupConfig,
  source: string,
  target: string,
): Promise<{ origin: string; date: Date | null }> {
  const client = remoteClient(config);
  if (source === "ultima" || source === "latest") {
    if (client) {
      const [latest] = await remoteBackups(config);
      if (latest) return fetchBackup(config, `nube:${latest.key}`, target);
    }
    const [latest] = localBackups(config);
    if (!latest) throw new Error("No hay ninguna copia de seguridad.");
    fs.copyFileSync(latest.file, target);
    return { origin: latest.file, date: latest.date };
  }
  if (source.startsWith("nube:")) {
    if (!client || !config.remote)
      throw new Error("No hay almacenamiento en la nube configurado.");
    let key = source.slice("nube:".length);
    if (!key.includes("/")) key = `${config.remote.prefix}${key}`;
    fs.writeFileSync(target, await client.get(key));
    return { origin: `nube:${key}`, date: backupDate(key) };
  }
  const file = fs.existsSync(source)
    ? source
    : path.join(config.dir, path.basename(source));
  if (!fs.existsSync(file)) throw new Error(`No existe la copia «${source}».`);
  fs.copyFileSync(file, target);
  return { origin: path.resolve(file), date: backupDate(file) };
}

/** Abre una copia en un archivo temporal y la comprueba (no toca nada). */
export async function verifyBackup(
  config: BackupConfig,
  source: string,
  output?: string,
): Promise<{ origin: string; date: Date | null; summary: Summary }> {
  fs.mkdirSync(config.dir, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}`;
  const download = path.join(config.dir, `.descarga-${stamp}`);
  const database = output || path.join(config.dir, `.comprobacion-${stamp}.db`);
  try {
    const found = await fetchBackup(config, source, download);
    // Formato antiguo (.db sin comprimir): se usa tal cual.
    if (/\.db$/.test(found.origin)) fs.copyFileSync(download, database);
    else await unpack(download, database, config.encryptionKey);
    return { ...found, summary: inspectDatabase(database) };
  } finally {
    fs.rmSync(download, { force: true });
    if (!output) removeDatabase(database);
  }
}

/** Paso 1: deja una copia comprobada lista para sustituir a la base de datos. */
export async function prepareRestore(config: BackupConfig, source: string) {
  const pending = pendingPath(config.databasePath);
  const result = await verifyBackup(config, source, `${pending}.partial`);
  fs.renameSync(`${pending}.partial`, pending);
  fs.writeFileSync(
    `${pending}.json`,
    JSON.stringify(
      {
        preparedAt: new Date().toISOString(),
        origin: result.origin,
        backupDate: result.date?.toISOString(),
        summary: result.summary,
      },
      null,
      2,
    ),
  );
  return result;
}

/** Cancela una restauración preparada que todavía no se ha aplicado. */
export function cancelRestore(databasePath: string) {
  const pending = pendingPath(databasePath);
  const existed = fs.existsSync(pending);
  fs.rmSync(pending, { force: true });
  fs.rmSync(`${pending}.json`, { force: true });
  return existed;
}

/**
 * Paso 2: con la base de datos todavía cerrada, la sustituye por la copia
 * preparada. Devuelve el nombre con el que se ha guardado la anterior.
 */
export function applyPendingRestore(
  databasePath: string,
  log: Log = (m) => console.log(m),
  now = new Date(),
): string | null {
  const pending = pendingPath(databasePath);
  if (!fs.existsSync(pending)) return null;
  try {
    inspectDatabase(pending);
  } catch (error) {
    const rejected = `${pending}.rechazada`;
    fs.renameSync(pending, rejected);
    log(
      `[copias] La restauración preparada no es válida y no se ha aplicado (${(error as Error).message}). Se ha apartado como ${path.basename(rejected)}.`,
    );
    return null;
  }
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "");
  const previous = `${databasePath}.antes-de-restaurar-${stamp}`;
  const hadDatabase = fs.existsSync(databasePath);
  if (hadDatabase) {
    fs.renameSync(databasePath, previous);
    // El diario WAL va con su base de datos (puede tener cambios sin volcar).
    for (const suffix of ["-wal", "-shm"])
      if (fs.existsSync(databasePath + suffix))
        fs.renameSync(databasePath + suffix, previous + suffix);
  }
  fs.renameSync(pending, databasePath);
  fs.rmSync(`${pending}.json`, { force: true });
  log(
    hadDatabase
      ? `[copias] Base de datos restaurada desde la copia preparada. La anterior se ha guardado como ${path.basename(previous)}.`
      : "[copias] Base de datos restaurada desde la copia preparada (no había ninguna anterior).",
  );
  return hadDatabase ? previous : databasePath;
}
