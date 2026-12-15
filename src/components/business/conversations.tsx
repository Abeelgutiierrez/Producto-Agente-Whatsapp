"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  CalendarDays,
  CheckCheck,
  Moon,
  Search,
  SendHorizontal,
  UserRound,
} from "lucide-react";
import type { Conversation } from "@/domain/types";
import { dateLabel, timeLabel } from "@/domain/time";
import { Empty, PageTitle } from "../ui";
import {
  Avatar,
  ConversationChip,
  MOBILE,
  Simulated,
  outgoing,
  capitalize,
  flashClass,
  relativeTime,
  useFlash,
  useMediaQuery,
  usePanel,
} from "./shared";

type Filter = "all" | "attention" | "bookings" | "outside";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todas" },
  { id: "attention", label: "Necesitan atención" },
  { id: "bookings", label: "Reservas" },
  { id: "outside", label: "Fuera de horario" },
];
const PAGE = 50;
export const needsAttention = (c: Conversation) =>
  c.status === "escalada" || c.takenOver;
const normalize = (s: string) =>
  s.toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "");

export function Conversations({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { state } = usePanel();
  const flash = useFlash();
  const mobile = useMediaQuery(MOBILE);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const name = (c: Conversation) =>
    state.clients.find((x) => x.id === c.clientId)?.name || "Cliente";
  const tests: Record<Filter, (c: Conversation) => boolean> = {
    all: () => true,
    attention: needsAttention,
    bookings: (c) => c.status === "reservada",
    outside: (c) => c.outsideHours,
  };
  const sorted = useMemo(
    () =>
      [...state.conversations].sort(
        (a, b) =>
          // Lo más reciente primero; luego lo que espera a una persona.
          Number(flash.has(b.id)) - Number(flash.has(a.id)) ||
          Number(b.status === "escalada") - Number(a.status === "escalada") ||
          b.updatedAt.localeCompare(a.updatedAt),
      ),
    [state.conversations, flash],
  );
  const list = sorted.filter(
    (c) =>
      tests[filter](c) &&
      (!query || normalize(name(c)).includes(normalize(query))),
  );
  // En escritorio siempre hay una conversación abierta.
  const current =
    state.conversations.find((c) => c.id === selected) ||
    (mobile ? undefined : list[0]);
  return (
    <div className="conversations-page">
      <PageTitle
        title="Conversaciones"
        description={`${state.conversations.length} conversaciones del agente · ${state.conversations.filter((c) => c.status === "escalada").length} esperan a una persona`}
      />
      <div className={`inbox ${current ? "has-detail" : ""}`}>
        <section className="inbox-list" aria-label="Lista de conversaciones">
          <label className="search-field">
            <Search size={16} aria-hidden />
            <input
              aria-label="Buscar conversación por nombre"
              placeholder="Buscar por nombre…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div
            className="chips"
            role="group"
            aria-label="Filtrar conversaciones"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                className={`chip ${filter === f.id ? "selected" : ""}`}
                aria-pressed={filter === f.id}
                onClick={() => {
                  setFilter(f.id);
                  setLimit(PAGE);
                }}
              >
                {f.label}
                <span className="chip-count">
                  {state.conversations.filter(tests[f.id]).length}
                </span>
              </button>
            ))}
          </div>
          {list.length ? (
            <ul className="inbox-items">
              {list.slice(0, limit).map((c) => {
                const last = c.messages.at(-1);
                return (
                  <li key={c.id}>
                    <button
                      className={`inbox-item${c.id === current?.id ? " selected" : ""}${flashClass(flash.get(c.id))}`}
                      aria-current={c.id === current?.id ? "true" : undefined}
                      onClick={() => onSelect(c.id)}
                    >
                      <Avatar name={name(c)} />
                      <span className="inbox-main">
                        <span className="inbox-top">
                          <strong>{name(c)}</strong>
                          <time>
                            {relativeTime(c.updatedAt, state.meta.now)}
                          </time>
                        </span>
                        <span className="inbox-last">
                          {last?.from !== "cliente" &&
                            (last?.from === "negocio" ? "Tú: " : "Agente: ")}
                          {last?.text}
                        </span>
                        <span className="inbox-tags">
                          <ConversationChip status={c.status} />
                          {c.outsideHours && (
                            <span className="night-tag">
                              <Moon size={11} aria-hidden /> Fuera de horario
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty
              title="No hay conversaciones aquí"
              text="Prueba con otro filtro o con otro nombre."
            />
          )}
          {list.length > limit && (
            <button
              className="button secondary small load-more"
              onClick={() => setLimit(limit + PAGE)}
            >
              Cargar más ({list.length - limit})
            </button>
          )}
        </section>
        {current && (
          <ConversationDetail
            key={current.id}
            conversation={current}
            onBack={mobile ? () => onSelect(null) : undefined}
          />
        )}
      </div>
    </div>
  );
}

function ConversationDetail({
  conversation: c,
  onBack,
}: {
  conversation: Conversation;
  onBack?: () => void;
}) {
  const { state, actions } = usePanel();
  const client = state.clients.find((x) => x.id === c.clientId);
  const booking = state.bookings.find((b) => b.id === c.bookingId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [c.messages.length]);
  async function run(op: string, extra: object = {}, done?: string) {
    setBusy(true);
    try {
      await actions.admin("conversation", { id: c.id, op, ...extra }, done);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="inbox-detail"
      aria-label={`Conversación con ${client?.name}`}
    >
      {onBack && (
        <button className="button secondary small back-button" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden /> Conversaciones
        </button>
      )}
      <div className="conv-summary">
        <Avatar name={client?.name || "?"} large />
        <div className="conv-summary-main">
          <button
            className="text-link conv-client"
            onClick={() => client && actions.openClient(client.id)}
          >
            {client?.name}
            <ArrowUpRight size={14} aria-hidden />
          </button>
          <p>
            Empezó {capitalize(dateLabel(c.startedAt, "EEE d MMM"))} a las{" "}
            {timeLabel(c.startedAt)}
            {c.outsideHours && (
              <strong className="night-tag">
                <Moon size={12} aria-hidden /> fuera de horario
              </strong>
            )}
          </p>
          {booking && (
            <button
              className="conv-booking"
              onClick={() => actions.openBooking(booking.id)}
            >
              <CalendarDays size={15} aria-hidden />
              <span>
                Cita generada: {booking.serviceName} ·{" "}
                {dateLabel(booking.start, "EEE d MMM")} ·{" "}
                {timeLabel(booking.start)}
              </span>
              <ArrowUpRight size={14} aria-hidden />
            </button>
          )}
        </div>
        <ConversationChip status={c.status} />
      </div>
      <div
        className="wa-thread"
        ref={thread}
        role="log"
        aria-label="Transcripción"
      >
        {c.messages.map((m, i) => (
          <div
            key={i}
            className={`wa-msg ${m.from === "cliente" ? "wa-in" : "wa-out"} from-${m.from}`}
          >
            <div className="wa-bubble">
              {m.from !== "cliente" && (
                <span className="wa-author">
                  {m.from === "agente" ? (
                    <>
                      <Bot size={12} aria-hidden /> Agente
                    </>
                  ) : (
                    <>
                      <UserRound size={12} aria-hidden /> Tú
                    </>
                  )}
                </span>
              )}
              {m.text}
              <span className="wa-time">
                {timeLabel(m.at)}
                {m.from !== "cliente" && (
                  <CheckCheck size={14} className="wa-ticks" aria-hidden />
                )}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="conv-actions">
        {c.takenOver ? (
          <form
            className="conv-reply"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!text.trim()) return;
              await run(
                "reply",
                { text },
                outgoing(
                  state,
                  "Respuesta enviada a la cola de WhatsApp.",
                  "Mensaje añadido (simulado, no se envía).",
                ),
              );
              setText("");
            }}
          >
            <input
              aria-label="Tu respuesta"
              placeholder="Escribe tu respuesta…"
              value={text}
              maxLength={1000}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              className="button primary small"
              disabled={busy || !text.trim()}
              aria-label="Enviar respuesta"
            >
              <SendHorizontal size={16} aria-hidden />
            </button>
          </form>
        ) : null}
        <div className="button-row">
          {c.takenOver ? (
            <button
              className="button secondary small"
              disabled={busy}
              onClick={() =>
                run(
                  "release",
                  {},
                  "El agente vuelve a llevar esta conversación.",
                )
              }
            >
              <Bot size={15} aria-hidden /> Devolver al agente
            </button>
          ) : (
            <button
              className="button secondary small"
              disabled={busy}
              onClick={() => run("takeover")}
            >
              <UserRound size={15} aria-hidden /> Responder yo
            </button>
          )}
          {c.status === "escalada" && (
            <button
              className="button primary small"
              disabled={busy}
              onClick={() =>
                run("resolve", {}, "Conversación marcada como resuelta.")
              }
            >
              <CheckCheck size={15} aria-hidden /> Marcar como resuelta
            </button>
          )}
          <Simulated />
        </div>
      </div>
    </section>
  );
}
