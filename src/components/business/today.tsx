"use client";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BellRing,
  CalendarClock,
  Check,
  Clock3,
  MessageCircle,
  MessageCircleWarning,
  Plus,
  SendHorizontal,
  UserCheck,
  UserX,
} from "lucide-react";
import type { Booking, Conversation } from "@/domain/types";
import { agentImpact, duration, freeIntervals } from "@/domain/insights";
import { STUCK_OUTBOX_MINUTES, whatsappNow } from "@/domain/whatsapp-health";
import { dateLabel, dayKey, money, nextDay, timeLabel } from "@/domain/time";
import { PageTitle } from "../ui";
import { WhatsAppIcon } from "../whatsapp-icon";
import {
  CountUp,
  EmptyStart,
  StatusIcon,
  capitalize,
  enterClass,
  firstName,
  relativeTime,
  useFlash,
  usePanel,
} from "./shared";

export function Today({ recentWhatsApp }: { recentWhatsApp: string[] }) {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const today = dayKey(state.meta.now);
  const impact = useMemo(
    () => agentImpact(state, today, today),
    [state, today],
  );
  const client = (id: string) => state.clients.find((c) => c.id === id);
  const conversationOf = (b: Booking) =>
    state.conversations.find((c) => c.bookingId === b.id);
  // Última reserva del agente desde que se abrió el panel.
  const latest = recentWhatsApp
    .map((id) => state.bookings.find((b) => b.id === id))
    .filter((b): b is Booking => Boolean(b) && b!.status !== "cancelada")
    .at(-1);
  const latestClient = latest && client(latest.clientId);
  const plural = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  const active = impact.conversations > 0 || impact.bookings > 0;
  return (
    <div className="today-v2">
      <PageTitle
        title="Hoy"
        description={capitalize(dateLabel(state.meta.now, "EEEE d 'de' MMMM"))}
        action={
          <button
            className="button primary"
            onClick={() => actions.newBooking()}
          >
            <Plus size={17} aria-hidden />
            Nueva cita
          </button>
        }
      />
      <section className="agent-today" aria-labelledby="agent-today-title">
        <div className="agent-today-head">
          <span className="agent-today-badge">
            <WhatsAppIcon size={16} /> El agente hoy
          </span>
          <span className="live-chip">
            <span className="live-dot" /> Activo
          </span>
        </div>
        <h2 id="agent-today-title" aria-live="polite">
          {active ? (
            <>
              Hoy el agente ha atendido{" "}
              {plural(impact.conversations, "conversación", "conversaciones")} y
              ha reservado {plural(impact.bookings, "cita", "citas")} (+
              {money(impact.revenue)}). Tú no has tenido que contestar ni un
              mensaje.
            </>
          ) : (
            "El agente está activo. Las reservas de hoy aparecerán aquí."
          )}
        </h2>
        <div className="agent-today-metrics">
          <div>
            <strong>
              <CountUp value={impact.conversations} />
            </strong>
            <span>Conversaciones</span>
          </div>
          <div>
            <strong>
              <CountUp value={impact.bookings} />
            </strong>
            <span>Citas reservadas</span>
          </div>
          <div>
            <strong>
              <CountUp value={impact.minutesSaved} format={duration} />
            </strong>
            <span>Tiempo ahorrado</span>
          </div>
        </div>
        <button className="agent-today-link" onClick={actions.goConversations}>
          Ver conversaciones <ArrowRight size={15} aria-hidden />
        </button>
      </section>
      <EmptyStart />
      {latest && latestClient && (
        <div className="just-in-wrap">
          <button
            key={latest.id}
            className={`just-in${enterClass(flash.get(latest.id))}`}
            onClick={() => actions.openBooking(latest.id)}
            aria-label={`Abrir la reserva de ${latestClient.name} hecha por el agente`}
          >
            <span className="just-in-icon" aria-hidden>
              <MessageCircle size={18} />
            </span>
            <span className="just-in-main">
              <small>Acaba de entrar por WhatsApp</small>
              <strong>
                {latestClient.name} · {latest.serviceName}
              </strong>
              <span>
                {capitalize(dateLabel(latest.start, "EEEE d 'de' MMMM"))} ·{" "}
                {timeLabel(latest.start)}
              </span>
            </span>
            <span className="agent-chip">Hecha por el agente</span>
          </button>
          {conversationOf(latest) && (
            <button
              className="text-link just-in-chat"
              onClick={() =>
                actions.openConversation(conversationOf(latest)!.id)
              }
            >
              Ver conversación <ArrowUpRight size={14} aria-hidden />
            </button>
          )}
        </div>
      )}
      <div className="today-columns">
        <DayLine />
        <div className="today-side">
          <Attention />
          <Activity />
        </div>
      </div>
    </div>
  );
}

/** Solo cosas que se resuelven aquí mismo, cada una con su botón. */
function Attention() {
  const { state, actions } = usePanel();
  const [busy, setBusy] = useState<string | null>(null);
  const today = dayKey(state.meta.now);
  const now = state.meta.now;
  const name = (id: string) =>
    state.clients.find((c) => c.id === id)?.name || "Cliente";
  const escalated = state.conversations.filter((c) => c.status === "escalada");
  // Salud de WhatsApp: clientes a los que el agente no ha respondido y
  // mensajes del negocio que no salen (solo con WhatsApp conectado).
  const wa = whatsappNow(state);
  const unanswered = wa.live ? wa.unanswered : [];
  const sendingTrouble = wa.live && (wa.stuck > 0 || wa.recentErrors > 0);
  const pending = state.bookings
    .filter(
      (b) =>
        b.status === "pendiente" &&
        b.start >= now &&
        dayKey(b.start) <= nextDay(today, 1),
    )
    .sort((a, b) => a.start.localeCompare(b.start));
  const freed = state.bookings.filter((b) => {
    if (b.status !== "cancelada" || dayKey(b.start) !== today || b.start < now)
      return false;
    const waiting = state.waitlist.filter(
      (w) => w.serviceId === b.serviceId && !w.notifiedAt,
    );
    return (
      waiting.length > 0 &&
      freeIntervals(state, today, b.professionalId).some(
        (g) => g.start <= b.start && g.end >= b.end,
      )
    );
  });
  const unmarked = state.bookings.filter(
    (b) =>
      dayKey(b.start) === today &&
      ["confirmada", "pendiente"].includes(b.status) &&
      b.end <= now,
  );
  const count =
    escalated.length +
    unanswered.length +
    (sendingTrouble ? 1 : 0) +
    pending.length +
    freed.length +
    unmarked.length;
  async function run(key: string, task: () => Promise<unknown>) {
    setBusy(key);
    try {
      await task();
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="panel attention" aria-labelledby="attention-title">
      <div className="panel-heading">
        <h2 id="attention-title">Necesita tu atención</h2>
        {count > 0 && <span className="attention-count">{count}</span>}
      </div>
      {!count ? (
        <p className="all-good">
          <Check size={16} aria-hidden /> Todo en orden
        </p>
      ) : (
        <ul className="attention-list">
          {escalated.map((c) => (
            <li key={c.id} className="attention-item is-urgent">
              <MessageCircle size={16} aria-hidden />
              <span>
                <strong>
                  {name(c.clientId)} quiere hablar con una persona
                </strong>
                <small>
                  «{c.messages.find((m) => m.from === "cliente")?.text}»
                </small>
              </span>
              <button
                className="button primary small"
                onClick={() => actions.openConversation(c.id)}
              >
                Responder
              </button>
            </li>
          ))}
          {unanswered.map((u) => (
            <li key={u.conversationId} className="attention-item is-urgent">
              <MessageCircleWarning size={16} aria-hidden />
              <span>
                <strong>El agente no ha respondido a {name(u.clientId)}</strong>
                <small>
                  Escribió hace {duration(u.minutes)}: «{u.text}»
                </small>
              </span>
              <button
                className="button primary small"
                onClick={() => actions.openConversation(u.conversationId)}
              >
                Responder
              </button>
            </li>
          ))}
          {sendingTrouble && (
            <li className="attention-item is-urgent">
              <SendHorizontal size={16} aria-hidden />
              <span>
                <strong>Hay mensajes que no salen por WhatsApp</strong>
                <small>
                  {[
                    wa.stuck
                      ? `${wa.stuck} sin enviar desde hace más de ${STUCK_OUTBOX_MINUTES} min`
                      : "",
                    wa.recentErrors
                      ? `${wa.recentErrors} con error en las últimas 24 h`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" y ")}
                </small>
              </span>
              <button
                className="button secondary small"
                onClick={actions.goInsights}
              >
                Ver detalles
              </button>
            </li>
          )}
          {pending.map((b) => (
            <li key={b.id} className="attention-item">
              <Clock3 size={16} aria-hidden />
              <span>
                <strong>Cita por confirmar · {name(b.clientId)}</strong>
                <small>
                  {b.serviceName} · {dateLabel(b.start, "EEE d")}{" "}
                  {timeLabel(b.start)}
                </small>
              </span>
              <span className="attention-actions">
                <button
                  className="button primary small"
                  disabled={busy === b.id}
                  onClick={() =>
                    run(b.id, () => actions.act(b, "confirmada", true))
                  }
                >
                  Confirmar
                </button>
                <button
                  className="button secondary small"
                  onClick={() => actions.openBooking(b.id)}
                >
                  Ver
                </button>
              </span>
            </li>
          ))}
          {freed.map((b) => {
            const waiting = state.waitlist.filter(
              (w) => w.serviceId === b.serviceId && !w.notifiedAt,
            );
            return (
              <li key={b.id} className="attention-item">
                <CalendarClock size={16} aria-hidden />
                <span>
                  <strong>
                    Hueco liberado a las {timeLabel(b.start)} · {b.serviceName}
                  </strong>
                  <small>
                    Cancelada por {firstName(name(b.clientId))}.{" "}
                    {waiting.length} en lista de espera.
                  </small>
                </span>
                <button
                  className="button primary small"
                  disabled={busy === b.id}
                  onClick={() =>
                    run(b.id, async () => {
                      const r = await actions.admin<{ names: string[] }>(
                        "waitlist",
                        { serviceId: b.serviceId, start: b.start },
                      );
                      if (r)
                        actions.notify(
                          `Avisados ${r.names.map(firstName).join(" y ")} del hueco de las ${timeLabel(b.start)}${state.meta.whatsapp ? " por WhatsApp" : " (simulado)"}.`,
                        );
                    })
                  }
                >
                  <BellRing size={14} aria-hidden /> Avisar a la lista de espera
                  ({waiting.length})
                </button>
              </li>
            );
          })}
          {unmarked.map((b) => (
            <li key={b.id} className="attention-item">
              <UserCheck size={16} aria-hidden />
              <span>
                <strong>¿Vino {name(b.clientId)}?</strong>
                <small>
                  {timeLabel(b.start)} · {b.serviceName} · sin marcar
                </small>
              </span>
              <span className="attention-actions">
                <button
                  className="button primary small"
                  disabled={busy === b.id}
                  onClick={() => run(b.id, () => actions.act(b, "atendida"))}
                >
                  Marcar asistencia
                </button>
                <button
                  className="button secondary small"
                  aria-label={`${name(b.clientId)} no vino`}
                  disabled={busy === b.id}
                  onClick={() =>
                    run(b.id, () => actions.act(b, "no presentada"))
                  }
                >
                  <UserX size={14} aria-hidden /> No vino
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type LineItem =
  | { kind: "booking"; at: string; booking: Booking }
  | { kind: "gap"; at: string; end: string; professionalId: string };

/** La línea del día: todo el equipo junto, con huecos y el marcador «Ahora». */
function DayLine() {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const [pro, setPro] = useState("");
  const today = dayKey(state.meta.now);
  const now = state.meta.now;
  const pros = state.professionals.filter((p) => p.active);
  const items: LineItem[] = [
    ...state.bookings
      .filter(
        (b) =>
          dayKey(b.start) === today &&
          b.status !== "cancelada" &&
          (!pro || b.professionalId === pro),
      )
      .map((b) => ({ kind: "booking" as const, at: b.start, booking: b })),
    ...pros
      .filter((p) => !pro || p.id === pro)
      .flatMap((p) =>
        freeIntervals(state, today, p.id, timeLabel(now)).map((g) => ({
          kind: "gap" as const,
          at: g.start,
          end: g.end,
          professionalId: p.id,
        })),
      ),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const nowIndex = items.findIndex((i) => i.at > now);
  const marker = nowIndex === -1 ? items.length : nowIndex;
  const p = (id: string) => state.professionals.find((x) => x.id === id);
  const rows = items.map((item) => {
    if (item.kind === "gap") {
      const who = p(item.professionalId);
      return (
        <li key={`gap-${item.professionalId}-${item.at}`} className="line-gap">
          <span className="line-time">{timeLabel(item.at)}</span>
          <span className="line-gap-body">
            Libre {timeLabel(item.at)}–{timeLabel(item.end)} · {who?.name}
            <button
              className="text-link"
              onClick={() =>
                actions.newBooking({
                  start: item.at,
                  professionalId: item.professionalId,
                })
              }
            >
              <Plus size={13} aria-hidden /> Añadir cita
            </button>
          </span>
        </li>
      );
    }
    const b = item.booking;
    const who = state.clients.find((c) => c.id === b.clientId);
    const done = b.end <= now;
    return (
      <li key={b.id}>
        <button
          className={`line-item${done ? " is-past" : ""} ev-${b.status.replace(" ", "-")}${enterClass(flash.get(b.id))}`}
          style={{ "--pro": p(b.professionalId)?.color } as React.CSSProperties}
          onClick={() => actions.openBooking(b.id)}
          aria-label={`Abrir cita de ${who?.name} a las ${timeLabel(b.start)}`}
        >
          <span className="line-time">{timeLabel(b.start)}</span>
          <span className="line-main">
            <strong>
              {who?.name}
              {b.source === "WhatsApp" && (
                <span className="wa-mark" title="Reservada por el agente">
                  <WhatsAppIcon size={13} />
                  <span className="sr-only">Reservada por el agente</span>
                </span>
              )}
            </strong>
            <small>
              {b.serviceName} · {p(b.professionalId)?.name}
            </small>
          </span>
          <span className={`line-status st-${b.status.replace(" ", "-")}`}>
            <StatusIcon status={b.status} />
            {b.status === "pendiente"
              ? "Por confirmar"
              : done && b.status === "confirmada"
                ? "Sin marcar"
                : capitalize(b.status)}
          </span>
        </button>
      </li>
    );
  });
  rows.splice(
    marker,
    0,
    <li key="now" className="line-now" aria-label={`Ahora, ${timeLabel(now)}`}>
      <span>Ahora · {timeLabel(now)}</span>
    </li>,
  );
  return (
    <section className="panel day-line" aria-labelledby="day-line-title">
      <div className="panel-heading">
        <h2 id="day-line-title">La línea del día</h2>
        <button className="text-link" onClick={() => actions.goAgenda()}>
          Ver agenda <ArrowUpRight size={14} aria-hidden />
        </button>
      </div>
      <div className="chips" role="group" aria-label="Filtrar por profesional">
        <button
          className={`chip ${!pro ? "selected" : ""}`}
          aria-pressed={!pro}
          onClick={() => setPro("")}
        >
          Todo el equipo
        </button>
        {pros.map((x) => (
          <button
            key={x.id}
            className={`chip ${pro === x.id ? "selected" : ""}`}
            aria-pressed={pro === x.id}
            onClick={() => setPro(x.id)}
          >
            <i className="chip-dot" style={{ background: x.color }} />
            {x.name}
          </button>
        ))}
      </div>
      <ol className="line-list">{rows}</ol>
    </section>
  );
}

function describe(
  c: Conversation,
  state: ReturnType<typeof usePanel>["state"],
) {
  const who = firstName(
    state.clients.find((x) => x.id === c.clientId)?.name || "Cliente",
  );
  const b = state.bookings.find((x) => x.id === c.bookingId);
  const when = b ? `${dateLabel(b.start, "EEE d")} ${timeLabel(b.start)}` : "";
  switch (c.status) {
    case "reservada":
      return `${who} pidió ${b?.serviceName.toLowerCase()} → reservada ${when}`;
    case "cambio":
      return `${who} cambió su cita → ${when}`;
    case "cancelacion":
      return `${who} canceló su cita del ${when} → hueco liberado`;
    case "consulta":
      return `${who} preguntó «${c.messages.find((m) => m.from === "cliente")?.text}» → respondida`;
    case "escalada":
      return `${who} necesita a una persona → te espera`;
    default:
      return `${who}: resuelta`;
  }
}

/** Lo último que ha hecho el agente. */
function Activity() {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const recent = [...state.conversations]
    .filter((c) => c.updatedAt <= state.meta.now)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6);
  return (
    <section className="panel activity" aria-labelledby="activity-title">
      <div className="panel-heading">
        <h2 id="activity-title">Actividad del agente</h2>
        <span className="live-chip">
          <span className="live-dot" /> En directo
        </span>
      </div>
      {!recent.length && (
        <p className="activity-empty">
          Aún no hay actividad. Aparecerá aquí en cuanto el agente atienda a
          alguien por WhatsApp.
        </p>
      )}
      <ul className="activity-list">
        {recent.map((c) => (
          <li key={c.id} className={enterClass(flash.get(c.id)).trim()}>
            <time>{relativeTime(c.updatedAt, state.meta.now)}</time>
            <span>{describe(c, state)}</span>
            <button
              className="text-link"
              onClick={() => actions.openConversation(c.id)}
              aria-label={`Ver chat: ${describe(c, state)}`}
            >
              Ver chat
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
