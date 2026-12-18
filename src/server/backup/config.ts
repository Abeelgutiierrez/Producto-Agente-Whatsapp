// Configuración de las copias de seguridad a partir de las variables de entorno
// (ver .env.example y docs/COPIAS-DE-SEGURIDAD.md).
//
// Se ejecuta también fuera de Next.js (scripts/*.mjs): solo imports relativos .ts.
import path from "node:path";
import { MIN_KEY_LENGTH } from "./archive.ts";
import { DEFAULT_RETENTION, type RetentionPolicy } from "./retention.ts";
import type { S3Config } from "./s3.ts";

export type BackupConfig = {
  databasePath: string;
  /** Carpeta de las copias locales (y del registro estado.json). */
  dir: string;
  encryptionKey?: string;
  retention: RetentionPolicy;
  /** Hora diaria de la copia automática (HH:mm, hora de Madrid) o null si está desactivada. */
  time: string | null;
  remote?: S3Config & {
    prefix: string;
    /** false: no se borran copias en la nube (la retención la hace el bucket). */
    prune: boolean;
  };
  timeZone: string;
  /**
   * Aviso externo («dead man's switch», p. ej. Healthchecks.io): se llama tras
   * cada copia correcta y con /fail si falla. Si deja de llamarse (servidor
   * caído, copias paradas…), el servicio avisa por email.
   */
  pingUrl?: string;
};

type Env = Record<string, string | undefined>;

/** Región de la firma deducida del endpoint de los proveedores habituales. */
export function regionFor(endpoint: string) {
  const host = endpoint.replace(/^https?:\/\//, "").split(/[/:]/)[0];
  const known =
    host.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/) ||
    host.match(/^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/) ||
    host.match(/^s3\.([a-z0-9-]+)\.wasabisys\.com$/);
  if (known) return known[1];
  if (host.endsWith(".r2.cloudflarestorage.com")) return "auto";
  return "us-east-1";
}

const count = (value: string | undefined, fallback: number, name: string) => {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0)
    throw new Error(`${name} debe ser un número entero (0 o más).`);
  return n;
};

/**
 * Lee y valida la configuración. Lanza un error con un mensaje claro si falta
 * algo, para que se vea al arrancar y no el día que haga falta restaurar.
 */
export function backupConfig(
  env: Env = process.env,
  cwd = process.cwd(),
): BackupConfig {
  const databasePath = path.resolve(
    cwd,
    env.DATABASE_PATH || path.join("data", "reservas.db"),
  );
  const key = env.BACKUP_ENCRYPTION_KEY || undefined;
  if (key && key.length < MIN_KEY_LENGTH)
    throw new Error(
      `BACKUP_ENCRYPTION_KEY es demasiado corta: usa al menos ${MIN_KEY_LENGTH} caracteres (mejor una frase larga o 32 bytes aleatorios en hexadecimal).`,
    );
  const time = (env.BACKUP_TIME ?? "03:30").trim();
  const off = ["", "off", "no", "0", "false"].includes(time.toLowerCase());
  if (!off && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new Error(
      `BACKUP_TIME debe tener el formato HH:mm (por ejemplo 03:30) u «off». Valor actual: «${time}».`,
    );

  const s3Vars = {
    BACKUP_S3_ENDPOINT: env.BACKUP_S3_ENDPOINT,
    BACKUP_S3_BUCKET: env.BACKUP_S3_BUCKET,
    BACKUP_S3_ACCESS_KEY_ID: env.BACKUP_S3_ACCESS_KEY_ID,
    BACKUP_S3_SECRET_ACCESS_KEY: env.BACKUP_S3_SECRET_ACCESS_KEY,
  };
  const given = Object.entries(s3Vars).filter(([, v]) => v);
  let remote: BackupConfig["remote"];
  if (given.length) {
    const missing = Object.entries(s3Vars)
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (missing.length)
      throw new Error(
        `Faltan variables para las copias en la nube: ${missing.join(", ")}.`,
      );
    if (!key)
      throw new Error(
        "Las copias que salen del servidor tienen que ir cifradas: define BACKUP_ENCRYPTION_KEY (y guárdala fuera del servidor: sin ella no se pueden restaurar).",
      );
    const endpoint = s3Vars.BACKUP_S3_ENDPOINT!.replace(/\/+$/, "");
    if (!/^https?:\/\//.test(endpoint))
      throw new Error(
        "BACKUP_S3_ENDPOINT debe empezar por https:// (por ejemplo https://s3.eu-central-003.backblazeb2.com).",
      );
    let prefix = (env.BACKUP_S3_PREFIX ?? "anax-reservas/").replace(/^\/+/, "");
    if (prefix && !prefix.endsWith("/")) prefix += "/";
    remote = {
      endpoint,
      region: env.BACKUP_S3_REGION || regionFor(endpoint),
      bucket: s3Vars.BACKUP_S3_BUCKET!,
      accessKeyId: s3Vars.BACKUP_S3_ACCESS_KEY_ID!,
      secretAccessKey: s3Vars.BACKUP_S3_SECRET_ACCESS_KEY!,
      prefix,
      prune: !["false", "0", "no"].includes(
        (env.BACKUP_S3_PRUNE || "true").toLowerCase(),
      ),
    };
  }

  const pingUrl = env.BACKUP_PING_URL?.trim().replace(/\/+$/, "") || undefined;
  if (pingUrl && !/^https?:\/\//.test(pingUrl))
    throw new Error(
      "BACKUP_PING_URL debe empezar por https:// (por ejemplo https://hc-ping.com/<id>).",
    );

  return {
    databasePath,
    pingUrl,
    dir: path.resolve(cwd, env.BACKUP_DIR || "backups"),
    encryptionKey: key,
    retention: {
      daily: count(
        env.BACKUP_KEEP_DAILY ?? env.BACKUP_KEEP,
        DEFAULT_RETENTION.daily,
        "BACKUP_KEEP_DAILY",
      ),
      weekly: count(
        env.BACKUP_KEEP_WEEKLY,
        DEFAULT_RETENTION.weekly,
        "BACKUP_KEEP_WEEKLY",
      ),
      monthly: count(
        env.BACKUP_KEEP_MONTHLY,
        DEFAULT_RETENTION.monthly,
        "BACKUP_KEEP_MONTHLY",
      ),
    },
    time: off ? null : time,
    remote,
    timeZone: "Europe/Madrid",
  };
}
