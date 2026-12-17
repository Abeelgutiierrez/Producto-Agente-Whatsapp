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
  delivered: "Entregado por WhatsApp",
  read: "Leído por WhatsApp",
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
  // Sin integración, o cliente anonimizado (ya no tiene teléfono).
  if (!integrationEnabled(state) || !input.client.phone) return null;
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

const waId = z.string().min(1).max(200);
export const ackSchema = z.object({
  estado: z.enum(["enviado", "error"]),
  detalle: line(300).optional(),
  /** Id que devuelve WhatsApp al enviar (wamid), para recibir luego su estado. */
  whatsappId: waId.optional(),
});

const messageOf = (state: State, item: OutboxItem) =>
  item.messageId
    ? state.messages.find((m) => m.id === item.messageId)
    : undefined;

/** Texto de estado del mensaje en el historial del cliente. */
function syncMessage(state: State, item: OutboxItem) {
  const message = messageOf(state, item);
  if (!message) return;
  message.status =
    item.status === "error"
      ? `${MESSAGE_STATUS.failed}${item.error ? `: ${item.error}` : ""}`
      : item.readAt
        ? MESSAGE_STATUS.read
        : item.deliveredAt
          ? MESSAGE_STATUS.delivered
          : item.status === "enviado"
            ? MESSAGE_STATUS.sent
            : MESSAGE_STATUS.queued;
}

function setWaId(state: State, item: OutboxItem, id: string | undefined) {
  if (!id || item.waId === id) return;
  if ((state.outbox || []).some((m) => m.waId === id && m !== item))
    throw new DomainError(
      "Ese id de WhatsApp ya está asignado a otro mensaje.",
      409,
    );
  item.waId = id;
}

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
    setWaId(state, item, input.whatsappId);
  } else item.error = input.detalle || "Error sin detalle";
  syncMessage(state, item);
  return item;
}

export const deliverySchema = z.object({
  whatsappId: waId,
  estado: z.enum(["enviado", "entregado", "leido", "error"]),
  detalle: line(300).optional(),
});

/**
 * Estado de entrega que WhatsApp notifica después del envío (webhook de
 * estados). Las notificaciones pueden llegar repetidas o desordenadas: un
 * mensaje leído no vuelve a «entregado».
 */
export function deliveryStatus(state: State, raw: unknown) {
  const input = deliverySchema.parse(raw);
  const item = (state.outbox || []).find((m) => m.waId === input.whatsappId);
  if (!item)
    throw new DomainError("No hay ningún mensaje con ese id de WhatsApp.", 404);
  const now = state.meta.now;
  if (input.estado === "error") {
    item.status = "error";
    item.error = input.detalle || "WhatsApp no pudo entregar el mensaje";
  } else {
    if (item.status !== "enviado") {
      item.status = "enviado";
      item.sentAt ??= now;
      item.error = undefined;
    }
    if (input.estado === "entregado" || input.estado === "leido")
      item.deliveredAt ??= now;
    if (input.estado === "leido") item.readAt ??= now;
  }
  syncMessage(state, item);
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
