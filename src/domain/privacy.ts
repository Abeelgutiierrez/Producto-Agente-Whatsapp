import { z } from "zod";
import type { State } from "./types";
import { DomainError } from "./text";

/**
 * Protección de datos (RGPD).
 *
 * - Derecho de acceso: `clientData` reúne todo lo que el negocio guarda de un
 *   cliente, para entregárselo.
 * - Derecho de supresión: `anonymizeClient` borra sus datos personales y sus
 *   conversaciones, pero conserva las citas (sin nombre ni notas) para que los
 *   informes y la contabilidad sigan cuadrando.
 * - Conservación limitada: `applyRetention` borra las conversaciones de
 *   WhatsApp sin actividad desde hace más de N meses.
 */

export const ANONYMIZED_NAME = "Cliente anonimizado";
const ACTIVE = ["pendiente", "confirmada"];

const find = (state: State, id: string) => {
  const client = state.clients.find((c) => c.id === id);
  if (!client) throw new DomainError("Cliente no encontrado.", 404);
  return client;
};

/** Todo lo que se guarda de un cliente (derecho de acceso y portabilidad). */
export function clientData(state: State, id: string) {
  const client = find(state, id);
  const bookings = state.bookings.filter((b) => b.clientId === id);
  const bookingIds = new Set(bookings.map((b) => b.id));
  const professional = (pid: string) =>
    state.professionals.find((p) => p.id === pid)?.name || "";
  return {
    negocio: state.business.name,
    generado: state.meta.now,
    cliente: {
      nombre: client.name,
      telefono: client.phone,
      email: client.email,
      notas: client.notes,
      alta: client.createdAt,
      consentimientoPrivacidad: client.privacyConsent,
      consentimientoComunicaciones: client.communicationConsent,
      anonimizado: client.anonymizedAt ?? null,
    },
    citas: bookings.map((b) => ({
      localizador: b.code,
      servicio: b.serviceName,
      profesional: professional(b.professionalId),
      inicio: b.start,
      fin: b.end,
      precio: b.price / 100,
      estado: b.status,
      origen: b.source,
      notaDelCliente: b.customerNote,
      creada: b.createdAt,
      historial: state.events
        .filter((e) => e.bookingId === b.id)
        .map((e) => ({ fecha: e.at, accion: e.action, autor: e.actor })),
    })),
    conversaciones: state.conversations
      .filter((c) => c.clientId === id)
      .map((c) => ({
        inicio: c.startedAt,
        estado: c.status,
        mensajes: c.messages.map((m) => ({
          de: m.from,
          texto: m.text,
          fecha: m.at,
        })),
      })),
    mensajesEnviados: state.messages
      .filter(
        (m) =>
          m.clientId === id || (m.bookingId && bookingIds.has(m.bookingId)),
      )
      .map((m) => ({ fecha: m.at, tipo: m.kind, texto: m.text })),
    listaDeEspera: state.waitlist
      .filter((w) => w.clientId === id)
      .map((w) => ({
        servicio: state.services.find((s) => s.id === w.serviceId)?.name || "",
        desde: w.createdAt,
      })),
  };
}

export const anonymizeSchema = z.object({
  id: z.string().min(1),
  confirmation: z.literal("ANONIMIZAR", {
    error: "Escribe ANONIMIZAR para confirmar.",
  }),
});

/**
 * Derecho de supresión. Borra nombre, teléfono, correo, notas,
 * conversaciones, mensajes, lista de espera y la bandeja de salida del
 * cliente. Sus citas pasadas se conservan sin datos personales (para los
 * informes de ingresos y la contabilidad). No se puede deshacer.
 */
export function anonymizeClient(state: State, raw: unknown) {
  const input = anonymizeSchema.parse(raw);
  const client = find(state, input.id);
  if (client.anonymizedAt)
    throw new DomainError("Este cliente ya está anonimizado.", 409);
  const now = Date.parse(state.meta.now);
  const bookings = state.bookings.filter((b) => b.clientId === client.id);
  if (
    bookings.some((b) => ACTIVE.includes(b.status) && Date.parse(b.end) > now)
  )
    throw new DomainError(
      "Tiene citas pendientes. Cancélalas antes de anonimizar al cliente.",
      409,
    );
  const bookingIds = new Set(bookings.map((b) => b.id));

  Object.assign(client, {
    name: ANONYMIZED_NAME,
    phone: "",
    email: "",
    notes: "",
    privacyConsent: false,
    communicationConsent: false,
    anonymizedAt: state.meta.now,
  });
  for (const b of bookings) {
    b.customerNote = "";
    b.internalNote = "";
  }
  // Las notas pueden aparecer en el historial de cambios de la cita.
  for (const e of state.events)
    if (bookingIds.has(e.bookingId) && /nota/i.test(e.action)) {
      e.before = "";
      e.after = "";
    }
  const conversations = new Set(
    state.conversations
      .filter((c) => c.clientId === client.id)
      .map((c) => c.id),
  );
  const removed = {
    conversaciones: conversations.size,
    mensajes: 0,
    bandeja: 0,
    listaDeEspera: 0,
  };
  const outboxBefore = state.outbox.length;
  state.outbox = state.outbox.filter(
    (m) =>
      m.clientId !== client.id &&
      !(m.conversationId && conversations.has(m.conversationId)),
  );
  removed.bandeja = outboxBefore - state.outbox.length;
  const messagesBefore = state.messages.length;
  state.messages = state.messages.filter(
    (m) =>
      m.clientId !== client.id && !(m.bookingId && bookingIds.has(m.bookingId)),
  );
  removed.mensajes = messagesBefore - state.messages.length;
  state.conversations = state.conversations.filter(
    (c) => !conversations.has(c.id),
  );
  const waitlistBefore = state.waitlist.length;
  state.waitlist = state.waitlist.filter((w) => w.clientId !== client.id);
  removed.listaDeEspera = waitlistBefore - state.waitlist.length;
  // La huella de idempotencia se calculó con el nombre y el teléfono.
  state.operations = state.operations.filter(
    (o) => !bookingIds.has(o.bookingId),
  );
  return { id: client.id, anonimizado: client.anonymizedAt, borrado: removed };
}

/** Meses que se guardan las conversaciones de WhatsApp (0 = sin límite). */
export function retentionMonths(
  value = process.env.CONVERSATION_RETENTION_MONTHS,
) {
  if (value === undefined || value.trim() === "") return 24;
  const months = Number(value);
  return Number.isFinite(months) && months >= 0 ? Math.floor(months) : 24;
}

/** Conversaciones que han superado el plazo de conservación. */
export function expiredConversations(state: State, months: number) {
  if (months <= 0) return [];
  const limit = new Date(state.meta.now);
  limit.setUTCMonth(limit.getUTCMonth() - months);
  const cutoff = limit.getTime();
  return state.conversations.filter(
    (c) =>
      Date.parse(c.updatedAt) < cutoff &&
      // Una conversación que espera a una persona no se borra sola.
      c.status !== "escalada",
  );
}

/**
 * Borra las conversaciones de WhatsApp sin actividad desde hace más de
 * `months` meses (y lo que quede de ellas en la bandeja). Las citas no se
 * tocan. Devuelve cuántas ha borrado.
 */
export function applyRetention(state: State, months: number) {
  const expired = new Set(expiredConversations(state, months).map((c) => c.id));
  if (!expired.size) return 0;
  state.conversations = state.conversations.filter((c) => !expired.has(c.id));
  state.outbox = state.outbox.filter(
    (m) => !(m.conversationId && expired.has(m.conversationId)),
  );
  return expired.size;
}
