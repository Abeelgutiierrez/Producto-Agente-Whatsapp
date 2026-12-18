// Copia consistente de la base SQLite, comprobación y empaquetado
// (comprimido con gzip y, si hay clave, cifrado con AES-256-GCM).
//
// Formato de un archivo cifrado (.db.gz.enc):
//   "ANAXBAK1" (8 bytes) | sal (16) | IV (12) | datos cifrados | etiqueta GCM (16)
// La clave se deriva de BACKUP_ENCRYPTION_KEY con scrypt y la sal del archivo.
// Si alguien modifica un solo byte, o la clave no es la correcta, el descifrado
// falla: nunca se restaura una copia alterada.
//
// Se ejecuta también fuera de Next.js (scripts/*.mjs): solo imports relativos .ts.
import Database from "better-sqlite3";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";

const MAGIC = Buffer.from("ANAXBAK1");
const HEADER = MAGIC.length + 16 + 12;
const TAG = 16;
/** Longitud mínima de la clave de cifrado (es una frase, no una contraseña corta). */
export const MIN_KEY_LENGTH = 20;

/**
 * Huella de la clave de cifrado (p. ej. «3f9a-c201»): permite comprobar que la
 * clave guardada en el gestor de contraseñas es la misma que usa el servidor
 * sin mostrarla. No sirve para descifrar ni para adivinar la clave.
 */
export function keyFingerprint(key: string) {
  const hex = createHash("sha256")
    .update(`ANAX Reservas · huella de la clave de copias\0${key}`)
    .digest("hex");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

export type Summary = {
  /** Última migración aplicada (versión del esquema). */
  schemaVersion: number;
  clients: number;
  bookings: number;
  conversations: number;
  /** Revisión del negocio (sube con cada cambio). */
  revision: number;
};

function deriveKey(passphrase: string, salt: Buffer) {
  return scryptSync(passphrase, salt, 32, {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

export async function fileHash(file: string) {
  const hash = createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}

/**
 * Comprueba que un archivo es una base de datos de ANAX Reservas sana:
 * integridad de SQLite, claves foráneas y tablas del producto. Devuelve un
 * resumen para el registro de copias.
 */
export function inspectDatabase(file: string): Summary {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma("integrity_check") as {
      integrity_check: string;
    }[];
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok")
      throw new Error(
        `La base de datos está dañada: ${integrity
          .slice(0, 3)
          .map((r) => r.integrity_check)
          .join("; ")}`,
      );
    const foreign = db.pragma("foreign_key_check") as unknown[];
    if (foreign.length)
      throw new Error(
        `La base de datos tiene ${foreign.length} referencias rotas entre tablas.`,
      );
    const tables = new Set(
      (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as { name: string }[]
      ).map((r) => r.name),
    );
    for (const table of ["schema_migrations", "business", "bookings"])
      if (!tables.has(table))
        throw new Error(
          "El archivo no es una base de datos de ANAX Reservas (faltan tablas).",
        );
    const count = (table: string) =>
      tables.has(table)
        ? (
            db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
              n: number;
            }
          ).n
        : 0;
    const revision = tables.has("meta")
      ? ((
          db.prepare("SELECT revision FROM meta WHERE singleton = 1").get() as
            { revision: number } | undefined
        )?.revision ?? 0)
      : 0;
    return {
      schemaVersion: (
        db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as {
          v: number;
        }
      ).v,
      clients: count("clients"),
      bookings: count("bookings"),
      conversations: count("conversations"),
      revision: Number(revision) || 0,
    };
  } finally {
    db.close();
  }
}

/**
 * Copia consistente de una base SQLite en uso (API de copia en caliente de
 * SQLite: se puede hacer con la aplicación funcionando).
 */
export async function snapshot(source: string, target: string) {
  if (!fs.existsSync(source))
    throw new Error(`No existe la base de datos: ${source}`);
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  // La copia queda como un único archivo autónomo (sin diario WAL aparte).
  const copy = new Database(target);
  try {
    copy.pragma("journal_mode = DELETE");
  } finally {
    copy.close();
  }
}

/** Borra una base de datos temporal con sus archivos auxiliares. */
export function removeDatabase(file: string) {
  for (const suffix of ["", "-wal", "-shm", "-journal"])
    fs.rmSync(file + suffix, { force: true });
}

/** Comprime (y cifra, si hay clave) una base de datos en un archivo de copia. */
export async function pack(source: string, target: string, key?: string) {
  const partial = `${target}.partial`;
  try {
    if (!key) {
      await pipeline(
        fs.createReadStream(source),
        createGzip({ level: 9 }),
        fs.createWriteStream(partial),
      );
    } else {
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", deriveKey(key, salt), iv);
      fs.writeFileSync(partial, Buffer.concat([MAGIC, salt, iv]));
      await pipeline(
        fs.createReadStream(source),
        createGzip({ level: 9 }),
        cipher,
        fs.createWriteStream(partial, { flags: "a" }),
      );
      fs.appendFileSync(partial, cipher.getAuthTag());
    }
    fs.renameSync(partial, target);
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

export const isEncrypted = (file: string) => {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(MAGIC.length);
    fs.readSync(fd, head, 0, MAGIC.length, 0);
    return head.equals(MAGIC);
  } finally {
    fs.closeSync(fd);
  }
};

/** Descifra y descomprime un archivo de copia en una base de datos SQLite. */
export async function unpack(source: string, target: string, key?: string) {
  const partial = `${target}.partial`;
  try {
    if (!isEncrypted(source)) {
      await pipeline(
        fs.createReadStream(source),
        createGunzip(),
        fs.createWriteStream(partial),
      );
    } else {
      if (!key)
        throw new Error(
          "La copia está cifrada: hace falta BACKUP_ENCRYPTION_KEY para abrirla.",
        );
      const size = fs.statSync(source).size;
      if (size < HEADER + TAG)
        throw new Error("El archivo de copia está incompleto.");
      const fd = fs.openSync(source, "r");
      const header = Buffer.alloc(HEADER);
      const tag = Buffer.alloc(TAG);
      fs.readSync(fd, header, 0, HEADER, 0);
      fs.readSync(fd, tag, 0, TAG, size - TAG);
      fs.closeSync(fd);
      const salt = header.subarray(MAGIC.length, MAGIC.length + 16);
      const iv = header.subarray(MAGIC.length + 16);
      const decipher = createDecipheriv(
        "aes-256-gcm",
        deriveKey(key, salt),
        iv,
      );
      decipher.setAuthTag(tag);
      try {
        await pipeline(
          fs.createReadStream(source, { start: HEADER, end: size - TAG - 1 }),
          decipher,
          createGunzip(),
          fs.createWriteStream(partial),
        );
      } catch (error) {
        const message = (error as Error).message;
        if (/auth|decrypt|incorrect header|unexpected end/i.test(message))
          throw new Error(
            "No se puede descifrar la copia: la clave no es la correcta o el archivo está dañado o modificado.",
          );
        throw error;
      }
    }
    fs.renameSync(partial, target);
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

/** Nombre de una copia: reservas-AAAAMMDD-HHMMSS.db.gz[.enc] (hora UTC). */
export function backupName(date: Date, encrypted: boolean) {
  const stamp = date
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "")
    .replace("T", "-");
  return `reservas-${stamp}.db.gz${encrypted ? ".enc" : ""}`;
}
/** Fecha de una copia a partir de su nombre (también los .db del formato antiguo). */
export function backupDate(name: string): Date | null {
  const base = path.basename(name);
  const current = base.match(
    /^reservas-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db\.gz(\.enc)?$/,
  );
  if (current) {
    const [, y, m, d, h, i, s] = current;
    return new Date(`${y}-${m}-${d}T${h}:${i}:${s}Z`);
  }
  // Formato anterior a la 2.4: reservas-AAAA-MM-DD-HHMM.db
  const legacy = base.match(
    /^reservas-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})\.db$/,
  );
  if (legacy) {
    const [, y, m, d, h, i] = legacy;
    return new Date(`${y}-${m}-${d}T${h}:${i}:00Z`);
  }
  return null;
}
