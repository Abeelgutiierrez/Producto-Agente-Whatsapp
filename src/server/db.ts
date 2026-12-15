import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { State } from "@/domain/types";
import { initialState } from "@/server/setup";
import { notifyOutbox } from "@/server/integration";

type Row = { state: string };
export type StoreOptions = {
  /** Reloj del negocio. Por defecto, la hora real del servidor. */
  clock?: () => Date;
  /** Estado con el que se crea el negocio la primera vez. */
  initial?: (now: Date) => State;
  /** Integración con WhatsApp/n8n activa (por defecto, si hay INTEGRATION_API_KEY). */
  integration?: boolean;
  /** Se llama tras guardar si hay mensajes nuevos en la bandeja de salida. */
  onOutbox?: (pending: number) => void;
};
const pendingCount = (state: State) =>
  (state.outbox || []).filter((m) => m.status === "pendiente").length;

const MIGRATIONS_DIR = path.join(process.cwd(), "src/server/migrations");

/**
 * Almacén del negocio: un único estado (JSON) en SQLite.
 *
 * Cada instalación da servicio a un solo negocio. Todas las escrituras se hacen
 * dentro de una transacción inmediata, así que dos reservas simultáneas nunca
 * pueden ocupar el mismo hueco.
 */
export class Store {
  db: Database.Database;
  private clock: () => Date;
  private initial: (now: Date) => State;
  private integration: boolean;
  private onOutbox?: (pending: number) => void;
  constructor(filename: string, options: StoreOptions = {}) {
    if (filename !== ":memory:")
      fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.clock = options.clock || (() => new Date());
    this.initial = options.initial || initialState;
    this.integration =
      options.integration ?? Boolean(process.env.INTEGRATION_API_KEY);
    this.onOutbox = options.onOutbox;
    this.db = new Database(filename);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("busy_timeout = 5000");
    this.db.pragma("foreign_keys = ON");
    migrate(this.db);
  }
  /** Fecha y hora actuales del negocio en ISO. */
  now() {
    return this.clock().toISOString();
  }
  private load(): State {
    const row = this.db
      .prepare("SELECT state FROM business_state WHERE id = 1")
      .get() as Row | undefined;
    if (row) {
      return this.prepare(JSON.parse(row.state) as State);
    }
    const state = this.prepare(this.initial(this.clock()));
    this.save(state);
    return state;
  }
  /** Valores que no se guardan fijos: hora actual e integración activa. */
  private prepare(state: State) {
    state.meta.now = this.now();
    state.meta.whatsapp = this.integration;
    state.outbox ??= [];
    return state;
  }
  private save(state: State) {
    this.db
      .prepare(
        `INSERT INTO business_state (id, state, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(state), Date.now());
  }
  /** Estado actual del negocio (si no existe, se crea). */
  read(): State {
    return this.db.transaction(() => this.load()).immediate();
  }
  /** Aplica un cambio dentro de una transacción y sube la revisión. */
  mutate<T>(action: (state: State) => T): T {
    let before = 0;
    let after = 0;
    const result = this.db
      .transaction(() => {
        const state = this.load();
        before = pendingCount(state);
        const value = action(state);
        state.meta.revision++;
        this.save(state);
        after = pendingCount(state);
        return value;
      })
      .immediate();
    if (after > before) this.onOutbox?.(after);
    return result;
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

export const databasePath = () =>
  process.env.DATABASE_PATH || path.join(process.cwd(), "data", "reservas.db");

const globalDb = globalThis as unknown as { reservasStore?: Store };
export function getStore() {
  // FIXED_NOW (ISO) congela el reloj: solo para pruebas automáticas y capturas.
  const fixed = process.env.FIXED_NOW;
  return (globalDb.reservasStore ??= new Store(databasePath(), {
    ...(fixed ? { clock: () => new Date(fixed) } : {}),
    onOutbox: notifyOutbox,
  }));
}
