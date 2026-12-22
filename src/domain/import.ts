import { randomUUID } from "node:crypto";
import type { Booking, Client, Source, State } from "./types";
import { slotIsFree } from "./availability";
import { event } from "./operations";
import { DomainError, normalizePhone } from "./text";
import { atTime, dateLabel, plusMinutes, timeLabel } from "./time";

/**
 * Importación inicial de pacientes y citas (KAN-8).
 *
 * El negocio sube el CSV que exporta su programa anterior (o un Excel guardado
 * como CSV) y se pasa al panel una sola vez, en un solo sentido:
 * - Una fila con fecha y hora es una cita (y su paciente); sin fecha, solo el paciente.
 * - El paciente se reconoce por teléfono y nombre (como al reservar): no se duplica.
 * - Solo entran citas futuras que caben en el horario y no se solapan.
 * - Importar dos veces el mismo archivo no crea nada nuevo.
 * - No se envía ninguna confirmación por WhatsApp; los recordatorios sí salen
 *   como en cualquier otra cita.
 */

export const IMPORT_MAX_BYTES = 2_000_000;
export const IMPORT_MAX_ROWS = 5_000;
export const IMPORT_ACTOR = "Importación";

export interface ImportIssue {
  /** Número de fila en el archivo (la cabecera es la 1). */
  row: number;
  message: string;
}
export interface ImportReport {
  rows: number;
  /** Columnas reconocidas: campo → cabecera del archivo. */
  columns: Partial<Record<Field, string>>;
  clients: { created: number; updated: number; existing: number };
  bookings: {
    created: number;
    existing: number;
    past: number;
    cancelled: number;
  };
  errors: ImportIssue[];
}

type Field =
  | "name"
  | "phone"
  | "email"
  | "consent"
  | "date"
  | "time"
  | "service"
  | "professional"
  | "status"
  | "source"
  | "note";

/** Nombres de cabecera aceptados (sin tildes, en minúsculas). */
const HEADERS: Record<Field, string[]> = {
  name: [
    "nombre",
    "nombre completo",
    "paciente",
    "cliente",
    "nombre y apellidos",
  ],
  phone: ["telefono", "movil", "tel", "telefono movil", "celular", "whatsapp"],
  email: ["correo", "email", "e-mail", "correo electronico", "mail"],
  consent: [
    "comunicaciones",
    "acepta comunicaciones",
    "consentimiento comunicaciones",
  ],
  date: ["fecha", "dia", "fecha cita", "fecha de la cita"],
  time: ["hora", "hora cita", "hora de inicio", "inicio"],
  service: ["servicio", "tratamiento", "tipo de cita", "especialidad"],
  professional: ["profesional", "fisioterapeuta", "terapeuta", "especialista"],
  status: ["estado"],
  source: ["procedencia", "origen"],
  note: ["notas", "nota", "observaciones", "comentario"],
};

export const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .replace(/\s+/g, " ")
    .trim();

/** Lee un CSV con `;`, `,` o tabulador, con comillas como las de Excel. */
export function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const first = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", "\t", ","]
    .map((d) => [d, first.split(d).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // Quita el apóstrofo que pone la exportación para que Excel no ejecute fórmulas.
  return rows
    .map((r) => r.map((v) => v.replace(/^'(?=[\s]*[=+@-])/, "").trim()))
    .filter((r) => r.some((v) => v !== ""));
}

function mapColumns(header: string[]) {
  const columns: Partial<Record<Field, number>> = {};
  header.forEach((title, index) => {
    const key = fold(title);
    for (const field of Object.keys(HEADERS) as Field[])
      if (columns[field] === undefined && HEADERS[field].includes(key))
        columns[field] = index;
  });
  return columns;
}

/** dd/mm/aaaa, d/m/aa, dd-mm-aaaa o aaaa-mm-dd → aaaa-mm-dd. */
export function parseDate(value: string): string | null {
  const v = value.trim().split(/[ T]/)[0];
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (match) [y, m, d] = [+match[1], +match[2], +match[3]];
  else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v);
    if (!match) return null;
    [d, m, y] = [+match[1], +match[2], +match[3]];
    if (y < 100) y += 2000;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  )
    return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** 9:30, 09:30, 9.30 o 09:30:00 → 09:30. */
export function parseTime(value: string): string | null {
  const match = /^(\d{1,2})[:.h](\d{2})(?::\d{2})?$/.exec(value.trim());
  if (!match || +match[1] > 23 || +match[2] > 59) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

const yes = (value: string) =>
  ["si", "sí", "s", "yes", "1", "true", "x"].includes(fold(value));
const validPhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return (
    /^\+?[\d\s().-]{9,22}$/.test(value.trim()) &&
    digits.length >= 9 &&
    digits.length <= 15
  );
};
const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const SOURCES: Source[] = ["WhatsApp", "teléfono", "presencial", "web"];

/**
 * Busca por nombre sin mayúsculas ni tildes. Con `firstName`, también vale el
 * nombre de pila («Laura García» → Laura). Los servicios exigen el nombre
 * exacto: «Fisioterapia deportiva» no debe entrar como «Fisioterapia».
 */
function findByName<T extends { name: string }>(
  list: T[],
  value: string,
  firstName = false,
) {
  const key = fold(value);
  if (!key) return undefined;
  return (
    list.find((x) => fold(x.name) === key) ??
    (firstName
      ? list.find((x) => fold(x.name).split(" ")[0] === key.split(" ")[0])
      : undefined)
  );
}

/**
 * Aplica la importación sobre `state` y devuelve el informe. Para la vista
 * previa se llama con una copia del estado; para guardar, dentro de la transacción.
 */
export function importData(
  state: State,
  text: string,
  fileName = "archivo",
): ImportReport {
  if (text.length > IMPORT_MAX_BYTES)
    throw new DomainError(
      "El archivo es demasiado grande (máximo 2 MB). Divídelo en varios.",
    );
  const table = parseDelimited(text);
  if (table.length < 2)
    throw new DomainError(
      "El archivo está vacío o solo tiene la cabecera. Usa un CSV con una fila por paciente o por cita.",
    );
  if (table.length - 1 > IMPORT_MAX_ROWS)
    throw new DomainError(
      `El archivo tiene más de ${IMPORT_MAX_ROWS} filas. Divídelo en varios.`,
    );
  const [header, ...rows] = table;
  const col = mapColumns(header);
  if (col.name === undefined || col.phone === undefined)
    throw new DomainError(
      "No encontramos las columnas «Nombre» y «Teléfono». Revisa la primera fila del archivo (ver la guía de importación).",
    );
  if ((col.date === undefined) !== (col.time === undefined))
    throw new DomainError(
      "Para importar citas hacen falta las dos columnas «Fecha» y «Hora».",
    );
  const report: ImportReport = {
    rows: rows.length,
    columns: Object.fromEntries(
      Object.entries(col).map(([field, index]) => [field, header[index!]]),
    ),
    clients: { created: 0, updated: 0, existing: 0 },
    bookings: { created: 0, existing: 0, past: 0, cancelled: 0 },
    errors: [],
  };
  const get = (row: string[], field: Field) =>
    col[field] === undefined ? "" : (row[col[field]!] ?? "").trim();
  const created = new Set<string>();
  const existing = new Set<string>();
  const updated = new Set<string>();
  const now = Date.parse(state.meta.now);
  const activeServices = state.services.filter((s) => s.active);
  const activePros = state.professionals.filter((p) => p.active);

  rows.forEach((row, i) => {
    const line = i + 2;
    const fail = (message: string) =>
      report.errors.push({ row: line, message });
    const name = get(row, "name").replace(/\s+/g, " ").replace(/[<>]/g, "");
    const rawPhone = get(row, "phone");
    const email = get(row, "email").toLowerCase();
    if (name.length < 2) return fail("Falta el nombre del paciente.");
    if (name.length > 60) return fail("El nombre tiene más de 60 caracteres.");
    if (!validPhone(rawPhone))
      return fail(
        `Teléfono no válido: «${rawPhone || "vacío"}» (9 a 15 cifras).`,
      );
    if (email && !validEmail(email))
      return fail(`Correo no válido: «${email}».`);

    // Cita: se valida entera antes de tocar al paciente.
    const rawDate = get(row, "date");
    const rawTime = get(row, "time");
    let appointment:
      { start: string; serviceId: string; professionalId?: string } | undefined;
    if (rawDate || rawTime) {
      const date = parseDate(rawDate);
      const time = parseTime(rawTime);
      if (!date) return fail(`Fecha no válida: «${rawDate}» (usa dd/mm/aaaa).`);
      if (!time) return fail(`Hora no válida: «${rawTime}» (usa hh:mm).`);
      if (fold(get(row, "status")).startsWith("cancel")) {
        report.bookings.cancelled++;
      } else {
        const start = atTime(date, time);
        if (Date.parse(start) <= now) {
          report.bookings.past++;
        } else {
          const rawService = get(row, "service");
          const service = rawService
            ? findByName(activeServices, rawService)
            : activeServices.length === 1
              ? activeServices[0]
              : undefined;
          if (!service)
            return fail(
              rawService
                ? `El servicio «${rawService}» no existe en Configuración → Servicios. Créalo o cambia el nombre en el archivo.`
                : "Falta el servicio de la cita.",
            );
          const rawPro = get(row, "professional");
          let professionalId: string | undefined;
          if (rawPro) {
            const pro = findByName(activePros, rawPro, true);
            if (!pro)
              return fail(
                `El profesional «${rawPro}» no existe en Configuración → Equipo.`,
              );
            if (
              !state.assignments.some(
                (a) =>
                  a.professionalId === pro.id && a.serviceId === service.id,
              )
            )
              return fail(
                `${pro.name} no tiene asignado el servicio ${service.name}.`,
              );
            professionalId = pro.id;
          }
          appointment = { start, serviceId: service.id, professionalId };
        }
      }
    }

    // Paciente: mismo teléfono y nombre = la misma persona.
    const phone = normalizePhone(rawPhone);
    let client: Client | undefined = state.clients.find(
      (c) =>
        !c.anonymizedAt && c.phone === phone && fold(c.name) === fold(name),
    );

    // Hueco de la cita, antes de tocar al paciente: una fila con error no deja nada a medias.
    let slot:
      | { serviceId: string; professionalId: string; end: string }
      | "duplicate"
      | undefined;
    if (appointment) {
      const { start } = appointment;
      const service = state.services.find(
        (s) => s.id === appointment.serviceId,
      )!;
      const end = plusMinutes(start, service.duration);
      const duplicate =
        client &&
        state.bookings.some(
          (b) =>
            b.clientId === client!.id &&
            b.start === start &&
            b.serviceId === service.id &&
            b.status !== "cancelada",
        );
      if (duplicate) slot = "duplicate";
      else {
        const candidates = appointment.professionalId
          ? [appointment.professionalId]
          : state.assignments
              .filter((a) => a.serviceId === service.id)
              .map((a) => a.professionalId)
              .filter((id) => activePros.some((p) => p.id === id));
        const professionalId = candidates.find((id) =>
          slotIsFree(state, id, start, end, state.business.bufferMinutes),
        );
        if (!professionalId)
          return fail(
            `La cita del ${dateLabel(start, "dd/MM/yyyy")} a las ${timeLabel(start)} cae fuera del horario, en un bloqueo o se solapa con otra cita. Revisa el horario o importa esa cita a mano.`,
          );
        slot = { serviceId: service.id, professionalId, end };
      }
    }

    const consent = col.consent !== undefined && yes(get(row, "consent"));
    if (!client) {
      client = {
        id: randomUUID(),
        name,
        phone,
        email,
        privacyConsent: true,
        communicationConsent: consent,
        notes: `Importado de «${fileName.slice(0, 80)}» el ${dateLabel(state.meta.now, "dd/MM/yyyy")}.`,
        createdAt: state.meta.now,
      };
      state.clients.push(client);
      created.add(client.id);
      report.clients.created++;
    } else {
      // Se completa lo que falte; nunca se pisa lo que ya tiene el panel.
      let changed = false;
      if (!client.email && email) {
        client.email = email;
        changed = true;
      }
      if (consent && !client.communicationConsent) {
        client.communicationConsent = true;
        changed = true;
      }
      if (!created.has(client.id)) {
        existing.add(client.id);
        if (changed) updated.add(client.id);
      }
    }

    if (!appointment || !slot) return;
    if (slot === "duplicate") {
      report.bookings.existing++;
      return;
    }
    const service = state.services.find((s) => s.id === slot.serviceId)!;
    const { professionalId, end } = slot;
    const buffer = state.business.bufferMinutes;
    const rawSource = get(row, "source");
    const source =
      SOURCES.find((s) => fold(s) === fold(rawSource)) ?? "teléfono";
    let code: string;
    do {
      code = `RS-${randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase()}`;
    } while (state.bookings.some((b) => b.code === code));
    const booking: Booking = {
      id: randomUUID(),
      code,
      clientId: client.id,
      serviceId: service.id,
      serviceName: service.name,
      professionalId,
      start: appointment.start,
      end,
      duration: service.duration,
      price: service.price,
      bufferMinutes: buffer,
      status: "confirmada",
      source,
      customerNote: "",
      internalNote: get(row, "note").replace(/[<>]/g, "").slice(0, 500),
      createdAt: state.meta.now,
      version: 1,
    };
    state.bookings.push(booking);
    event(
      state,
      booking,
      "Reserva importada",
      IMPORT_ACTOR,
      "",
      booking.status,
    );
    report.bookings.created++;
  });
  report.clients.updated = updated.size;
  report.clients.existing = existing.size - updated.size;
  return report;
}
