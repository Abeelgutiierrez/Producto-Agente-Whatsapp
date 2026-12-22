// Salud de WhatsApp y del agente (KAN-9): ¿responde el agente?, ¿cuánto tarda?,
// ¿resuelve solo?, ¿llegan los mensajes que envía el negocio?, ¿hay algo
// atascado ahora mismo? Todo sale de los datos que ya guarda el panel: la hora
// de cada mensaje de las conversaciones y el estado de cada envío de la bandeja
// de salida (enviado, entregado, leído o error).
import { dayKey } from "./time";
import type { Conversation, OutboxItem, State } from "./types";

/** Un cliente sin respuesta del agente pasados estos minutos: algo falla. */
export const UNANSWERED_MINUTES = 10;
/** Solo se avisa de lo de las últimas horas: lo anterior ya es historia. */
export const UNANSWERED_MAX_HOURS = 24;
/** Un mensaje pendiente de enviar pasados estos minutos: la bandeja está atascada. */
export const STUCK_OUTBOX_MINUTES = 15;
/** Errores de envío en las últimas 24 h a partir de los cuales hay un problema. */
export const ERRORS_PROBLEM = 3;

export type HealthState = "ok" | "atencion" | "problema" | "sin-datos";

const minutesBetween = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 60_000;

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index];
}
const pct = (part: number, total: number) =>
  total ? Math.round((part / total) * 100) : null;

/**
 * Un mensaje que cierra la conversación («Perfecto», «Gracias, ya os digo»,
 * «De momento no, gracias 😊»…) no necesita respuesta: no cuenta como
 * cliente sin responder. Si pregunta algo (lleva «?»), sí la necesita.
 */
export function needsReply(text: string) {
  const t = text.trim().toLowerCase();
  if (!t || t.includes("?")) return Boolean(t);
  if (t.length > 80) return true;
  if (/^[\p{Extended_Pictographic}\p{Emoji_Component}\s!.]+$/u.test(t))
    return false;
  return !/\b(gracias|perfecto|vale|ok|okay|genial|estupendo|de acuerdo|entendido|hasta luego|hasta pronto|adi[oó]s|buenas noches|ya os (digo|escribo|aviso)|os (escribo|digo|aviso)|ahora no|de momento no|estoy pendiente)\b/u.test(
    t,
  );
}

/**
 * Turnos de una conversación: cada bloque de mensajes seguidos del cliente y
 * la primera respuesta que recibe (del agente o de una persona del negocio).
 */
export function turns(conversation: Conversation) {
  const result: {
    askedAt: string;
    repliedAt?: string;
    by?: "agente" | "negocio";
    /** Último mensaje del cliente en ese turno. */
    text: string;
  }[] = [];
  let open: (typeof result)[number] | undefined;
  for (const message of conversation.messages) {
    if (message.from === "cliente") {
      if (!open) {
        open = { askedAt: message.at, text: message.text };
        result.push(open);
      } else open.text = message.text;
    } else if (open) {
      open.repliedAt = message.at;
      open.by = message.from;
      open = undefined;
    }
  }
  return result;
}

/** Esperando a una persona del negocio (escalada o tomada por el negocio). */
const withPerson = (c: Conversation) => c.takenOver || c.status === "escalada";

export type Waiting = {
  conversationId: string;
  clientId: string;
  since: string;
  minutes: number;
  text: string;
};

/** Lo que pasa ahora mismo, sea cual sea el periodo elegido. */
export function whatsappNow(state: State) {
  const now = state.meta.now;
  const unanswered: Waiting[] = [];
  const waitingPerson: Waiting[] = [];
  for (const c of state.conversations) {
    const last = c.messages.at(-1);
    if (!last || last.from !== "cliente") continue;
    const turn = turns(c).at(-1)!;
    const minutes = minutesBetween(turn.askedAt, now);
    if (minutes < 0) continue;
    const item = {
      conversationId: c.id,
      clientId: c.clientId,
      since: turn.askedAt,
      minutes: Math.floor(minutes),
      text: last.text,
    };
    if (withPerson(c)) waitingPerson.push(item);
    else if (
      minutes >= UNANSWERED_MINUTES &&
      minutes <= UNANSWERED_MAX_HOURS * 60 &&
      needsReply(turn.text)
    )
      unanswered.push(item);
  }
  const stuck = state.outbox.filter(
    (m) =>
      m.status === "pendiente" &&
      minutesBetween(m.createdAt, now) >= STUCK_OUTBOX_MINUTES,
  );
  const dayAgo = new Date(Date.parse(now) - 24 * 3600_000).toISOString();
  const recentErrors = state.outbox.filter(
    (m) => m.status === "error" && m.createdAt >= dayAgo,
  );
  const lastClientMessage = state.conversations
    .flatMap((c) => c.messages.filter((m) => m.from === "cliente"))
    .reduce<string | null>(
      (latest, m) => (!latest || m.at > latest ? m.at : latest),
      null,
    );
  const byAge = (a: Waiting, b: Waiting) => b.minutes - a.minutes;
  return {
    live: Boolean(state.meta.whatsapp),
    unanswered: unanswered.sort(byAge),
    waitingPerson: waitingPerson.sort(byAge),
    stuck: stuck.length,
    oldestStuck: stuck.reduce<string | null>(
      (oldest, m) => (!oldest || m.createdAt < oldest ? m.createdAt : oldest),
      null,
    ),
    recentErrors: recentErrors.length,
    lastClientMessage,
  };
}
export type WhatsappNow = ReturnType<typeof whatsappNow>;

/**
 * Errores habituales de la API de WhatsApp (Meta), explicados para el negocio
 * con lo que hay que hacer. El resto se muestra tal cual.
 */
const WHATSAPP_ERRORS: [RegExp, string][] = [
  [
    /\b131047\b/,
    "Han pasado más de 24 h desde el último mensaje del cliente: solo se le puede escribir con una plantilla aprobada.",
  ],
  [
    /\b131026\b/,
    "No se pudo entregar: el número no tiene WhatsApp o el cliente no puede recibir el mensaje.",
  ],
  [
    /\b132001\b/,
    "La plantilla no existe o no está aprobada en español: revísala en el administrador de WhatsApp de Meta.",
  ],
  [
    /\b(132000|132012)\b/,
    "Los datos que se rellenan en la plantilla no coinciden con los que espera: revisa la plantilla en Meta.",
  ],
  [
    /\b131030\b/,
    "El número del cliente no está en la lista de destinatarios permitidos de la cuenta de prueba de Meta.",
  ],
  [
    /\b190\b|token.*(expired|caducad)|session has expired/i,
    "El token de acceso de WhatsApp ha caducado: hay que renovarlo en la credencial de n8n.",
  ],
  [
    /\b(131056|130429|80007)\b/,
    "Se han enviado demasiados mensajes seguidos: WhatsApp los ha frenado. Se reintentará.",
  ],
  [
    /\b(131048|368)\b/,
    "WhatsApp ha limitado la cuenta por bloqueos o denuncias de clientes: revisa la calidad del número en Meta.",
  ],
  [
    /\b(131005|10|200)\b.*(permission|permiso)|\b131005\b/i,
    "La credencial de WhatsApp no tiene permiso para enviar: revisa la app de Meta.",
  ],
];
export function explainError(error: string | undefined) {
  const text = (error || "").trim();
  if (!text) return "Sin detalle del error";
  return WHATSAPP_ERRORS.find(([pattern]) => pattern.test(text))?.[1] ?? text;
}

/** Estado general y los motivos, en frases para el negocio. */
export function healthVerdict(now: WhatsappNow): {
  state: HealthState;
  reasons: string[];
  /** De qué trata el primer motivo (para ofrecer la acción adecuada). */
  focus: "unanswered" | "outbox" | "waiting" | null;
} {
  const problems: string[] = [];
  const warnings: string[] = [];
  const clients = (n: number) => (n === 1 ? "1 cliente" : `${n} clientes`);
  if (now.unanswered.length)
    problems.push(
      `${clients(now.unanswered.length)} sin respuesta del agente desde hace más de ${UNANSWERED_MINUTES} min`,
    );
  if (now.stuck)
    problems.push(
      `${now.stuck === 1 ? "1 mensaje lleva" : `${now.stuck} mensajes llevan`} más de ${STUCK_OUTBOX_MINUTES} min sin enviarse`,
    );
  if (now.recentErrors >= ERRORS_PROBLEM)
    problems.push(
      `${now.recentErrors} mensajes no se han podido enviar en las últimas 24 h`,
    );
  else if (now.recentErrors)
    warnings.push(
      `${now.recentErrors === 1 ? "1 mensaje no se ha" : `${now.recentErrors} mensajes no se han`} podido enviar en las últimas 24 h`,
    );
  if (now.waitingPerson.length)
    warnings.push(
      `${clients(now.waitingPerson.length)} ${now.waitingPerson.length === 1 ? "espera" : "esperan"} a una persona`,
    );
  const focusOf = (
    state: HealthState,
  ): ReturnType<typeof healthVerdict>["focus"] =>
    state === "problema"
      ? now.unanswered.length
        ? "unanswered"
        : "outbox"
      : now.recentErrors
        ? "outbox"
        : "waiting";
  if (problems.length)
    return { state: "problema", reasons: problems, focus: focusOf("problema") };
  if (warnings.length)
    return { state: "atencion", reasons: warnings, focus: focusOf("atencion") };
  if (!now.lastClientMessage)
    return { state: "sin-datos", reasons: [], focus: null };
  return { state: "ok", reasons: [], focus: null };
}

function outboxStats(items: OutboxItem[]) {
  const sent = items.filter((m) => m.status === "enviado");
  const delivered = sent.filter((m) => m.deliveredAt || m.readAt);
  const read = sent.filter((m) => m.readAt);
  const errors = items.filter((m) => m.status === "error");
  const counts = new Map<string, number>();
  for (const m of errors) {
    const reason = explainError(m.error).slice(0, 160);
    counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  const sendMinutes = sent
    .filter((m) => m.sentAt)
    .map((m) => minutesBetween(m.createdAt, m.sentAt!));
  return {
    total: items.length,
    sent: sent.length,
    delivered: delivered.length,
    read: read.length,
    errors: errors.length,
    pending: items.filter((m) => m.status === "pendiente").length,
    deliveredPct: pct(delivered.length, sent.length),
    readPct: pct(read.length, sent.length),
    errorPct: pct(errors.length, items.length),
    /** Minutos desde que el panel lo pone en la bandeja hasta que sale (mediana). */
    sendMinutes: percentile(sendMinutes, 50),
    topErrors: [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([reason, count]) => ({ reason, count })),
  };
}

/** Métricas de un periodo (días incluidos, según cuándo empezó cada cosa). */
export function whatsappHealth(state: State, from: string, to: string) {
  const inRange = (iso: string) => {
    const d = dayKey(iso);
    return d >= from && d <= to && iso <= state.meta.now;
  };
  const conversations = state.conversations.filter((c) => inRange(c.startedAt));
  const allTurns = conversations.flatMap(turns);
  const agentSeconds = allTurns
    .filter((t) => t.by === "agente")
    .map((t) => minutesBetween(t.askedAt, t.repliedAt!) * 60);
  // Un turno todavía reciente sin respuesta no cuenta como no respondido.
  // Ni las despedidas («Perfecto, gracias») que no piden respuesta.
  const settled = allTurns.filter(
    (t) =>
      t.repliedAt ||
      (minutesBetween(t.askedAt, state.meta.now) >= UNANSWERED_MINUTES &&
        needsReply(t.text)),
  );
  const answered = settled.filter((t) => t.repliedAt);
  const escalated = conversations.filter((c) => c.escalated || c.takenOver);
  const outcome = conversations.filter(
    (c) =>
      c.bookingId || ["reservada", "cambio", "cancelacion"].includes(c.status),
  );
  const daily = new Map<string, { conversations: number; errors: number }>();
  for (const c of conversations) {
    const d = dayKey(c.startedAt);
    const entry = daily.get(d) || { conversations: 0, errors: 0 };
    entry.conversations++;
    daily.set(d, entry);
  }
  const outbox = state.outbox.filter((m) => inRange(m.createdAt));
  for (const m of outbox.filter((x) => x.status === "error")) {
    const d = dayKey(m.createdAt);
    const entry = daily.get(d) || { conversations: 0, errors: 0 };
    entry.errors++;
    daily.set(d, entry);
  }
  return {
    agent: {
      turns: allTurns.length,
      replies: agentSeconds.length,
      /** Segundos hasta la primera respuesta del agente (mediana y p90). */
      medianSeconds: percentile(agentSeconds, 50),
      p90Seconds: percentile(agentSeconds, 90),
      answeredPct: pct(answered.length, settled.length),
      unanswered: settled.length - answered.length,
    },
    conversations: {
      total: conversations.length,
      resolvedAlone: conversations.length - escalated.length,
      resolvedAlonePct: pct(
        conversations.length - escalated.length,
        conversations.length,
      ),
      escalated: escalated.length,
      escalatedPct: pct(escalated.length, conversations.length),
      withOutcome: outcome.length,
      withOutcomePct: pct(outcome.length, conversations.length),
      outsideHours: conversations.filter((c) => c.outsideHours).length,
    },
    outbox: outboxStats(outbox),
    daily: [...daily.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => ({ date, ...v })),
  };
}
export type WhatsappHealth = ReturnType<typeof whatsappHealth>;

/** «40 s», «3 min», «1 h 5 min» */
export function waitLabel(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
