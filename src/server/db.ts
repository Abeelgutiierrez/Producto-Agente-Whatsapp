import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { State } from "@/domain/types";
import { initialState } from "@/server/setup";
import {
  applyRetention,
  expiredConversations,
  retentionMonths,
} from "@/domain/privacy";
import { notifyOutbox } from "@/server/integration";
import { applyPendingRestore } from "@/server/backup/restore";
import {
  canonical,
  readRevision,
  readState,
  snapshot,
  writeState,
} from "@/server/repository";

export type StoreOptions = {
  /** Reloj del negocio. Por defecto, la hora real del servidor. */
  clock?: () => Date;
  /** Estado con el que se crea el negocio la primera vez. */
  initial?: (now: Date) => State;
  /** Integración con WhatsApp/n8n activa (por defecto, si hay INTEGRATION_API_KEY). */
  integration?: boolean;
  /** Se llama tras guardar si hay mensajes nuevos en la bandeja de salida. */
  onOutbox?: (pending: number) => void;
  /**
   * Tras cada escritura, vuelve a leer la base de datos y comprueba que
   * coincide con lo guardado. Para pruebas (STORE_VERIFY=1): es más lento.
   */
  verify?: boolean;
};
const pendingCount = (state: State) =>
  (state.outbox || []).filter((m) => m.status === "pendiente").length;

const MIGRATIONS_DIR = path.join(process.cwd(), "src/server/migrations");

/**
 * Almacén del negocio en SQLite (una tabla por entidad, ver migraciones).
 *
 * Cada instalación da servicio a un solo negocio. El dominio trabaja con el
 * estado completo en memoria (`State`); el almacén lo lee de las tablas y, al
 * guardar, escribe solo las filas que han cambiado. Todas las escrituras se
 * hacen dentro de una transacción inmediata, así que dos reservas simultáneas
 * nunca pueden ocupar el mismo hueco.
 */
export class Store {
  db: Database.Database;
  private clock: () => Date;
  private initial: (now: Date) => State;
  private integration: boolean;
  private onOutbox?: (pending: number) => void;
  private verify: boolean;
  constructor(filename: string, options: StoreOptions = {}) {
    if (filename !== ":memory:")
      fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.clock = options.clock || (() => new Date());
    this.initial = options.initial || initialState;
    this.integration =
      options.integration ?? Boolean(process.env.INTEGRATION_API_KEY);
    this.onOutbox = options.onOutbox;
    this.verify = options.verify ?? process.env.STORE_VERIFY === "1";
    this.db = new Database(filename);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("busy_timeout = 5000");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("synchronous = NORMAL");
    migrate(this.db);
    importLegacyState(this.db, this.now());
  }
  /** Fecha y hora actuales del negocio en ISO. */
  now() {
    return this.clock().toISOString();
  }
  private load(): State {
    const stored = readState(this.db);
    if (stored) return this.prepare(stored);
    const state = this.prepare(this.initial(this.clock()));
    writeState(this.db, state, null, this.now());
    return state;
  }
  /** Valores que no se guardan fijos: hora actual e integración activa. */
  private prepare(state: State) {
    state.meta.now = this.now();
    state.meta.whatsapp = this.integration;
    state.outbox ??= [];
    return state;
  }
  /** Estado actual del negocio (si no existe, se crea). */
  read(): State {
    return this.db.transaction(() => this.load()).immediate();
  }
  /** Revisión actual, sin leer todo el negocio (sondeo del panel). */
  revision(): number {
    return readRevision(this.db) ?? this.read().meta.revision;
  }
  /** Aplica un cambio dentro de una transacción y sube la revisión. */
  mutate<T>(action: (state: State) => T): T {
    let before = 0;
    let after = 0;
    const result = this.db
      .transaction(() => {
        const state = this.load();
        const rows = snapshot(state);
        before = pendingCount(state);
        const value = action(state);
        state.meta.revision++;
        writeState(this.db, state, rows, this.now());
        if (this.verify) this.check(state);
        after = pendingCount(state);
        return value;
      })
      .immediate();
    if (after > before) this.onOutbox?.(after);
    return result;
  }
  /** Comprueba que lo guardado se lee exactamente igual (solo en pruebas). */
  private check(expected: State) {
    const stored = readState(this.db)!;
    const clean = (s: State) => ({
      ...s,
      meta: { ...s.meta, now: undefined, whatsapp: undefined },
    });
    const a = canonical(clean(expected));
    const b = canonical(clean(stored));
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      throw new Error(
        `La base de datos no coincide con el estado guardado: …${a.slice(Math.max(0, i - 80), i + 80)}… ≠ …${b.slice(Math.max(0, i - 80), i + 80)}…`,
      );
    }
  }
  /** Sustituye todo el estado (vaciar la agenda, cargar datos de ejemplo). */
  replace(next: (current: State) => State): State {
    return this.mutate((state) => {
      const fresh = next(state);
      const revision = state.meta.revision;
      Object.assign(state, fresh);
      state.meta.revision = revision;
      state.meta.now = this.now();
      return state;
    });
  }
  /** Copia de seguridad consistente del archivo SQLite. */
  backup(destination: string) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    return this.db.backup(destination);
  }
  close() {
    this.db.close();
  }
}

/** Aplica, en orden, las migraciones de `src/server/migrations` pendientes. */
export function migrate(db: Database.Database) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const done = new Set(
    (
      db.prepare("SELECT version FROM schema_migrations").all() as {
        version: number;
      }[]
    ).map((r) => r.version),
  );
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const version = Number(file.split("_")[0]);
    if (done.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
      ).run(version, Date.now());
    })();
  }
}

/**
 * Instalaciones anteriores a la 2.1 guardaban todo el negocio como un JSON en
 * `business_state`. Se importa una sola vez a las tablas nuevas y la tabla
 * antigua se conserva como `business_state_legacy` (se puede borrar cuando se
 * haya comprobado la instalación).
 */
export function importLegacyState(db: Database.Database, now: string) {
  const exists = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'business_state'",
    )
    .get();
  if (!exists) return;
  db.transaction(() => {
    const row = db
      .prepare("SELECT state FROM business_state WHERE id = 1")
      .get() as { state: string } | undefined;
    if (row && readRevision(db) === null) {
      const state = JSON.parse(row.state) as State;
      state.outbox ??= [];
      try {
        writeState(db, state, null, now);
      } catch (error) {
        throw new Error(
          `No se han podido importar los datos anteriores a las tablas nuevas: ${(error as Error).message}. Restaura una copia o revisa la base de datos.`,
        );
      }
    }
    if (row)
      db.exec("ALTER TABLE business_state RENAME TO business_state_legacy");
    else db.exec("DROP TABLE business_state");
  }).immediate();
}

export const databasePath = () =>
  process.env.DATABASE_PATH || path.join(process.cwd(), "data", "reservas.db");

const globalDb = globalThis as unknown as { reservasStore?: Store };
export function getStore() {
  // FIXED_NOW (ISO) congela el reloj: solo para pruebas automáticas y capturas.
  const fixed = process.env.FIXED_NOW;
  if (globalDb.reservasStore) return globalDb.reservasStore;
  // Restauración preparada con scripts/restore.mjs (normalmente ya la aplica
  // src/instrumentation.ts al arrancar; aquí, por si no ha pasado por ahí).
  applyPendingRestore(databasePath());
  const store = new Store(databasePath(), {
    ...(fixed ? { clock: () => new Date(fixed) } : {}),
    onOutbox: notifyOutbox,
  });
  // Plazo de conservación de las conversaciones (RGPD): se aplica al arrancar
  // y cada vez que n8n consulta la bandeja de salida.
  const months = retentionMonths();
  if (expiredConversations(store.read(), months).length)
    store.mutate((state) => applyRetention(state, months));
  return (globalDb.reservasStore = store);
}
