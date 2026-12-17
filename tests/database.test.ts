import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Store } from "@/server/db";
import { canonical } from "@/server/repository";
import { createSeed } from "@/domain/seed";
import { availability } from "@/domain/availability";
import { createBooking } from "@/domain/operations";
import { logMessages } from "@/domain/integration";
import { dayKey, nextDay } from "@/domain/time";
import type { State } from "@/domain/types";
import { REFERENCE, sampleStore } from "./helpers";

const tomorrow = nextDay(dayKey(REFERENCE.toISOString()), 1);
const tables = (db: Database.Database) =>
  (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((t) => t.name);
const count = (db: Database.Database, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
/** Filas escritas por una operación. */
function changes(store: Store, action: () => void) {
  const total = () =>
    (store.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
  const before = total();
  action();
  return total() - before;
}
const withoutClock = (s: State) => ({
  ...s,
  meta: { ...s.meta, now: undefined, whatsapp: undefined },
});

describe("base de datos SQLite", () => {
  it("guarda cada entidad en su propia tabla", () => {
    const store = sampleStore();
    const state = store.read();
    expect(tables(store.db)).toEqual([
      "blocks",
      "booking_events",
      "bookings",
      "business",
      "clients",
      "conversation_messages",
      "conversations",
      "messages",
      "meta",
      "operations",
      "outbox",
      "professionals",
      "schedules",
      "schema_migrations",
      "service_professionals",
      "services",
      "waitlist",
    ]);
    expect(count(store.db, "bookings")).toBe(state.bookings.length);
    expect(count(store.db, "clients")).toBe(state.clients.length);
    expect(count(store.db, "conversation_messages")).toBe(
      state.conversations.reduce((n, c) => n + c.messages.length, 0),
    );
    // Los datos se pueden consultar con SQL (informes, copias, soporte).
    const confirmed = store.db
      .prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'confirmada'")
      .get() as { n: number };
    expect(confirmed.n).toBe(
      state.bookings.filter((b) => b.status === "confirmada").length,
    );
    store.close();
  });

  it("lo que se lee es exactamente lo que se guardó", () => {
    const dir = mkdtempSync(join(tmpdir(), "reservas-db-"));
    const file = join(dir, "reservas.db");
    const store = sampleStore(file);
    const state = store.read();
    store.close();
    const reopened = sampleStore(file);
    expect(canonical(withoutClock(reopened.read()))).toBe(
      canonical(withoutClock(state)),
    );
    reopened.close();
  });

  it("al reservar solo escribe las filas que cambian", () => {
    const store = sampleStore();
    const slot = availability(store.read(), "fisio", tomorrow).slots[0];
    const written = changes(store, () =>
      store.mutate((s) =>
        createBooking(s, {
          ...slot,
          serviceId: "fisio",
          operationKey: "filas-cambiadas",
          client: {
            name: "Ana Filas",
            phone: "600999888",
            privacyConsent: true,
          },
        }),
      ),
    );
    // meta + cliente + cita + evento + operación (+ algún aviso): nunca todo el negocio.
    expect(written).toBeGreaterThanOrEqual(4);
    expect(written).toBeLessThan(12);
    store.close();
  });

  it("un mensaje nuevo en una conversación añade una sola fila", () => {
    const store = sampleStore();
    const phone = store.read().clients[0].phone;
    store.mutate((s) =>
      logMessages(s, {
        telefono: phone,
        mensajes: [{ de: "cliente", texto: "Hola" }],
      }),
    );
    const written = changes(store, () =>
      store.mutate((s) =>
        logMessages(s, {
          telefono: phone,
          mensajes: [{ de: "cliente", texto: "¿Seguís ahí?" }],
        }),
      ),
    );
    // meta + el mensaje nuevo (la conversación no cambia: el reloj está parado).
    expect(written).toBe(2);
    store.close();
  });

  it("las claves foráneas impiden datos huérfanos y deshacen la operación", () => {
    const store = sampleStore();
    const before = store.read();
    expect(() =>
      store.mutate((s) => {
        s.bookings[0].clientId = "cliente-que-no-existe";
      }),
    ).toThrow(/FOREIGN KEY/);
    expect(store.read().bookings[0].clientId).toBe(before.bookings[0].clientId);
    expect(store.read().meta.revision).toBe(before.meta.revision);
    store.close();
  });

  it("las restricciones rechazan valores imposibles", () => {
    const store = sampleStore();
    expect(() =>
      store.mutate((s) => {
        (s.bookings[0] as { status: string }).status = "inventado";
      }),
    ).toThrow(/CHECK/);
    expect(() =>
      store.mutate((s) => {
        s.bookings[1].code = s.bookings[0].code;
      }),
    ).toThrow(/UNIQUE/);
    store.close();
  });

  it("el panel consulta la revisión sin leer todo el negocio", () => {
    const store = sampleStore();
    const revision = store.read().meta.revision;
    expect(store.revision()).toBe(revision);
    store.mutate((s) => {
      s.business.tagline = "Otro lema";
    });
    expect(store.revision()).toBe(revision + 1);
    store.close();
  });

  it("importa una instalación anterior (todo en un JSON) a las tablas", () => {
    const dir = mkdtempSync(join(tmpdir(), "reservas-legacy-"));
    const file = join(dir, "reservas.db");
    // Base de datos de la versión 2.0: solo la migración 001 y el JSON.
    const legacy = createSeed(REFERENCE);
    const old = new Database(file);
    old.exec(
      readFileSync(
        join(process.cwd(), "src/server/migrations/001_business_state.sql"),
        "utf8",
      ),
    );
    old.exec(
      "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL); INSERT INTO schema_migrations VALUES (1, 0);",
    );
    old
      .prepare(
        "INSERT INTO business_state (id, state, updated_at) VALUES (1, ?, 0)",
      )
      .run(JSON.stringify(legacy));
    old.close();

    const store = new Store(file, { clock: () => REFERENCE, verify: true });
    const state = store.read();
    expect(canonical(withoutClock(state))).toBe(
      canonical(withoutClock({ ...legacy, outbox: legacy.outbox || [] })),
    );
    expect(tables(store.db)).toContain("business_state_legacy");
    expect(tables(store.db)).not.toContain("business_state");
    // Se puede seguir trabajando con normalidad.
    const slot = availability(state, "fisio", tomorrow).slots[0];
    store.mutate((s) =>
      createBooking(s, {
        ...slot,
        serviceId: "fisio",
        operationKey: "tras-importar",
        client: {
          name: "Tras Importar",
          phone: "600123123",
          privacyConsent: true,
        },
      }),
    );
    store.close();
    // Abrir otra vez no vuelve a importar nada.
    const again = new Store(file, { clock: () => REFERENCE });
    expect(again.read().bookings).toHaveLength(legacy.bookings.length + 1);
    again.close();
  });

  it(
    "aguanta varios años de actividad de un negocio",
    { timeout: 60_000 },
    () => {
      // Sin la comprobación de las pruebas: se mide como en producción.
      const store = new Store(":memory:", {
        clock: () => REFERENCE,
        initial: (date) => createSeed(date),
        verify: false,
      });
      // Multiplica las citas, clientes y conversaciones de ejemplo (~×20).
      store.mutate((s) => {
        const clients = s.clients.slice();
        const bookings = s.bookings.slice();
        const conversations = s.conversations.slice();
        for (let copy = 1; copy < 20; copy++) {
          for (const c of clients)
            s.clients.push({ ...c, id: `${c.id}-${copy}` });
          for (const b of bookings)
            s.bookings.push({
              ...b,
              id: `${b.id}-${copy}`,
              code: `${b.code}-${copy}`,
              clientId: `${b.clientId}-${copy}`,
              start: new Date(
                Date.parse(b.start) - copy * 30 * 86400_000,
              ).toISOString(),
              end: new Date(
                Date.parse(b.end) - copy * 30 * 86400_000,
              ).toISOString(),
              status: "atendida",
            });
          for (const c of conversations)
            s.conversations.push({
              ...c,
              id: `${c.id}-${copy}`,
              clientId: `${c.clientId}-${copy}`,
              bookingId: c.bookingId && `${c.bookingId}-${copy}`,
            });
        }
      });
      const state = store.read();
      expect(state.bookings.length).toBeGreaterThan(5000);
      let start = performance.now();
      for (let i = 0; i < 5; i++) store.read();
      const read = (performance.now() - start) / 5;
      const slot = availability(state, "fisio", tomorrow).slots[0];
      start = performance.now();
      store.mutate((s) =>
        createBooking(s, {
          ...slot,
          serviceId: "fisio",
          operationKey: "rendimiento",
          client: {
            name: "Mucho Volumen",
            phone: "600555444",
            privacyConsent: true,
          },
        }),
      );
      const write = performance.now() - start;
      console.log(
        `Volumen: ${state.bookings.length} citas, ${state.conversations.length} conversaciones · lectura ${read.toFixed(0)} ms · reserva ${write.toFixed(0)} ms`,
      );
      // Holgado para máquinas lentas de CI; en un portátil es mucho menos.
      expect(read).toBeLessThan(1500);
      expect(write).toBeLessThan(3000);
      store.close();
    },
  );
});
