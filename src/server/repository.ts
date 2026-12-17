import type Database from "better-sqlite3";
import type { Conversation, ConversationMessage, State } from "@/domain/types";

/**
 * Correspondencia entre el estado del negocio (`State`, el que usa el dominio)
 * y las tablas de SQLite (migración 002).
 *
 * El dominio sigue trabajando con objetos en memoria; aquí se leen todas las
 * tablas al empezar una operación y, al terminar, se escriben solo las filas
 * que han cambiado (comparando con una instantánea tomada al leer).
 */

/** Cómo se guarda cada campo. */
type Kind =
  | "text" // string obligatorio
  | "int" // number obligatorio
  | "bool" // boolean obligatorio (0/1)
  | "optText" // string opcional: undefined ⇄ NULL
  | "optInt" // number opcional: undefined ⇄ NULL
  | "optBool" // boolean opcional: undefined ⇄ NULL
  | "nullText"; // string | null
type Column = readonly [column: string, field: string, kind: Kind];
type ListKey = Exclude<keyof State, "business" | "meta">;
interface ListTable {
  table: string;
  key: ListKey;
  columns: readonly Column[];
}

/** Tablas de listas, en orden de dependencia (padres antes que hijos). */
const LISTS: readonly ListTable[] = [
  {
    table: "services",
    key: "services",
    columns: [
      ["name", "name", "text"],
      ["description", "description", "text"],
      ["duration_min", "duration", "int"],
      ["price_cents", "price", "int"],
      ["active", "active", "bool"],
      ["color", "color", "text"],
    ],
  },
  {
    table: "professionals",
    key: "professionals",
    columns: [
      ["name", "name", "text"],
      ["role", "role", "text"],
      ["active", "active", "bool"],
      ["color", "color", "text"],
    ],
  },
  {
    table: "service_professionals",
    key: "assignments",
    columns: [
      ["service_id", "serviceId", "text"],
      ["professional_id", "professionalId", "text"],
    ],
  },
  {
    table: "schedules",
    key: "schedules",
    columns: [
      ["professional_id", "professionalId", "text"],
      ["weekday", "weekday", "int"],
      ["start_time", "startTime", "text"],
      ["end_time", "endTime", "text"],
    ],
  },
  {
    table: "blocks",
    key: "blocks",
    columns: [
      ["professional_id", "professionalId", "nullText"],
      ["start_at", "start", "text"],
      ["end_at", "end", "text"],
      ["reason", "reason", "text"],
    ],
  },
  {
    table: "clients",
    key: "clients",
    columns: [
      ["name", "name", "text"],
      ["phone", "phone", "text"],
      ["email", "email", "text"],
      ["privacy_consent", "privacyConsent", "bool"],
      ["communication_consent", "communicationConsent", "bool"],
      ["notes", "notes", "text"],
      ["created_at", "createdAt", "text"],
      ["anonymized_at", "anonymizedAt", "optText"],
    ],
  },
  {
    table: "bookings",
    key: "bookings",
    columns: [
      ["code", "code", "text"],
      ["client_id", "clientId", "text"],
      ["service_id", "serviceId", "text"],
      ["professional_id", "professionalId", "text"],
      ["service_name", "serviceName", "text"],
      ["start_at", "start", "text"],
      ["end_at", "end", "text"],
      ["duration_min", "duration", "int"],
      ["price_cents", "price", "int"],
      ["buffer_minutes", "bufferMinutes", "int"],
      ["status", "status", "text"],
      ["source", "source", "text"],
      ["customer_note", "customerNote", "text"],
      ["internal_note", "internalNote", "text"],
      ["created_at", "createdAt", "text"],
      ["version", "version", "int"],
      ["reminder_queued_at", "reminderQueuedAt", "optText"],
    ],
  },
  {
    table: "booking_events",
    key: "events",
    columns: [
      ["booking_id", "bookingId", "text"],
      ["at", "at", "text"],
      ["action", "action", "text"],
      ["actor", "actor", "text"],
      ["before", "before", "text"],
      ["after", "after", "text"],
    ],
  },
  {
    table: "operations",
    key: "operations",
    columns: [
      ["booking_id", "bookingId", "text"],
      ["fingerprint", "fingerprint", "text"],
    ],
  },
  {
    table: "messages",
    key: "messages",
    columns: [
      ["booking_id", "bookingId", "nullText"],
      ["client_id", "clientId", "nullText"],
      ["at", "at", "text"],
      ["kind", "kind", "text"],
      ["text", "text", "text"],
      ["status", "status", "text"],
    ],
  },
  {
    table: "waitlist",
    key: "waitlist",
    columns: [
      ["client_id", "clientId", "text"],
      ["service_id", "serviceId", "text"],
      ["created_at", "createdAt", "text"],
      ["notified_at", "notifiedAt", "optText"],
    ],
  },
  {
    table: "conversations",
    key: "conversations",
    columns: [
      ["client_id", "clientId", "text"],
      ["booking_id", "bookingId", "optText"],
      ["status", "status", "text"],
      ["started_at", "startedAt", "text"],
      ["updated_at", "updatedAt", "text"],
      ["outside_hours", "outsideHours", "bool"],
      ["taken_over", "takenOver", "bool"],
      ["escalated", "escalated", "optBool"],
    ],
  },
  {
    table: "outbox",
    key: "outbox",
    columns: [
      ["client_id", "clientId", "text"],
      ["phone", "phone", "text"],
      ["name", "name", "text"],
      ["text", "text", "text"],
      ["kind", "kind", "text"],
      ["booking_id", "bookingId", "optText"],
      ["conversation_id", "conversationId", "optText"],
      ["message_id", "messageId", "optText"],
      ["created_at", "createdAt", "text"],
      ["status", "status", "text"],
      ["attempts", "attempts", "int"],
      ["sent_at", "sentAt", "optText"],
      ["error", "error", "optText"],
      ["wa_id", "waId", "optText"],
      ["delivered_at", "deliveredAt", "optText"],
      ["read_at", "readAt", "optText"],
    ],
  },
];

const BUSINESS: readonly Column[] = [
  ["id", "id", "text"],
  ["name", "name", "text"],
  ["tagline", "tagline", "text"],
  ["address", "address", "text"],
  ["phone", "phone", "text"],
  ["primary_color", "primaryColor", "text"],
  ["timezone", "timezone", "text"],
  ["min_notice_hours", "minNoticeHours", "int"],
  ["max_advance_days", "maxAdvanceDays", "int"],
  ["buffer_minutes", "bufferMinutes", "int"],
  ["slot_step_minutes", "slotStepMinutes", "int"],
  ["cancellation_hours", "cancellationHours", "int"],
  ["confirmation_text", "confirmationText", "text"],
  ["reminder_text", "reminderText", "text"],
  ["version", "version", "int"],
];
/** `now` y `whatsapp` no se guardan: los pone el almacén en cada lectura. */
const META: readonly Column[] = [
  ["id", "id", "text"],
  ["revision", "revision", "int"],
  ["sector", "sector", "optText"],
  ["onboarded", "onboarded", "optBool"],
  ["empty", "empty", "optBool"],
  ["seed_version", "seedVersion", "optInt"],
];

type Value = string | number | null;
type Entity = Record<string, unknown>;

function toValue(value: unknown, kind: Kind, field: string): Value {
  if (value === undefined || value === null) {
    if (kind.startsWith("opt") || kind === "nullText") return null;
    throw new Error(`Falta el campo obligatorio «${field}».`);
  }
  if (kind === "bool" || kind === "optBool") return value ? 1 : 0;
  return value as Value;
}
function fromValue(value: Value, kind: Kind): unknown {
  if (value === null)
    return kind === "nullText"
      ? null
      : kind.startsWith("opt")
        ? undefined
        : value;
  if (kind === "bool" || kind === "optBool") return value === 1;
  return value;
}
function toRow(entity: Entity, columns: readonly Column[]): Value[] {
  return columns.map(([, field, kind]) => toValue(entity[field], kind, field));
}
function fromRow(row: Record<string, Value>, columns: readonly Column[]) {
  const entity: Entity = {};
  for (const [column, field, kind] of columns) {
    const value = fromValue(row[column], kind);
    if (value !== undefined) entity[field] = value;
  }
  return entity;
}
const listRow = (entity: Entity, position: number, t: ListTable) => [
  toValue(entity.id, "text", "id"),
  position,
  ...toRow(entity, t.columns),
];
const messageRow = (m: ConversationMessage) => [
  m.from,
  m.text,
  m.at,
  m.waId ?? null,
];

/** Filas tal y como quedarían en la base de datos, para comparar cambios. */
export type Snapshot = {
  business: string;
  meta: string;
  lists: Map<string, Map<string, string>>;
  conversationMessages: Map<string, string[]>;
};
export function snapshot(state: State): Snapshot {
  const lists = new Map<string, Map<string, string>>();
  for (const t of LISTS) {
    const rows = new Map<string, string>();
    (state[t.key] as unknown as Entity[]).forEach((entity, i) =>
      rows.set(String(entity.id), JSON.stringify(listRow(entity, i, t))),
    );
    lists.set(t.table, rows);
  }
  const conversationMessages = new Map<string, string[]>();
  for (const c of state.conversations)
    conversationMessages.set(
      c.id,
      c.messages.map((m) => JSON.stringify(messageRow(m))),
    );
  return {
    business: JSON.stringify(
      toRow(state.business as unknown as Entity, BUSINESS),
    ),
    meta: JSON.stringify(toRow(state.meta as unknown as Entity, META)),
    lists,
    conversationMessages,
  };
}

/** Lee el negocio completo. `null` si la base de datos aún está vacía. */
export function readState(db: Database.Database): State | null {
  const business = db
    .prepare("SELECT * FROM business WHERE singleton = 1")
    .get() as Record<string, Value> | undefined;
  const meta = db.prepare("SELECT * FROM meta WHERE singleton = 1").get() as
    Record<string, Value> | undefined;
  if (!business || !meta) return null;
  const state = {
    business: fromRow(business, BUSINESS),
    meta: fromRow(meta, META),
  } as unknown as State;
  for (const t of LISTS) {
    const rows = db
      .prepare(`SELECT * FROM ${t.table} ORDER BY position, rowid`)
      .all() as Record<string, Value>[];
    (state as unknown as Record<string, Entity[]>)[t.key] = rows.map((row) => ({
      id: row.id,
      ...fromRow(row, t.columns),
    }));
  }
  const messages = new Map<string, ConversationMessage[]>();
  for (const row of db
    .prepare(
      "SELECT conversation_id, sender, text, at, wa_id FROM conversation_messages ORDER BY conversation_id, position",
    )
    .all() as {
    conversation_id: string;
    sender: ConversationMessage["from"];
    text: string;
    at: string;
    wa_id: string | null;
  }[]) {
    const list = messages.get(row.conversation_id) || [];
    const message: ConversationMessage = {
      from: row.sender,
      text: row.text,
      at: row.at,
    };
    if (row.wa_id !== null) message.waId = row.wa_id;
    list.push(message);
    messages.set(row.conversation_id, list);
  }
  for (const c of state.conversations as Conversation[])
    c.messages = messages.get(c.id) || [];
  return state;
}

/** Solo la revisión: el panel la consulta cada pocos segundos. */
export function readRevision(db: Database.Database): number | null {
  const row = db
    .prepare("SELECT revision FROM meta WHERE singleton = 1")
    .get() as { revision: number } | undefined;
  return row ? row.revision : null;
}

const statements = new WeakMap<
  Database.Database,
  Map<string, Database.Statement>
>();
function statement(db: Database.Database, sql: string) {
  let cache = statements.get(db);
  if (!cache) statements.set(db, (cache = new Map()));
  let stmt = cache.get(sql);
  if (!stmt) cache.set(sql, (stmt = db.prepare(sql)));
  return stmt;
}
function upsertSql(table: string, columns: string[], key: string) {
  return `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
    .map(() => "?")
    .join(", ")}) ON CONFLICT(${key}) DO UPDATE SET ${columns
    .filter((c) => c !== key)
    .map((c) => `${c} = excluded.${c}`)
    .join(", ")}`;
}

/**
 * Escribe el estado. Con `before` (instantánea tomada al leer) solo toca las
 * filas que han cambiado; sin ella, lo escribe todo. Debe llamarse dentro de
 * una transacción.
 */
export function writeState(
  db: Database.Database,
  state: State,
  before: Snapshot | null,
  updatedAt: string,
) {
  const after = snapshot(state);
  if (!before || before.business !== after.business)
    statement(
      db,
      upsertSql(
        "business",
        ["singleton", ...BUSINESS.map((c) => c[0])],
        "singleton",
      ),
    ).run(1, ...(JSON.parse(after.business) as Value[]));
  statement(
    db,
    upsertSql(
      "meta",
      ["singleton", ...META.map((c) => c[0]), "updated_at"],
      "singleton",
    ),
  ).run(1, ...(JSON.parse(after.meta) as Value[]), updatedAt);

  // Primero se borra lo que ya no existe (así una fila nueva puede ocupar el
  // lugar de una antigua sin chocar con las restricciones UNIQUE)…
  for (const t of [...LISTS].reverse()) {
    const old = before?.lists.get(t.table);
    const now = after.lists.get(t.table)!;
    if (!before) {
      statement(db, `DELETE FROM ${t.table}`).run();
      continue;
    }
    for (const id of old!.keys())
      if (!now.has(id))
        statement(db, `DELETE FROM ${t.table} WHERE id = ?`).run(id);
  }
  // …y después se insertan o actualizan las filas que han cambiado.
  for (const t of LISTS) {
    const old = before?.lists.get(t.table);
    const sql = upsertSql(
      t.table,
      ["id", "position", ...t.columns.map((c) => c[0])],
      "id",
    );
    for (const [id, row] of after.lists.get(t.table)!)
      if (old?.get(id) !== row)
        statement(db, sql).run(...(JSON.parse(row) as Value[]));
  }

  // Mensajes de cada conversación: normalmente solo se añaden al final.
  if (!before) statement(db, "DELETE FROM conversation_messages").run();
  const insert = statement(
    db,
    "INSERT INTO conversation_messages (conversation_id, position, sender, text, at, wa_id) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const [id, rows] of after.conversationMessages) {
    const old = before?.conversationMessages.get(id) || [];
    const appended =
      old.length <= rows.length && old.every((row, i) => row === rows[i]);
    if (appended && old.length === rows.length) continue;
    let from = old.length;
    if (!appended) {
      statement(
        db,
        "DELETE FROM conversation_messages WHERE conversation_id = ?",
      ).run(id);
      from = 0;
    }
    for (let i = from; i < rows.length; i++)
      insert.run(id, i, ...(JSON.parse(rows[i]) as Value[]));
  }
}

/** Forma canónica (claves ordenadas) para comparar estados. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}
