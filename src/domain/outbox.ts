import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Booking, Client, OutboxItem, State } from "./types";
import { DomainError, line } from "./text";
import { dateLabel, timeLabel } from "./time";

/**
 * Bandeja de salida de WhatsApp.
 *
 * El panel no habla con WhatsApp directamente: deja aquí los mensajes y n8n
 * los recoge (`GET /api/v1/salida`), los envía y confirma el resultado
 * (`POST /api/v1/salida/{id}`). Sin integración activa, los mensajes se
 * registran como simulados, igual que en la demo.
 */
export const MESSAGE_STATUS = {
  simulated: "Simulado · sin envío real",
  queued: "En cola · WhatsApp",
  sent: "Enviado por WhatsApp",
  failed: "Error al enviar por WhatsApp",
} as const;

export const integrationEnabled = (state: State) =>
  Boolean(state.meta.whatsapp);

/** Estado inicial de un mensaje del historial según haya integración o no. */
export const initialMessageStatus = (state: State) =>
  integrationEnabled(state) ? MESSAGE_STATUS.queued : MESSAGE_STATUS.simulated;

/** Pone un mensaje en cola. Sin integración activa no hace nada. */
export function enqueue(
  state: State,
  input: {
    client: Client;
    text: string;
    kind: string;
    bookingId?: string;
    conversationId?: string;
    messageId?: string;
  },
): OutboxItem | null {
  if (!integrationEnabled(state)) return null;
  const item: OutboxItem = {
    id: randomUUID(),
    clientId: input.client.id,
    phone: input.client.phone,
    name: input.client.name,
    text: input.text,
    kind: input.kind,
    bookingId: input.bookingId,
    conversationId: input.conversationId,
    messageId: input.messageId,
    createdAt: state.meta.now,
    status: "pendiente",
    attempts: 0,
  };
  (state.outbox ??= []).push(item);
  return item;
}

const clientOf = (state: State, booking: Booking) =>
  state.clients.find((c) => c.id === booking.clientId);

/** Aviso al cliente cuando el negocio reprograma o cancela su cita. */
export function enqueueBookingChange(
  state: State,
  booking: Booking,
  kind: "reprogramada" | "cancelada",
) {
  const client = clientOf(state, booking);
  if (!client) return null;
  const first = client.name.split(" ")[0];
  const text =
    kind === "cancelada"
      ? `Hola ${first}, tu cita de ${booking.serviceName} del ${dateLabel(booking.start, "EEEE d 'de' MMMM")} a las ${timeLabel(booking.start)} en ${state.business.name} ha quedado cancelada. Si quieres otra fecha, escríbenos por aquí.`
      : `Hola ${first}, hemos cambiado tu cita de ${booking.serviceName} en ${state.business.name}: ahora es el ${dateLabel(booking.start, "EEEE d 'de' MMMM")} a las ${timeLabel(booking.start)}. Localizador: ${booking.code}.`;
  return enqueue(state, {
    client,
    text,
    kind: kind === "cancelada" ? "Cancelación" : "Cambio de cita",
    bookingId: booking.id,
  });
}

/**
 * Pone en cola el recordatorio de las citas que empiezan dentro de las
 * próximas `hours` horas y aún no lo tienen. Devuelve cuántos ha añadido.
 */
export function queueReminders(
  state: State,
  hours: number,
  reminderText: (booking: Booking) => string,
) {
  if (!integrationEnabled(state) || hours <= 0) return 0;
  const now = Date.parse(state.meta.now);
  const limit = now + hours * 3600_000;
  let added = 0;
  for (const booking of state.bookings) {
    const start = Date.parse(booking.start);
    if (
      booking.reminderQueuedAt ||
      !["confirmada", "pendiente"].includes(booking.status) ||
      start <= now ||
      start > limit
    )
      continue;
    const client = clientOf(state, booking);
    if (!client) continue;
    booking.reminderQueuedAt = state.meta.now;
    enqueue(state, {
      client,
      text: reminderText(booking),
      kind: "Recordatorio",
      bookingId: booking.id,
    });
    added++;
  }
  return added;
}

/** Mensajes pendientes (y los fallidos con menos de 3 intentos), del más antiguo al más nuevo. */
export function pendingOutbox(state: State, limit = 50) {
  return (state.outbox || [])
    .filter(
      (m) =>
        m.status === "pendiente" || (m.status === "error" && m.attempts < 3),
    )
    .slice(0, limit);
}

export const ackSchema = z.object({
  estado: z.enum(["enviado", "error"]),
  detalle: line(300).optional(),
});

/** n8n confirma si el mensaje se ha enviado. */
export function acknowledge(state: State, id: string, raw: unknown) {
  const input = ackSchema.parse(raw);
  const item = (state.outbox || []).find((m) => m.id === id);
  if (!item) throw new DomainError("No existe ese mensaje en la bandeja.", 404);
  item.attempts++;
  item.status = input.estado;
  if (input.estado === "enviado") {
    item.sentAt = state.meta.now;
    item.error = undefined;
  } else item.error = input.detalle || "Error sin detalle";
  const message = item.messageId
    ? state.messages.find((m) => m.id === item.messageId)
    : undefined;
  if (message)
    message.status =
      input.estado === "enviado"
        ? MESSAGE_STATUS.sent
        : `${MESSAGE_STATUS.failed}${input.detalle ? `: ${input.detalle}` : ""}`;
  return item;
}

/** Limpia de la bandeja lo enviado hace más de `days` días. */
export function pruneOutbox(state: State, days = 30) {
  const limit = Date.parse(state.meta.now) - days * 86400_000;
  state.outbox = (state.outbox || []).filter(
    (m) =>
      m.status !== "enviado" || Date.parse(m.sentAt || m.createdAt) > limit,
  );
}
