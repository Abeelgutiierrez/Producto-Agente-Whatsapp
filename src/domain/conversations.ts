import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  Client,
  Conversation,
  ConversationMessage,
  ConversationStatus,
  State,
} from "./types";
import { DomainError, line, normalizePhone, paragraph } from "./text";
import { isOutsideHours } from "./schedule";
import { dateLabel, plusMinutes, timeLabel } from "./time";
import { enqueue, initialMessageStatus } from "./outbox";

/** Transcripción que manda el chat de WhatsApp al terminar un flujo. */
export const transcriptSchema = z
  .array(
    z.object({
      from: z.enum(["cliente", "agente"]),
      text: paragraph(1500, 1),
      /** Id del mensaje en WhatsApp (wamid), si se conoce. */
      waId: z.string().min(1).max(200).optional(),
    }),
  )
  .max(80);
export type Transcript = z.infer<typeof transcriptSchema>;

const stamp = (state: State, transcript: Transcript): ConversationMessage[] =>
  transcript.map(({ waId, ...m }) => ({
    ...m,
    at: state.meta.now,
    ...(waId ? { waId } : {}),
  }));

/**
 * Quita de la lista los mensajes de WhatsApp ya guardados (mismo `waId`) y
 * los repetidos dentro de la propia lista. Así un reintento de n8n no
 * duplica mensajes en el panel.
 */
export function withoutDuplicates<T extends { waId?: string }>(
  state: State,
  messages: T[],
) {
  const seen = new Set<string>();
  for (const c of state.conversations)
    for (const m of c.messages) if (m.waId) seen.add(m.waId);
  const fresh: T[] = [];
  for (const m of messages) {
    if (m.waId && seen.has(m.waId)) continue;
    if (m.waId) seen.add(m.waId);
    fresh.push(m);
  }
  return { fresh, duplicates: messages.length - fresh.length };
}

/**
 * Crea la conversación del flujo o, si la cita ya tenía una, la amplía con los
 * mensajes nuevos y actualiza su estado.
 */
export function recordConversation(
  state: State,
  input: {
    clientId: string;
    bookingId?: string;
    status: ConversationStatus;
    transcript: Transcript;
    closing?: string;
  },
): Conversation {
  const messages = stamp(state, input.transcript);
  if (input.closing)
    messages.push({ from: "agente", text: input.closing, at: state.meta.now });
  const existing = input.bookingId
    ? state.conversations.find((c) => c.bookingId === input.bookingId)
    : undefined;
  if (existing) {
    existing.messages.push(...messages);
    existing.status = input.status;
    existing.updatedAt = state.meta.now;
    if (input.status === "escalada") existing.escalated = true;
    return existing;
  }
  const conversation: Conversation = {
    id: randomUUID(),
    clientId: input.clientId,
    bookingId: input.bookingId,
    status: input.status,
    startedAt: state.meta.now,
    updatedAt: state.meta.now,
    outsideHours: isOutsideHours(state, state.meta.now),
    takenOver: false,
    escalated: input.status === "escalada" || undefined,
    messages,
  };
  state.conversations.push(conversation);
  return conversation;
}

/** Cliente de WhatsApp: el número y el nombre del perfil llegan con el mensaje. */
function whatsappClient(state: State, name: string, phone: string): Client {
  const normalized = normalizePhone(phone);
  let client = state.clients.find(
    (c) =>
      c.phone === normalized &&
      c.name.toLocaleLowerCase("es") === name.toLocaleLowerCase("es"),
  );
  if (!client) {
    client = {
      id: randomUUID(),
      name,
      phone: normalized,
      email: "",
      privacyConsent: false,
      communicationConsent: false,
      notes: "",
      createdAt: state.meta.now,
    };
    state.clients.push(client);
  }
  return client;
}

/** «Hablar con una persona» en el chat: conversación que necesita al negocio. */
export function escalate(state: State, raw: unknown) {
  const input = z
    .object({
      name: line(60, 2),
      phone: z
        .string()
        .refine((v) => v.replace(/\D/g, "").length >= 9, "Teléfono no válido."),
      transcript: transcriptSchema.min(1),
    })
    .parse(raw);
  const client = whatsappClient(state, input.name, input.phone);
  return recordConversation(state, {
    clientId: client.id,
    status: "escalada",
    transcript: input.transcript,
  });
}

/** Acciones del negocio sobre una conversación (las respuestas van a la bandeja de WhatsApp). */
export function conversationAction(state: State, raw: unknown) {
  const input = z
    .discriminatedUnion("op", [
      z.object({ id: z.string(), op: z.literal("takeover") }),
      z.object({ id: z.string(), op: z.literal("release") }),
      z.object({ id: z.string(), op: z.literal("resolve") }),
      z.object({
        id: z.string(),
        op: z.literal("reply"),
        text: paragraph(1000, 1),
      }),
    ])
    .parse(raw);
  const conversation = state.conversations.find((c) => c.id === input.id);
  if (!conversation)
    throw new DomainError("No encontramos esta conversación.", 404);
  conversation.updatedAt = state.meta.now;
  const client = state.clients.find((c) => c.id === conversation.clientId);
  const send = (text: string, kind: string) =>
    client &&
    enqueue(state, { client, text, kind, conversationId: conversation.id });
  if (input.op === "takeover") conversation.takenOver = true;
  if (input.op === "release") {
    conversation.takenOver = false;
    conversation.messages.push({
      from: "agente",
      text: "Sigo yo por aquí 🙂 Si necesitas algo más, escríbeme.",
      at: state.meta.now,
    });
    send("Sigo yo por aquí 🙂 Si necesitas algo más, escríbeme.", "Agente");
  }
  if (input.op === "reply") {
    conversation.takenOver = true;
    conversation.messages.push({
      from: "negocio",
      text: input.text,
      at: state.meta.now,
    });
    send(input.text, "Respuesta del negocio");
  }
  if (input.op === "resolve") {
    conversation.status = "resuelta";
    conversation.takenOver = false;
  }
  return conversation;
}

const fill = (text: string, client: Client) =>
  text.replace(/\{nombre\}/g, client.name.split(" ")[0]);

/** Mensaje a varios clientes (reactivación, ofertas, recordatorios). */
export function broadcast(state: State, raw: unknown) {
  const input = z
    .object({
      clientIds: z.array(z.string()).min(1).max(500),
      kind: line(80, 2),
      text: paragraph(1000, 2),
    })
    .parse(raw);
  const clients = input.clientIds
    .map((id) => state.clients.find((c) => c.id === id))
    .filter((c): c is Client => Boolean(c));
  if (!clients.length) throw new DomainError("No hay destinatarios.");
  for (const client of clients) {
    const message = {
      id: randomUUID(),
      bookingId: null,
      clientId: client.id,
      at: state.meta.now,
      kind: input.kind,
      text: fill(input.text, client),
      status: initialMessageStatus(state),
    };
    state.messages.push(message);
    enqueue(state, {
      client,
      text: message.text,
      kind: input.kind,
      messageId: message.id,
    });
  }
  return { sent: clients.length };
}

/** Avisa a la lista de espera de un servicio de que hay un hueco. */
export function notifyWaitlist(state: State, raw: unknown) {
  const input = z
    .object({ serviceId: z.string(), start: z.iso.datetime({ offset: true }) })
    .parse(raw);
  const service = state.services.find((s) => s.id === input.serviceId);
  if (!service) throw new DomainError("Servicio no encontrado.", 404);
  const entries = state.waitlist.filter((w) => w.serviceId === service.id);
  if (!entries.length)
    throw new DomainError("No hay nadie en la lista de espera.");
  const when = `${dateLabel(input.start, "EEEE d")} a las ${timeLabel(input.start)}`;
  const names: string[] = [];
  for (const entry of entries) {
    const client = state.clients.find((c) => c.id === entry.clientId);
    if (!client) continue;
    names.push(client.name);
    entry.notifiedAt = state.meta.now;
    const message = {
      id: randomUUID(),
      bookingId: null,
      clientId: client.id,
      at: state.meta.now,
      kind: "Lista de espera",
      text: `Hola ${client.name.split(" ")[0]} 👋 Se ha liberado un hueco de ${service.name} el ${when}. Si lo quieres, contesta «sí» y te lo reservo.`,
      status: initialMessageStatus(state),
    };
    state.messages.push(message);
    enqueue(state, {
      client,
      text: message.text,
      kind: message.kind,
      messageId: message.id,
    });
  }
  return { sent: names.length, names };
}

/** Texto para el registro de un cambio o cancelación hecho por el cliente. */
export function manageTranscript(
  kind: "cambio" | "cancelacion",
  code: string,
  start: string,
): Transcript {
  return kind === "cancelacion"
    ? [
        { from: "cliente", text: `Quiero cancelar mi cita ${code}.` },
        {
          from: "agente",
          text: "Hecho ❌ Tu cita queda cancelada y el hueco, libre para otra persona.",
        },
      ]
    : [
        { from: "cliente", text: `Quiero cambiar mi cita ${code}.` },
        {
          from: "agente",
          text: `Listo 🔁 Tu cita queda para el ${dateLabel(start, "EEEE d")} a las ${timeLabel(start)}.`,
        },
      ];
}

export const messageTimes = (start: string, count: number) =>
  Array.from({ length: count }, (_, i) => plusMinutes(start, i));
