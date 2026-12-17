import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "@/server/db";
import { initialState } from "@/server/setup";
import { availability } from "@/domain/availability";
import { createBooking, emptyAgenda, loadSample } from "@/domain/operations";
import { dayKey, nextDay } from "@/domain/time";
import { REFERENCE, sampleStore } from "./helpers";

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

describe("almacén del negocio", () => {
  it("usa la hora real (del reloj) en cada lectura", () => {
    let now = REFERENCE;
    const store = new Store(":memory:", { clock: () => now });
    expect(store.read().meta.now).toBe(REFERENCE.toISOString());
    now = new Date(REFERENCE.getTime() + 3600_000);
    expect(store.read().meta.now).toBe(now.toISOString());
    store.close();
  });
  it("cada cambio sube la revisión y se guarda", () => {
    const store = sampleStore();
    const before = store.read().meta.revision;
    store.mutate((s) => {
      s.business.tagline = "Nuevo lema";
    });
    const after = store.read();
    expect(after.meta.revision).toBe(before + 1);
    expect(after.business.tagline).toBe("Nuevo lema");
    store.close();
  });
  it("un error deshace la transacción completa", () => {
    const store = sampleStore();
    const before = store.read();
    expect(() =>
      store.mutate((s) => {
        s.business.tagline = "No debe guardarse";
        throw new Error("fallo");
      }),
    ).toThrow("fallo");
    expect(store.read().business.tagline).toBe(before.business.tagline);
    expect(store.read().meta.revision).toBe(before.meta.revision);
    store.close();
  });
  it("vaciar la agenda conserva servicios, equipo y horarios", () => {
    const store = sampleStore();
    const before = store.read();
    store.replace((s) => emptyAgenda(s));
    const after = store.read();
    expect(after.bookings).toHaveLength(0);
    expect(after.clients).toHaveLength(0);
    expect(after.services).toEqual(before.services);
    expect(after.schedules).toEqual(before.schedules);
    expect(after.meta.revision).toBe(before.meta.revision + 1);
    store.replace((s) => loadSample(s));
    expect(store.read().bookings.length).toBeGreaterThan(0);
    store.close();
  });
  it("aplica las migraciones una sola vez y hace copias de seguridad", async () => {
    const dir = mkdtempSync(join(tmpdir(), "reservas-store-"));
    const file = join(dir, "reservas.db");
    const store = sampleStore(file);
    const slot = availability(
      store.read(),
      "fisio",
      nextDay(dayKey(REFERENCE.toISOString()), 1),
    ).slots[0];
    store.mutate((s) =>
      createBooking(s, {
        ...slot,
        serviceId: "fisio",
        operationKey: "copia-de-seguridad",
        client: {
          name: "Copia Prueba",
          phone: "600111222",
          privacyConsent: true,
        },
      }),
    );
    await store.backup(join(dir, "copias", "copia.db"));
    store.close();
    expect(existsSync(join(dir, "copias", "copia.db"))).toBe(true);
    const copy = new Store(join(dir, "copias", "copia.db"));
    expect(copy.read().clients.some((c) => c.name === "Copia Prueba")).toBe(
      true,
    );
    const versions = copy.db
      .prepare("SELECT version FROM schema_migrations")
      .all();
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    copy.close();
    rmSync(dir, { recursive: true });
  });
});

describe("instalación inicial", () => {
  it("por defecto empieza con la agenda vacía y el nombre configurado", () => {
    process.env.BUSINESS_NAME = "Taller Pérez";
    process.env.BUSINESS_SECTOR = "taller";
    delete process.env.SAMPLE_DATA;
    const state = initialState(REFERENCE);
    expect(state.business.name).toBe("Taller Pérez");
    expect(state.meta.sector).toBe("taller");
    expect(state.bookings).toHaveLength(0);
    expect(state.clients).toHaveLength(0);
    expect(state.services.length).toBeGreaterThan(0);
    expect(state.schedules.length).toBeGreaterThan(0);
  });
  it("con SAMPLE_DATA=true carga los datos de ejemplo", () => {
    process.env.SAMPLE_DATA = "true";
    process.env.BUSINESS_SECTOR = "no-existe";
    const state = initialState(REFERENCE);
    expect(state.meta.sector).toBe("clinica");
    expect(state.bookings.length).toBeGreaterThan(0);
  });
});
