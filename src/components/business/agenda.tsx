"use client";
import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  MoveRight,
  Plus,
  X,
  SlidersHorizontal,
} from "lucide-react";
import type { Booking, Filters } from "@/domain/types";
import { statuses } from "@/domain/types";
import { filteredBookings } from "@/domain/insights";
import {
  atTime,
  dateLabel,
  dayKey,
  daysBetween,
  nextDay,
  timeLabel,
  weekStart,
} from "@/domain/time";
import { Badge, Empty, Modal, PageTitle } from "../ui";
import { WhatsAppIcon } from "../whatsapp-icon";
import {
  MOBILE,
  StatusIcon,
  capitalize,
  enterClass,
  useFlash,
  useMediaQuery,
  usePanel,
  usePopover,
} from "./shared";

type Placed = { booking: Booking; lane: number; lanes: number };
// Reparte las citas que se solapan en carriles para que no se tapen.
function placeInLanes(list: Booking[]): Placed[] {
  const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start));
  const out: Placed[] = [];
  let group: Placed[] = [];
  let groupEnd = "";
  const flush = () => {
    const lanes = Math.max(1, ...group.map((p) => p.lane + 1));
    group.forEach((p) => (p.lanes = lanes));
    out.push(...group);
    group = [];
  };
  for (const b of sorted) {
    if (group.length && b.start >= groupEnd) flush();
    const used = group
      .filter((p) => p.booking.end > b.start)
      .map((p) => p.lane);
    let lane = 0;
    while (used.includes(lane)) lane++;
    group.push({ booking: b, lane, lanes: 1 });
    if (b.end > groupEnd) groupEnd = b.end;
  }
  if (group.length) flush();
  return out;
}
const toMinutes = (value: string) => {
  const [h, m] = timeLabel(value).split(":").map(Number);
  return h * 60 + m;
};
const clockMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const SNAP = 15;
const active = (b: Booking) => ["confirmada", "pendiente"].includes(b.status);

type Column = {
  key: string;
  date: string;
  professionalId?: string;
  title: string;
  subtitle: string;
  color: string;
  list: Booking[];
};
type Move = { booking: Booking; start: string; professionalId: string };
type Drag = {
  id: string;
  x: number;
  y: number;
  col: number;
  top: number;
  moved: boolean;
  minutes: number;
  target: number;
};

export function Agenda({
  filters,
  setFilters,
  onExport,
  onReschedule,
}: {
  filters: Filters;
  setFilters: (f: Filters) => void;
  onExport: () => void;
  onReschedule: (id: string) => void;
}) {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const mobile = useMediaQuery(MOBILE);
  const [view, setView] = useState<"day" | "week">(
    filters.from !== filters.to ? "week" : "day",
  );
  const [move, setMove] = useState<Move | null>(null);
  const [cancel, setCancel] = useState<Booking | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<{ col: number; minutes: number } | null>(
    null,
  );
  const [peek, setPeek] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const today = dayKey(state.meta.now);
  const start = view === "week" ? weekStart(filters.from) : filters.from;
  const end = view === "week" ? nextDay(start, 6) : start;
  const bookings = filteredBookings(state, {
    ...filters,
    from: start,
    to: end,
  });
  const professionals = state.professionals.filter(
    (p) =>
      p.active && (!filters.professionalId || p.id === filters.professionalId),
  );
  const opening = Math.min(
    ...state.schedules.map((s) => clockMinutes(s.startTime)),
    ...bookings.map((b) => toMinutes(b.start)),
  );
  const closing = Math.max(
    ...state.schedules.map((s) => clockMinutes(s.endTime)),
    ...bookings.map((b) => toMinutes(b.end)),
  );
  const from = Math.floor((Number.isFinite(opening) ? opening : 540) / 60) * 60;
  const to = Math.ceil((Number.isFinite(closing) ? closing : 1200) / 60) * 60;
  const span = to - from;
  const hours = Array.from({ length: span / 60 }, (_, i) => from / 60 + i);
  const pct = (m: number) => `${((m - from) / span) * 100}%`;
  const nowMinutes = toMinutes(state.meta.now);
  const activeFilters = [
    filters.professionalId,
    filters.serviceId,
    filters.status,
  ].filter(Boolean).length;
  const setDay = (date: string) =>
    setFilters({ ...filters, from: date, to: date });
  function shift(n: number) {
    const date = nextDay(start, n * (view === "week" ? 7 : 1));
    setFilters({
      ...filters,
      from: date,
      to: view === "week" ? nextDay(date, 6) : date,
    });
  }
  function goDay(date: string) {
    setView("day");
    setDay(date);
  }
  const openRanges = (date: string, professionalId?: string) =>
    state.schedules
      .filter(
        (s) =>
          s.weekday === weekdayOf(date) &&
          (!professionalId || s.professionalId === professionalId),
      )
      .map((s) => [clockMinutes(s.startTime), clockMinutes(s.endTime)]);
  // Franjas sin horario de trabajo (sombreadas en el calendario).
  function closedBands(date: string, professionalId?: string) {
    const open = openRanges(date, professionalId).sort((a, b) => a[0] - b[0]);
    const bands: [number, number][] = [];
    let cursor = from;
    for (const [a, b] of open) {
      if (a > cursor) bands.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < to) bands.push([cursor, to]);
    return bands;
  }
  // Vacaciones y bloqueos que tocan esa columna.
  function blockBands(date: string, professionalId?: string) {
    const dayStart = atTime(date, "00:00");
    const dayEnd = atTime(nextDay(date, 1), "00:00");
    return state.blocks
      .filter(
        (b) =>
          b.start < dayEnd &&
          b.end > dayStart &&
          (!professionalId ||
            !b.professionalId ||
            b.professionalId === professionalId),
      )
      .map((b) => {
        const a =
          b.start <= dayStart ? from : Math.max(from, toMinutes(b.start));
        const z = b.end >= dayEnd ? to : Math.min(to, toMinutes(b.end));
        const who = state.professionals.find((p) => p.id === b.professionalId);
        return {
          id: b.id,
          a,
          z,
          label: `${b.reason}${who && !b.reason.includes(who.name) ? ` · ${who.name}` : ""}`,
        };
      })
      .filter((b) => b.z > b.a);
  }
  const columns: Column[] =
    view === "day"
      ? professionals.map((p) => ({
          key: p.id,
          date: start,
          professionalId: p.id,
          title: p.name,
          subtitle: p.role,
          color: p.color,
          list: bookings.filter((b) => b.professionalId === p.id),
        }))
      : daysBetween(start, end).map((date) => ({
          key: date,
          date,
          professionalId: filters.professionalId || undefined,
          title: dateLabel(date, "EEE d"),
          subtitle: `${bookings.filter((b) => dayKey(b.start) === date && b.status !== "cancelada").length} citas`,
          color: "",
          list: bookings.filter((b) => dayKey(b.start) === date),
        }));
  // Minutos de la columna en la posición vertical del puntero (encaje a 15 min).
  function minutesAt(clientY: number) {
    const rect = body.current!.getBoundingClientRect();
    const raw = from + ((clientY - rect.top) / rect.height) * span;
    return Math.max(from, Math.min(to - SNAP, Math.floor(raw / SNAP) * SNAP));
  }
  function columnAt(clientX: number) {
    const rect = body.current!.getBoundingClientRect();
    const gutter = 52;
    const width = (rect.width - gutter) / columns.length;
    return Math.max(
      0,
      Math.min(
        columns.length - 1,
        Math.floor((clientX - rect.left - gutter) / width),
      ),
    );
  }
  const isOpen = (col: Column, minutes: number) =>
    openRanges(col.date, col.professionalId).some(
      ([a, b]) => minutes >= a && minutes + SNAP <= b,
    ) &&
    !col.list.some(
      (b) =>
        b.status !== "cancelada" &&
        toMinutes(b.start) < minutes + SNAP &&
        toMinutes(b.end) > minutes,
    ) &&
    !blockBands(col.date, col.professionalId).some(
      (b) => b.a < minutes + SNAP && b.z > minutes,
    );
  // Profesional para una cita nueva en la vista semanal sin filtro.
  function proFor(col: Column, minutes: number) {
    if (col.professionalId) return col.professionalId;
    return professionals.find((p) =>
      openRanges(col.date, p.id).some(([a, b]) => minutes >= a && minutes < b),
    )?.id;
  }
  function target(b: Booking, d: Drag) {
    const col = columns[d.target];
    return {
      booking: b,
      start: atTime(col.date, clock(d.minutes)),
      professionalId: col.professionalId || b.professionalId,
    };
  }
  function onPointerDown(e: React.PointerEvent, b: Booking, col: number) {
    if (!active(b) || e.button !== 0) return;
    dragged.current = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({
      id: b.id,
      x: e.clientX,
      y: e.clientY,
      col,
      top: toMinutes(b.start),
      moved: false,
      minutes: toMinutes(b.start),
      target: col,
    });
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    const moved =
      drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5;
    if (!moved) return;
    const rect = body.current!.getBoundingClientRect();
    const delta = ((e.clientY - drag.y) / rect.height) * span;
    const minutes = Math.max(
      from,
      Math.min(to - SNAP, Math.round((drag.top + delta) / SNAP) * SNAP),
    );
    setPeek(null);
    setDrag({ ...drag, moved, minutes, target: columnAt(e.clientX) });
  }
  function onPointerUp(b: Booking) {
    if (!drag) return;
    if (drag.moved) {
      dragged.current = true;
      const next = target(b, drag);
      if (next.start !== b.start || next.professionalId !== b.professionalId)
        setMove(next);
    }
    setDrag(null);
  }
  function onKey(e: React.KeyboardEvent, b: Booking) {
    if (!e.altKey || !active(b)) return;
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const minutes = toMinutes(b.start) + (e.key === "ArrowUp" ? -SNAP : SNAP);
    setMove({
      booking: b,
      start: atTime(dayKey(b.start), clock(minutes)),
      professionalId: b.professionalId,
    });
  }
  async function confirmMove() {
    if (!move) return;
    const b = move.booking;
    const service =
      move.professionalId === b.professionalId ||
      state.assignments.some(
        (a) =>
          a.professionalId === move.professionalId &&
          a.serviceId === b.serviceId,
      )
        ? b.serviceId
        : state.assignments.find(
            (a) => a.professionalId === move.professionalId,
          )?.serviceId;
    setMove(null);
    await actions.admin(
      "change",
      {
        id: b.id,
        version: b.version,
        start: move.start,
        professionalId: move.professionalId,
        serviceId: service,
      },
      "Cita movida. La hora anterior queda libre.",
    );
  }
  const total = bookings.filter((b) => b.status !== "cancelada").length;
  const proName = (id: string) =>
    state.professionals.find((p) => p.id === id)?.name;
  return (
    <div className="agenda-page">
      <PageTitle
        title="Agenda"
        action={
          <div className="button-row title-actions">
            <button className="button secondary small" onClick={onExport}>
              <ArrowDownToLine size={15} aria-hidden /> Exportar
            </button>
            <button
              className="button primary small"
              onClick={() => actions.newBooking()}
            >
              <Plus size={16} aria-hidden /> Nueva cita
            </button>
          </div>
        }
      />
      <div className="panel agenda-view">
        <Toolbar
          total={total}
          view={view}
          start={start}
          end={end}
          today={today}
          filters={filters}
          activeFilters={activeFilters}
          setFilters={setFilters}
          onShift={shift}
          onDay={setDay}
          mobile={mobile}
          onView={(v) => {
            setView(v);
            setFilters(
              v === "week"
                ? {
                    ...filters,
                    from: weekStart(filters.from),
                    to: nextDay(weekStart(filters.from), 6),
                  }
                : { ...filters, to: filters.from },
            );
          }}
        />
        {mobile ? (
          <>
            <WeekStrip
              start={weekStart(start)}
              selected={view === "day" ? start : null}
              today={today}
              filters={filters}
              onPick={goDay}
            />
            <AgendaList
              days={
                view === "week"
                  ? Array.from({ length: 7 }, (_, i) => nextDay(start, i))
                  : [start]
              }
              bookings={bookings}
              onShift={shift}
            />
          </>
        ) : (
          <>
            <div className="cal-scroll">
              <div
                className={`cal cal-${view}${drag?.moved ? " is-dragging" : ""}`}
                style={{ "--cols": columns.length } as React.CSSProperties}
              >
                <div className="cal-head">
                  <span className="cal-corner" />
                  {columns.map((c) =>
                    view === "week" ? (
                      <button
                        key={c.key}
                        className={`cal-col-head ${c.date === today ? "is-today" : ""}`}
                        onClick={() => goDay(c.date)}
                        aria-label={`Ver el día ${dateLabel(c.date)}`}
                      >
                        <strong>{c.title}</strong>
                        <small>{c.subtitle}</small>
                      </button>
                    ) : (
                      <div key={c.key} className="cal-col-head">
                        <strong>
                          <i style={{ background: c.color }} />
                          {c.title}
                        </strong>
                        <small>
                          {
                            c.list.filter((b) => b.status !== "cancelada")
                              .length
                          }{" "}
                          citas
                        </small>
                      </div>
                    ),
                  )}
                </div>
                <div className="cal-body" ref={body}>
                  <div className="cal-hours" aria-hidden>
                    {hours.map((h) => (
                      <span key={h} style={{ top: pct(h * 60) }}>
                        {String(h).padStart(2, "0")}:00
                      </span>
                    ))}
                  </div>
                  {columns.map((c, ci) => (
                    <div
                      key={c.key}
                      className={`cal-col ${c.date === today ? "is-today" : ""}`}
                      onMouseMove={(e) => {
                        if (
                          drag ||
                          (e.target as HTMLElement).closest(".cal-event-wrap")
                        )
                          return setHover(null);
                        const minutes = minutesAt(e.clientY);
                        setHover(
                          isOpen(c, minutes) ? { col: ci, minutes } : null,
                        );
                      }}
                      onMouseLeave={() => setHover(null)}
                      onClick={(e) => {
                        if (
                          (e.target as HTMLElement).closest(".cal-event-wrap")
                        )
                          return;
                        const minutes = minutesAt(e.clientY);
                        const start = atTime(c.date, clock(minutes));
                        if (!isOpen(c, minutes) || start < state.meta.now)
                          return;
                        actions.newBooking({
                          start,
                          professionalId: proFor(c, minutes),
                        });
                      }}
                    >
                      {hours.map((h) => (
                        <i
                          key={h}
                          className="cal-line"
                          style={{ top: pct(h * 60) }}
                        />
                      ))}
                      {closedBands(c.date, c.professionalId).map(([a, b]) => (
                        <i
                          key={a}
                          className="cal-closed"
                          style={{
                            top: pct(a),
                            height: `${((b - a) / span) * 100}%`,
                          }}
                        />
                      ))}
                      {blockBands(c.date, c.professionalId).map((b) => (
                        <div
                          key={b.id}
                          className="cal-block"
                          style={{
                            top: pct(b.a),
                            height: `${((b.z - b.a) / span) * 100}%`,
                          }}
                        >
                          <span>{b.label}</span>
                        </div>
                      ))}
                      {hover?.col === ci &&
                        atTime(c.date, clock(hover.minutes)) >=
                          state.meta.now && (
                          <span
                            className="cal-ghost"
                            style={{
                              top: pct(hover.minutes),
                              height: `${(30 / span) * 100}%`,
                            }}
                            aria-hidden
                          >
                            <Plus size={13} /> {clock(hover.minutes)}
                          </span>
                        )}
                      {c.date === today &&
                        nowMinutes > from &&
                        nowMinutes < to && (
                          <i
                            className="cal-now"
                            style={{ top: pct(nowMinutes) }}
                          />
                        )}
                      {drag?.moved && drag.target === ci && (
                        <span
                          className="cal-drop"
                          style={{
                            top: pct(drag.minutes),
                            height: `${((state.bookings.find((b) => b.id === drag.id)?.duration || 30) / span) * 100}%`,
                          }}
                          aria-hidden
                        >
                          {clock(drag.minutes)}
                        </span>
                      )}
                      {placeInLanes(c.list).map(
                        ({ booking: b, lane, lanes }) => {
                          const p = state.professionals.find(
                            (p) => p.id === b.professionalId,
                          );
                          const who = state.clients.find(
                            (x) => x.id === b.clientId,
                          );
                          const top = toMinutes(b.start);
                          const height = Math.max(toMinutes(b.end) - top, 15);
                          const chat = state.conversations.find(
                            (x) => x.bookingId === b.id,
                          );
                          return (
                            <div
                              key={b.id}
                              className={`cal-event-wrap${drag?.id === b.id && drag.moved ? " is-dragged" : ""}`}
                              style={{
                                top: pct(top),
                                height: `${(height / span) * 100}%`,
                                left: `${(lane / lanes) * 100}%`,
                                width: `${100 / lanes}%`,
                              }}
                              onMouseEnter={() => {
                                clearTimeout(peekTimer.current);
                                if (!drag)
                                  peekTimer.current = setTimeout(
                                    () => setPeek(b.id),
                                    350,
                                  );
                              }}
                              onMouseLeave={() => {
                                clearTimeout(peekTimer.current);
                                peekTimer.current = setTimeout(
                                  () =>
                                    setPeek((id) => (id === b.id ? null : id)),
                                  200,
                                );
                              }}
                              onFocus={() => setPeek(b.id)}
                              onBlur={(e) => {
                                if (
                                  !e.currentTarget.contains(
                                    e.relatedTarget as Node,
                                  )
                                )
                                  setPeek((id) => (id === b.id ? null : id));
                              }}
                            >
                              <button
                                className={`cal-event ev-${b.status.replace(" ", "-")}${enterClass(flash.get(b.id))}${active(b) ? " is-movable" : ""}`}
                                style={
                                  { "--pro": p?.color } as React.CSSProperties
                                }
                                aria-label={`Abrir cita de ${who?.name} a las ${timeLabel(b.start)}`}
                                aria-keyshortcuts={
                                  active(b)
                                    ? "Alt+ArrowUp Alt+ArrowDown"
                                    : undefined
                                }
                                onPointerDown={(e) => onPointerDown(e, b, ci)}
                                onPointerMove={onPointerMove}
                                onPointerUp={() => onPointerUp(b)}
                                onPointerCancel={() => setDrag(null)}
                                onKeyDown={(e) => onKey(e, b)}
                                onClick={() => {
                                  if (dragged.current) {
                                    dragged.current = false;
                                    return;
                                  }
                                  actions.openBooking(b.id);
                                }}
                              >
                                <strong>
                                  <time>{timeLabel(b.start)}</time> {who?.name}
                                </strong>
                                <small>
                                  {b.serviceName}
                                  {view === "day" && ` · ${p?.name}`}
                                </small>
                                <span className="cal-event-icons" aria-hidden>
                                  {b.source === "WhatsApp" && (
                                    <WhatsAppIcon size={11} />
                                  )}
                                  <StatusIcon status={b.status} />
                                </span>
                              </button>
                              {peek === b.id && !drag && (
                                <div
                                  className={`cal-peek${top > from + span * 0.55 ? " peek-up" : ""}${ci === columns.length - 1 && columns.length > 1 ? " peek-left" : ""}`}
                                  role="group"
                                  aria-label={`Acciones rápidas de ${who?.name}`}
                                >
                                  <strong>{who?.name}</strong>
                                  <span>
                                    {b.serviceName} · {timeLabel(b.start)}–
                                    {timeLabel(b.end)} · {p?.name}
                                  </span>
                                  <span className="cal-peek-status">
                                    <Badge status={b.status} />
                                    {b.source === "WhatsApp" && (
                                      <span className="agent-chip">
                                        Reservada por el agente
                                      </span>
                                    )}
                                  </span>
                                  <span className="cal-peek-actions">
                                    {b.status === "pendiente" && (
                                      <button
                                        onClick={() =>
                                          actions.act(b, "confirmada", true)
                                        }
                                      >
                                        <Check size={13} aria-hidden />{" "}
                                        Confirmar
                                      </button>
                                    )}
                                    {active(b) && (
                                      <>
                                        <button
                                          onClick={() => onReschedule(b.id)}
                                        >
                                          <MoveRight size={13} aria-hidden />{" "}
                                          Mover
                                        </button>
                                        <button onClick={() => setCancel(b)}>
                                          <X size={13} aria-hidden /> Cancelar
                                        </button>
                                      </>
                                    )}
                                    {chat && (
                                      <button
                                        onClick={() =>
                                          actions.openConversation(chat.id)
                                        }
                                      >
                                        <MessageCircle size={13} aria-hidden />{" "}
                                        Ver chat
                                      </button>
                                    )}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        },
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="cal-legend">
              {professionals.map((p) => (
                <span key={p.id}>
                  <i style={{ background: p.color }} />
                  {p.name}
                </span>
              ))}
              <span className="cal-legend-note">
                <WhatsAppIcon size={12} /> Reservada por el agente
              </span>
              <span className="cal-legend-note">
                <i className="legend-pending" /> Por confirmar
              </span>
              <span className="cal-legend-note">
                <i className="legend-cancelled" /> Cancelada
              </span>
              <span className="cal-legend-tip">
                Clic en un hueco para crear · arrastra para mover
              </span>
            </div>
          </>
        )}
      </div>
      <Modal
        open={Boolean(move)}
        onClose={() => setMove(null)}
        title="¿Mover esta cita?"
        description={
          move
            ? `¿Mover a ${dateLabel(move.start, "EEE d")} ${timeLabel(move.start)} con ${proName(move.professionalId)}?`
            : ""
        }
      >
        {move && (
          <>
            <p>
              {state.clients.find((c) => c.id === move.booking.clientId)?.name}{" "}
              · {move.booking.serviceName} · antes{" "}
              {dateLabel(move.booking.start, "EEE d")}{" "}
              {timeLabel(move.booking.start)} con{" "}
              {proName(move.booking.professionalId)}
            </p>
            <div className="button-row">
              <button
                className="button secondary"
                onClick={() => setMove(null)}
              >
                No moverla
              </button>
              <button className="button primary" onClick={confirmMove}>
                Sí, mover
              </button>
            </div>
          </>
        )}
      </Modal>
      <Modal
        open={Boolean(cancel)}
        onClose={() => setCancel(null)}
        title="¿Cancelar esta cita?"
        description="El hueco quedará libre. La cita y su historial se conservan."
      >
        {cancel && (
          <div className="button-row">
            <button
              className="button secondary"
              onClick={() => setCancel(null)}
            >
              Conservar cita
            </button>
            <button
              className="button danger"
              onClick={async () => {
                const b = cancel;
                setCancel(null);
                await actions.act(b, "cancelada");
              }}
            >
              Sí, cancelar
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Toolbar({
  total,
  view,
  start,
  end,
  today,
  filters,
  activeFilters,
  setFilters,
  onShift,
  onDay,
  onView,
  mobile,
}: {
  mobile: boolean;
  total: number;
  view: "day" | "week";
  start: string;
  end: string;
  today: string;
  filters: Filters;
  activeFilters: number;
  setFilters: (f: Filters) => void;
  onShift: (n: number) => void;
  onDay: (date: string) => void;
  onView: (v: "day" | "week") => void;
}) {
  const { state } = usePanel();
  const [calendarOpen, setCalendarOpen, calendarRef] = usePopover();
  // En el móvil los filtros van plegados detrás de un botón.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const showFilters = !mobile || filtersOpen;
  return (
    <div className="agenda-head">
      <div className="agenda-toolbar">
        <div className="date-navigation">
          <button
            className="icon-button"
            aria-label="Periodo anterior"
            onClick={() => onShift(-1)}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            className="button secondary small"
            disabled={start === today && view === "day"}
            onClick={() => onDay(today)}
          >
            Hoy
          </button>
          <button
            className="icon-button"
            aria-label="Periodo siguiente"
            onClick={() => onShift(1)}
          >
            <ChevronRight size={18} />
          </button>
          <div className="popover-anchor" ref={calendarRef}>
            <button
              className="date-button"
              aria-expanded={calendarOpen}
              aria-label="Elegir fecha"
              onClick={() => setCalendarOpen(!calendarOpen)}
            >
              <CalendarDays size={15} aria-hidden />
              {view === "week"
                ? `${dateLabel(start, "d MMM")} – ${dateLabel(end, "d MMM")}`
                : capitalize(dateLabel(start, "EEEE d 'de' MMMM"))}
            </button>
            {calendarOpen && (
              <MiniCalendar
                value={start}
                today={today}
                onPick={(d) => {
                  onDay(d);
                  setCalendarOpen(false);
                }}
              />
            )}
          </div>
          <span className="agenda-count">
            {total} {total === 1 ? "cita" : "citas"}
          </span>
        </div>
        <div className="segmented" role="group" aria-label="Vista">
          <button
            className={view === "day" ? "selected" : ""}
            aria-pressed={view === "day"}
            onClick={() => onView("day")}
          >
            Día
          </button>
          <button
            className={view === "week" ? "selected" : ""}
            aria-pressed={view === "week"}
            onClick={() => onView("week")}
          >
            Semana
          </button>
        </div>
        {mobile && (
          <button
            className={`filters-button${activeFilters ? " has-filters" : ""}`}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={15} aria-hidden /> Filtros
            {activeFilters > 0 && (
              <span className="filters-count">{activeFilters}</span>
            )}
          </button>
        )}
      </div>
      {showFilters && (
        <div
          className="agenda-filters-row"
          role="group"
          aria-label="Filtros de la agenda"
        >
          <div className="chips" role="group" aria-label="Profesional">
            <button
              className={`chip ${!filters.professionalId ? "selected" : ""}`}
              aria-pressed={!filters.professionalId}
              onClick={() => setFilters({ ...filters, professionalId: "" })}
            >
              Todo el equipo
            </button>
            {state.professionals
              .filter((p) => p.active)
              .map((p) => (
                <button
                  key={p.id}
                  className={`chip ${filters.professionalId === p.id ? "selected" : ""}`}
                  aria-pressed={filters.professionalId === p.id}
                  onClick={() =>
                    setFilters({
                      ...filters,
                      professionalId:
                        filters.professionalId === p.id ? "" : p.id,
                    })
                  }
                >
                  <i className="chip-dot" style={{ background: p.color }} />
                  {p.name}
                </button>
              ))}
          </div>
          <label className="filter-select">
            <span className="sr-only">Servicio</span>
            <select
              aria-label="Servicio"
              value={filters.serviceId || ""}
              onChange={(e) =>
                setFilters({ ...filters, serviceId: e.target.value })
              }
            >
              <option value="">Todos los servicios</option>
              {state.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-select">
            <span className="sr-only">Estado</span>
            <select
              aria-label="Estado"
              value={filters.status || ""}
              onChange={(e) =>
                setFilters({ ...filters, status: e.target.value })
              }
            >
              <option value="">Todos los estados</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {capitalize(s)}
                </option>
              ))}
            </select>
          </label>
          {activeFilters > 0 && (
            <button
              className="clear-filters"
              onClick={() => setFilters({ from: filters.from, to: filters.to })}
            >
              <X size={14} aria-hidden /> Borrar filtros ({activeFilters})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Móvil: los 7 días de la semana con cuántas citas hay; tocar uno abre ese día. */
function WeekStrip({
  start,
  selected,
  today,
  filters,
  onPick,
}: {
  start: string;
  selected: string | null;
  today: string;
  filters: Filters;
  onPick: (date: string) => void;
}) {
  const { state } = usePanel();
  const days = Array.from({ length: 7 }, (_, i) => nextDay(start, i));
  const all = filteredBookings(state, {
    ...filters,
    from: start,
    to: days[6],
  }).filter((b) => b.status !== "cancelada");
  return (
    <div className="week-strip" role="group" aria-label="Días de la semana">
      {days.map((d) => {
        const n = all.filter((b) => dayKey(b.start) === d).length;
        return (
          <button
            key={d}
            className={`strip-day${d === selected ? " selected" : ""}${d === today ? " is-today" : ""}`}
            aria-pressed={d === selected}
            aria-label={`${capitalize(dateLabel(d, "EEEE d 'de' MMMM"))}: ${n} ${n === 1 ? "cita" : "citas"}`}
            onClick={() => onPick(d)}
          >
            <small>{dateLabel(d, "EEEEEE")}</small>
            <strong>{dateLabel(d, "d")}</strong>
            <span className="strip-day-count">{n || "·"}</span>
          </button>
        );
      })}
    </div>
  );
}

function MiniCalendar({
  value,
  today,
  onPick,
}: {
  value: string;
  today: string;
  onPick: (date: string) => void;
}) {
  const [month, setMonth] = useState(value.slice(0, 7));
  const first = `${month}-01`;
  const lead = (weekdayOf(first) + 6) % 7;
  const days: string[] = [];
  for (let d = first; d.slice(0, 7) === month; d = nextDay(d, 1)) days.push(d);
  const shiftMonth = (n: number) => {
    const [y, m] = month.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(date.toISOString().slice(0, 7));
  };
  return (
    <div
      className="popover mini-calendar"
      role="dialog"
      aria-label="Calendario"
    >
      <div className="mini-calendar-head">
        <button
          className="icon-button"
          aria-label="Mes anterior"
          onClick={() => shiftMonth(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <strong>{capitalize(dateLabel(first, "MMMM yyyy"))}</strong>
        <button
          className="icon-button"
          aria-label="Mes siguiente"
          onClick={() => shiftMonth(1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="mini-calendar-grid">
        {["L", "M", "X", "J", "V", "S", "D"].map((d) => (
          <span key={d} className="mini-calendar-wd" aria-hidden>
            {d}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`e${i}`} />
        ))}
        {days.map((d) => (
          <button
            key={d}
            className={`${d === value ? "selected" : ""}${d === today ? " is-today" : ""}`}
            aria-label={dateLabel(d)}
            aria-pressed={d === value}
            onClick={() => onPick(d)}
          >
            {Number(d.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Agenda en móvil: lista del día por horas, chips de profesional y swipe. */
function AgendaList({
  days,
  bookings,
  onShift,
}: {
  days: string[];
  bookings: Booking[];
  onShift: (n: number) => void;
}) {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const touch = useRef<{ x: number; y: number } | null>(null);
  const week = days.length > 1;
  const list = [...bookings].sort((a, b) => a.start.localeCompare(b.start));
  // Un día: por horas. Semana: por días.
  const groups = new Map<string, Booking[]>();
  if (week) for (const d of days) groups.set(d, []);
  for (const b of list) {
    const key = week ? dayKey(b.start) : `${timeLabel(b.start).slice(0, 2)}:00`;
    groups.set(key, [...(groups.get(key) || []), b]);
  }
  const title = (key: string) => {
    if (!week) return key;
    const n = groups.get(key)?.length || 0;
    return `${capitalize(dateLabel(key, "EEEE d"))} · ${n} ${n === 1 ? "cita" : "citas"}`;
  };
  return (
    <div
      className="agenda-list"
      onTouchStart={(e) =>
        (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })
      }
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (!start) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5)
          onShift(dx < 0 ? 1 : -1);
      }}
    >
      <p className="swipe-hint">
        Desliza a los lados para cambiar de {week ? "semana" : "día"}
      </p>
      {list.length ? (
        [...groups.entries()].map(([hour, items]) => (
          <section
            key={hour}
            className={`agenda-hour${week ? " agenda-day" : ""}`}
          >
            <h3>{title(hour)}</h3>
            {week && !items.length && (
              <p className="agenda-day-empty">Sin citas</p>
            )}
            <ul>
              {items.map((b) => {
                const p = state.professionals.find(
                  (x) => x.id === b.professionalId,
                );
                const who = state.clients.find((x) => x.id === b.clientId);
                return (
                  <li key={b.id}>
                    <button
                      className={`agenda-row ev-${b.status.replace(" ", "-")}${enterClass(flash.get(b.id))}`}
                      style={{ "--pro": p?.color } as React.CSSProperties}
                      aria-label={`Abrir cita de ${who?.name} a las ${timeLabel(b.start)}`}
                      onClick={() => actions.openBooking(b.id)}
                    >
                      <span className="agenda-row-time">
                        <strong>{timeLabel(b.start)}</strong>
                        <small>{timeLabel(b.end)}</small>
                      </span>
                      <span className="agenda-row-main">
                        <strong>
                          {who?.name}
                          {b.source === "WhatsApp" && (
                            <span className="wa-mark">
                              <WhatsAppIcon size={12} />
                              <span className="sr-only">
                                Reservada por el agente
                              </span>
                            </span>
                          )}
                        </strong>
                        <small>
                          {b.serviceName} · {p?.name}
                        </small>
                      </span>
                      <Badge status={b.status} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      ) : (
        <Empty
          title="Día libre en la agenda"
          text="No hay citas con estos filtros."
          action={
            <button
              className="button secondary"
              onClick={() => actions.newBooking()}
            >
              Crear cita
            </button>
          }
        />
      )}
    </div>
  );
}
