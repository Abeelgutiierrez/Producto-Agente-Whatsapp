import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Booking, Client, Conversation, State } from "./types";
import { availability } from "./availability";
import {
  recordConversation,
  transcriptSchema,
  withoutDuplicates,
} from "./conversations";
import {
  changeBooking,
  createBooking,
  lookupBooking,
  messageText,
} from "./operations";
import { DomainError, line, normalizePhone, paragraph } from "./text";
import { atTime, dateLabel, dayKey, nextDay, timeLabel } from "./time";
import { isOutsideHours } from "./schedule";

/**
 * Traducción entre la API de integración (`/api/v1`, en español y pensada para
 * n8n y agentes de IA) y las operaciones del dominio.
 */

const WEEKDAYS = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
];
/** Una conversación sigue abierta 24 h desde el último mensaje (ventana de WhatsApp). */
const SESSION_MS = 24 * 3600_000;
const euros = (cents: number) => Math.round(cents) / 100;
const professionalName = (state: State, id: string) =>
  state.professionals.find((p) => p.id === id)?.name || "";

const phoneSchema = z
  .string()
  .trim()
  .refine(
    (v) =>
      v.replace(/\D/g, "").length >= 9 && v.replace(/\D/g, "").length <= 15,
    "Teléfono no válido: entre 9 y 15 cifras, con prefijo internacional si no es español.",
  )
  .transform(normalizePhone);

/** Fecha y hora: `inicio` ISO, o `fecha` (AAAA-MM-DD) + `hora` (HH:mm) en hora de Madrid. */
const whenSchema = z
  .object({
    inicio: z.iso.datetime({ offset: true }).optional(),
    fecha: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    hora: z
      .string()
      .regex(/^([01]?\d|2[0-3]):[0-5]\d$/)
      .optional(),
  })
  .refine((v) => v.inicio || (v.fecha && v.hora), {
    message: "Indica `inicio` (ISO 8601) o `fecha` + `hora`.",
  })
  .transform((v) =>
    v.inicio
      ? new Date(v.inicio).toISOString()
      : atTime(v.fecha!, v.hora!.padStart(5, "0")),
  );

/** Cita tal y como la ve n8n (sin notas internas). */
export function bookingView(state: State, b: Booking) {
  return {
    id: b.id,
    codigo: b.code,
    estado: b.status,
    servicioId: b.serviceId,
    servicio: b.serviceName,
    profesionalId: b.professionalId,
    profesional: professionalName(state, b.professionalId),
    inicio: b.start,
    fin: b.end,
    fecha: dayKey(b.start),
    hora: timeLabel(b.start),
    texto: `${dateLabel(b.start, "EEEE d 'de' MMMM")} a las ${timeLabel(b.start)}`,
    duracionMin: b.duration,
    precioEuros: euros(b.price),
    origen: b.source,
    mensajeConfirmacion: messageText(state, b, "confirmation"),
  };
}

/** Datos del negocio para el agente: servicios, equipo, horario y normas. */
export function businessInfo(state: State) {
  const b = state.business;
  const hours = Array.from({ length: 7 }, (_, i) => (i + 1) % 7).map((day) => {
    const ranges = state.schedules
      .filter(
        (s) =>
          s.weekday === day &&
          state.professionals.some(
            (p) => p.id === s.professionalId && p.active,
          ),
      )
      .map((s) => [s.startTime, s.endTime] as const)
      .sort((x, y) => x[0].localeCompare(y[0]));
    // Une los tramos solapados de distintos profesionales.
    const merged: [string, string][] = [];
    for (const [start, end] of ranges) {
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = end > last[1] ? end : last[1];
      else merged.push([start, end]);
    }
    return {
      dia: WEEKDAYS[day],
      abierto: merged.length > 0,
      tramos: merged.map(([desde, hasta]) => ({ desde, hasta })),
    };
  });
  return {
    nombre: b.name,
    lema: b.tagline,
    direccion: b.address,
    telefono: b.phone,
    zonaHoraria: b.timezone,
    ahora: state.meta.now,
    abiertoAhora: !isOutsideHours(state, state.meta.now),
    normas: {
      antelacionMinimaHoras: b.minNoticeHours,
      diasMaximosParaReservar: b.maxAdvanceDays,
      cancelarOCambiarHastaHorasAntes: b.cancellationHours,
    },
    horario: hours,
    servicios: state.services
      .filter((s) => s.active)
      .map((s) => ({
        id: s.id,
        nombre: s.name,
        descripcion: s.description,
        duracionMin: s.duration,
        precioEuros: euros(s.price),
        profesionales: state.assignments
          .filter((a) => a.serviceId === s.id)
          .map((a) => a.professionalId)
          .filter((id) =>
            state.professionals.some((p) => p.id === id && p.active),
          ),
      })),
    profesionales: state.professionals
      .filter((p) => p.active)
      .map((p) => ({ id: p.id, nombre: p.name, rol: p.role })),
    bloqueos: state.blocks
      .filter((x) => x.end >= state.meta.now)
      .map((x) => ({
        profesionalId: x.professionalId,
        desde: x.start,
        hasta: x.end,
        motivo: x.reason,
      })),
  };
}

export const availabilityQuery = z.object({
  servicio: z.string().min(1, "Falta `servicio` (id del servicio)."),
  desde: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dias: z.coerce.number().int().min(1).max(31).default(7),
  profesional: z.string().optional(),
});

/** Huecos libres agrupados por día, con las horas únicas para ofrecer al cliente. */
export function availabilityView(state: State, raw: unknown) {
  const q = availabilityQuery.parse(raw);
  if (!state.services.some((s) => s.id === q.servicio && s.active))
    throw new DomainError(`No existe el servicio «${q.servicio}».`, 404);
  const from = q.desde || dayKey(state.meta.now);
  return Array.from({ length: q.dias }, (_, i) => {
    const day = availability(
      state,
      q.servicio,
      nextDay(from, i),
      q.profesional || undefined,
    );
    return {
      fecha: day.date,
      dia: dateLabel(day.date, "EEEE d 'de' MMMM"),
      horas: [...new Set(day.slots.map((s) => timeLabel(s.start)))],
      huecos: day.slots.map((s) => ({
        inicio: s.start,
        hora: timeLabel(s.start),
        profesionalId: s.professionalId,
        profesional: professionalName(state, s.professionalId),
      })),
      motivo: day.slots.length ? "" : day.reason,
    };
  });
}

const clientsByPhone = (state: State, phone: string) =>
  state.clients.filter((c) => c.phone === phone);

/** Cliente(s) con ese teléfono y sus citas próximas. */
export function clientView(state: State, rawPhone: string) {
  const phone = phoneSchema.parse(rawPhone);
  const clients = clientsByPhone(state, phone);
  const ids = new Set(clients.map((c) => c.id));
  const mine = state.bookings.filter((b) => ids.has(b.clientId));
  const upcoming = mine
    .filter(
      (b) =>
        ["pendiente", "confirmada"].includes(b.status) &&
        b.end >= state.meta.now,
    )
    .sort((a, b) => a.start.localeCompare(b.start));
  const conversation = latestConversation(state, ids);
  return {
    telefono: phone,
    existe: clients.length > 0,
    clientes: clients.map((c) => ({ id: c.id, nombre: c.name })),
    citasProximas: upcoming.map((b) => bookingView(state, b)),
    visitasAnteriores: mine.filter((b) => b.status === "atendida").length,
    conversacion: conversation ? conversationView(conversation) : null,
  };
}

function latestConversation(state: State, clientIds: Set<string>) {
  return state.conversations
    .filter((c) => clientIds.has(c.clientId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}
/** Conversación abierta (no resuelta y activa en las últimas 24 h) de ese teléfono. */
function openConversation(state: State, phone: string) {
  const ids = new Set(clientsByPhone(state, phone).map((c) => c.id));
  const last = latestConversation(state, ids);
  return last &&
    last.status !== "resuelta" &&
    Date.parse(state.meta.now) - Date.parse(last.updatedAt) < SESSION_MS
    ? last
    : undefined;
}
const conversationView = (c: Conversation) => ({
  id: c.id,
  estado: c.status,
  /** El negocio ha tomado el control: el agente no debe contestar. */
  atendidaPorPersona: c.takenOver,
  actualizada: c.updatedAt,
});

const bookingRequest = z.object({
  servicio: z.string().min(1),
  profesional: z.string().optional(),
  nombre: line(60, 2, "Falta el nombre del cliente."),
  telefono: z.string(),
  nota: paragraph(500).default(""),
  /** Clave para no duplicar la cita si n8n reintenta la petición. */
  operacion: z.string().min(8).max(150).optional(),
  /** Mensajes de la conversación que han dado lugar a la reserva. */
  conversacion: z
    .array(
      z.object({
        de: z.enum(["cliente", "agente"]),
        texto: paragraph(1500, 1),
        /** Id del mensaje en WhatsApp (wamid): evita duplicarlo si se reenvía. */
        id: z.string().min(1).max(200).optional(),
      }),
    )
    .max(80)
    .optional(),
});

/** Reserva hecha por el agente de WhatsApp. */
export function createWhatsAppBooking(state: State, raw: unknown) {
  const input = bookingRequest.parse(raw);
  const start = whenSchema.parse(raw);
  const phone = phoneSchema.parse(input.telefono);
  const operationKey =
    input.operacion ||
    `wa-${createHash("sha256")
      .update(`${phone}|${input.servicio}|${start}`)
      .digest("hex")
      .slice(0, 32)}`;
  // Reintento de una petición ya atendida: se devuelve la misma cita.
  const repeated = state.operations.find((o) => o.id === operationKey);
  const previous =
    repeated && state.bookings.find((b) => b.id === repeated.bookingId);
  if (previous) return bookingView(state, previous);
  let professionalId = input.profesional;
  if (!professionalId) {
    const slot = availability(state, input.servicio, dayKey(start)).slots.find(
      (s) => s.start === start,
    );
    if (!slot)
      throw new DomainError(
        "Esa hora no está libre. Consulta /api/v1/disponibilidad y ofrece otra.",
        409,
      );
    professionalId = slot.professionalId;
  }
  // Si ya hay una conversación abierta con este teléfono (registrada con
  // /mensajes), la cita se enlaza a ella en lugar de crear otra.
  const open = openConversation(state, phone);
  const transcript = input.conversacion
    ? withoutDuplicates(
        state,
        input.conversacion.map((m) => ({
          from: m.de,
          text: m.texto,
          ...(m.id ? { waId: m.id } : {}),
        })),
      ).fresh
    : undefined;
  const before = state.bookings.length;
  const booking = createBooking(state, {
    serviceId: input.servicio,
    professionalId,
    start,
    operationKey,
    client: {
      name: input.nombre,
      phone,
      email: "",
      // Al reservar por WhatsApp el cliente acepta el uso de sus datos para la cita.
      privacyConsent: true,
      communicationConsent: false,
    },
    customerNote: input.nota,
    source: "WhatsApp",
    transcript: open ? undefined : transcript,
  });
  const created = state.bookings.length > before;
  if (created && open) {
    const event = state.events.at(-1);
    if (event?.bookingId === booking.id) event.actor = "Agente de WhatsApp";
    open.messages.push(
      ...(transcript || []).map((m) => ({ ...m, at: state.meta.now })),
    );
    open.bookingId ??= booking.id;
    open.status = "reservada";
    open.updatedAt = state.meta.now;
  } else if (created && !transcript?.length)
    recordConversation(state, {
      clientId: booking.clientId,
      bookingId: booking.id,
      status: "reservada",
      transcript: [],
      closing: `Cita de ${booking.serviceName} reservada por WhatsApp para el ${dateLabel(booking.start, "EEEE d")} a las ${timeLabel(booking.start)}. Localizador: ${booking.code}.`,
    });
  return bookingView(state, booking);
}

/** Busca una cita por localizador comprobando que es de ese teléfono. */
export function findBooking(state: State, code: string, rawPhone: string) {
  const phone = phoneSchema.parse(rawPhone);
  return lookupBooking(state, code, phone);
}

const phoneBody = z.object({ telefono: z.string() });

/** Cancelación pedida por el cliente (respeta el plazo de cancelación). */
export function cancelWhatsAppBooking(
  state: State,
  code: string,
  raw: unknown,
) {
  const { telefono } = phoneBody.parse(raw);
  const booking = findBooking(state, code, telefono);
  if (booking.status === "cancelada") return bookingView(state, booking);
  const changed = changeBooking(
    state,
    { id: booking.id, version: booking.version, status: "cancelada" },
    "Cliente",
  );
  return bookingView(state, changed);
}

/** Cambio de fecha u hora pedido por el cliente (respeta el plazo). */
export function rescheduleWhatsAppBooking(
  state: State,
  code: string,
  raw: unknown,
) {
  const { telefono } = phoneBody.parse(raw);
  const input = z.object({ profesional: z.string().optional() }).parse(raw);
  const start = whenSchema.parse(raw);
  const booking = findBooking(state, code, telefono);
  let professionalId = input.profesional;
  if (!professionalId) {
    const slot = availability(
      state,
      booking.serviceId,
      dayKey(start),
      undefined,
      booking.id,
      booking,
    ).slots.find((s) => s.start === start);
    if (!slot)
      throw new DomainError(
        "Esa hora no está libre. Consulta /api/v1/disponibilidad y ofrece otra.",
        409,
      );
    professionalId = slot.professionalId;
  }
  const changed = changeBooking(
    state,
    { id: booking.id, version: booking.version, start, professionalId },
    "Cliente",
  );
  return bookingView(state, changed);
}

const messagesRequest = z.object({
  telefono: z.string(),
  nombre: line(60).optional(),
  mensajes: z
    .array(
      z.object({
        de: z.enum(["cliente", "agente"]),
        texto: paragraph(1500, 1),
        /** Id del mensaje en WhatsApp (wamid): evita duplicarlo si se reenvía. */
        id: z.string().min(1).max(200).optional(),
      }),
    )
    .min(1)
    .max(50),
  /** Pasar la conversación a una persona del negocio. */
  escalar: z.boolean().default(false),
  /** Marcar la conversación como resuelta. */
  resolver: z.boolean().default(false),
});

/**
 * Registra mensajes de WhatsApp en la conversación del cliente (la crea si no
 * hay una abierta) para que el negocio los vea en el panel.
 */
export function logMessages(state: State, raw: unknown) {
  const input = messagesRequest.parse(raw);
  const phone = phoneSchema.parse(input.telefono);
  let clients = clientsByPhone(state, phone);
  if (!clients.length) {
    const client: Client = {
      id: randomUUID(),
      name: input.nombre && input.nombre.length >= 2 ? input.nombre : phone,
      phone,
      email: "",
      privacyConsent: false,
      communicationConsent: false,
      notes: "",
      createdAt: state.meta.now,
    };
    state.clients.push(client);
    clients = [client];
  }
  const open = openConversation(state, phone);
  const { fresh: transcript, duplicates } = withoutDuplicates(
    state,
    input.mensajes.map((m) => ({
      from: m.de,
      text: m.texto,
      ...(m.id ? { waId: m.id } : {}),
    })),
  );
  // Reintento de n8n con mensajes ya guardados: no se crea nada nuevo.
  const known = !transcript.length
    ? state.conversations.find((c) =>
        c.messages.some((m) => m.waId === input.mensajes[0].id),
      )
    : undefined;
  let conversation: Conversation;
  if (known) conversation = known;
  else if (open) {
    open.messages.push(
      ...transcript.map((m) => ({ ...m, at: state.meta.now })),
    );
    open.updatedAt = state.meta.now;
    conversation = open;
  } else
    conversation = recordConversation(state, {
      clientId: clients[0].id,
      status: "consulta",
      transcript: transcriptSchema.parse(transcript),
    });
  if (input.escalar) {
    conversation.status = "escalada";
    conversation.escalated = true;
  }
  if (input.resolver) {
    conversation.status = "resuelta";
    conversation.takenOver = false;
  }
  return {
    ...conversationView(conversation),
    nuevos: transcript.length,
    duplicados: duplicates,
  };
}

/** Mensaje de la bandeja tal y como lo recibe n8n. */
export function outboxView(state: State, id: string) {
  const m = state.outbox.find((x) => x.id === id)!;
  const booking = m.bookingId
    ? state.bookings.find((b) => b.id === m.bookingId)
    : undefined;
  return {
    id: m.id,
    telefono: m.phone,
    /** Teléfono sin «+», como lo espera la API de WhatsApp. */
    whatsapp: m.phone.replace(/\D/g, ""),
    nombre: m.name,
    tipo: m.kind,
    texto: m.text,
    codigoCita: booking?.code ?? null,
    conversacionId: m.conversationId ?? null,
    creado: m.createdAt,
    intentos: m.attempts,
    ultimoError: m.error ?? null,
  };
}
