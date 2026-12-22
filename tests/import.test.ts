import { describe, it, expect } from "vitest";
import { sampleStore } from "./helpers";
import { emptyAgenda } from "@/domain/operations";
import {
  importData,
  parseDate,
  parseDelimited,
  parseTime,
} from "@/domain/import";
import { csv, exportTable } from "@/domain/export";
import { atTime, nextDay } from "@/domain/time";

// Fecha de las pruebas: lunes 7-9-2026 a las 10:00 (Madrid).
const MAÑANA = "08/09/2026";
const HEADER = "Nombre;Teléfono;Correo;Fecha;Hora;Servicio;Profesional;Notas";

function emptyStore() {
  const store = sampleStore();
  store.replace((s) => emptyAgenda(s));
  return store;
}
const fileOf = (...rows: string[]) => [HEADER, ...rows].join("\r\n");

describe("lectura del archivo", () => {
  it("entiende CSV de Excel con ;, comillas, BOM y celdas protegidas", () => {
    const rows = parseDelimited(
      '\uFEFFNombre;Notas\r\n"Ana ""la de la rodilla""";"línea 1\nlínea 2"\r\n\'=raro;x\r\n',
    );
    expect(rows).toEqual([
      ["Nombre", "Notas"],
      ['Ana "la de la rodilla"', "línea 1\nlínea 2"],
      ["=raro", "x"],
    ]);
  });
  it("detecta comas y tabuladores", () => {
    expect(parseDelimited("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseDelimited("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
  it("acepta fechas y horas en los formatos habituales", () => {
    expect(parseDate("8/9/26")).toBe("2026-09-08");
    expect(parseDate("08-09-2026")).toBe("2026-09-08");
    expect(parseDate("2026-09-08")).toBe("2026-09-08");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseTime("9:30")).toBe("09:30");
    expect(parseTime("09.30")).toBe("09:30");
    expect(parseTime("09:30:00")).toBe("09:30");
    expect(parseTime("25:00")).toBeNull();
  });
});

describe("importación inicial de pacientes y citas (KAN-8)", () => {
  it("importa pacientes y citas futuras sin duplicar y sin enviar confirmaciones", () => {
    const store = emptyStore();
    const text = fileOf(
      `Ana Pérez;600111222;ana@ejemplo.es;${MAÑANA};10:00;Fisioterapia;Laura;Rodilla`,
      `Ana Pérez;600 111 222;;;;;;`,
      `Luis Gómez;+34 600 333 444;;${MAÑANA};11:00;fisioterapia;;`,
      `Marta Ruiz;600555666;;;;;;`,
    );
    const report = store.mutate((s) => importData(s, text, "pacientes.csv"));
    expect(report.errors).toEqual([]);
    expect(report.clients).toEqual({ created: 3, updated: 0, existing: 0 });
    expect(report.bookings.created).toBe(2);
    const state = store.read();
    expect(state.clients).toHaveLength(3);
    const ana = state.clients.find((c) => c.name === "Ana Pérez")!;
    expect(ana.phone).toBe("+34600111222");
    expect(ana.notes).toContain("pacientes.csv");
    const cita = state.bookings.find((b) => b.clientId === ana.id)!;
    expect(cita.start).toBe(atTime("2026-09-08", "10:00"));
    expect(cita.professionalId).toBe("laura");
    expect(cita.internalNote).toBe("Rodilla");
    expect(state.events.at(-1)?.actor).toBe("Importación");
    // No se manda ninguna confirmación a los pacientes importados.
    expect(state.outbox).toHaveLength(0);
    expect(state.messages).toHaveLength(0);

    // Importar otra vez el mismo archivo no crea nada.
    const again = store.mutate((s) => importData(s, text, "pacientes.csv"));
    expect(again.clients).toEqual({ created: 0, updated: 0, existing: 3 });
    expect(again.bookings).toMatchObject({ created: 0, existing: 2 });
    expect(store.read().clients).toHaveLength(3);
    expect(store.read().bookings).toHaveLength(2);
  });

  it("completa al paciente que ya estaba y respeta a familiares con el mismo móvil", () => {
    const store = emptyStore();
    store.mutate((s) =>
      importData(s, "Nombre;Teléfono\nAna Pérez;600111222", "a.csv"),
    );
    const report = store.mutate((s) =>
      importData(
        s,
        "Nombre;Teléfono;Correo;Comunicaciones\nana pérez;600111222;ana@ejemplo.es;Sí\nPablo Pérez;600111222;;No",
        "b.csv",
      ),
    );
    expect(report.clients).toEqual({ created: 1, updated: 1, existing: 0 });
    const ana = store.read().clients.find((c) => c.name === "Ana Pérez")!;
    expect(ana.email).toBe("ana@ejemplo.es");
    expect(ana.communicationConsent).toBe(true);
    expect(store.read().clients).toHaveLength(2);
  });

  it("explica por qué no entra cada fila y no importa citas que chocan", () => {
    const store = emptyStore();
    const report = store.mutate((s) =>
      importData(
        s,
        fileOf(
          `A;12;;;;;;`,
          `Bea;600111222;no-es-correo;;;;;`,
          `Carla;600111333;;31/02/2026;10:00;Fisioterapia;;`,
          `Dani;600111444;;${MAÑANA};10:00;Fisioterapia deportiva;;`,
          `Eva;600111555;;${MAÑANA};10:00;Fisioterapia;Carlos;`,
          `Fran;600111666;;${MAÑANA};22:00;Fisioterapia;;`,
          `Gema;600111777;;${MAÑANA};10:00;Fisioterapia;Laura García;`,
          `Hugo;600111888;;${MAÑANA};10:00;Fisioterapia;Laura;`,
          `Irene;600111999;;01/09/2026;10:00;Fisioterapia;;`,
          `Juan;600222111;;${MAÑANA};12:00;Fisioterapia;;`,
        ),
        "c.csv",
      ),
    );
    const byRow = Object.fromEntries(
      report.errors.map((e) => [e.row, e.message]),
    );
    expect(byRow[2]).toMatch(/nombre/i);
    expect(byRow[3]).toMatch(/Correo no válido/);
    expect(byRow[4]).toMatch(/Fecha no válida/);
    expect(byRow[5]).toMatch(/servicio «Fisioterapia deportiva» no existe/);
    expect(byRow[6]).toMatch(/Carlos no tiene asignado/);
    expect(byRow[7]).toMatch(/fuera del horario/);
    expect(byRow[9]).toMatch(/se solapa/);
    expect(byRow[8]).toBeUndefined();
    expect(report.bookings.past).toBe(1);
    expect(report.bookings.created).toBe(2);
    // Las filas con error no crean pacientes a medias.
    const names = store.read().clients.map((c) => c.name);
    expect(names).not.toContain("Dani");
    expect(names).toContain("Irene");
  });

  it("vuelve a importar lo que exporta el propio panel", () => {
    const source = sampleStore();
    const state = source.read();
    const from = state.meta.now.slice(0, 10);
    const filters = { from, to: nextDay(from, 30) };
    const text = csv(exportTable(state, filters, "bookings"));
    const target = emptyStore();
    const report = target.mutate((s) => importData(s, text, "export.csv"));
    const future = state.bookings.filter(
      (b) =>
        Date.parse(b.start) > Date.parse(state.meta.now) &&
        b.start.slice(0, 10) <= filters.to &&
        b.status !== "cancelada",
    );
    expect(report.bookings.created + report.errors.length).toBeGreaterThan(0);
    expect(report.bookings.created).toBeLessThanOrEqual(future.length);
    expect(report.columns).toMatchObject({
      name: "Cliente",
      phone: "Teléfono",
      date: "Fecha",
      time: "Hora",
    });
  });

  it("rechaza archivos sin las columnas mínimas", () => {
    const store = emptyStore();
    expect(() =>
      store.mutate((s) => importData(s, "Nombre;Email\nAna;a@b.es")),
    ).toThrow(/Nombre» y «Teléfono/);
    expect(() =>
      store.mutate((s) =>
        importData(s, "Nombre;Teléfono;Fecha\nAna;600111222;08/09/2026"),
      ),
    ).toThrow(/Fecha» y «Hora/);
  });

  it("importa 200 pacientes y 50 citas en menos de 10 s", () => {
    const store = emptyStore();
    const rows: string[] = [];
    for (let i = 0; i < 200; i++) {
      const phone = `6${String(10000000 + i).padStart(8, "0")}`;
      if (i < 50) {
        // Martes a viernes y el lunes siguiente (el sábado cierra a las 13:00).
        const day = nextDay("2026-09-08", [0, 1, 2, 3, 6][Math.floor(i / 10)]);
        const [y, m, d] = day.split("-");
        const hour = 9 + (i % 5);
        rows.push(
          `Paciente ${i};${phone};;${d}/${m}/${y};${hour}:00;Fisioterapia;${i % 10 < 5 ? "Laura" : "Marta"};`,
        );
      } else rows.push(`Paciente ${i};${phone};;;;;;`);
    }
    const started = performance.now();
    const report = store.mutate((s) => importData(s, fileOf(...rows)));
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(report.clients.created).toBe(200);
    expect(report.errors).toEqual([]);
    expect(report.bookings.created).toBe(50);
  });
});
