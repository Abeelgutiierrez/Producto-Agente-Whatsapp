import type { State, Filters, Booking, Client } from "./types";
import {
  atTime,
  dayKey,
  daysBetween,
  minutes,
  nextDay,
  zoned,
  dateLabel,
  timeLabel,
  money,
} from "./time";
import { availability } from "./availability";
import { isOutsideHours } from "./schedule";
import { MINUTES_PER_CALL } from "@/config/agent";
export function filteredBookings(state: State, filters: Filters): Booking[] {
  return state.bookings
    .filter(
      (b) =>
        dayKey(b.start) >= filters.from &&
        dayKey(b.start) <= filters.to &&
        (!filters.professionalId ||
          b.professionalId === filters.professionalId) &&
        (!filters.serviceId || b.serviceId === filters.serviceId) &&
        (!filters.status || b.status === filters.status),
    )
    .sort((a, b) => a.start.localeCompare(b.start));
}
function unionLength(intervals: [number, number][]) {
  intervals.sort((a, b) => a[0] - b[0]);
  let total = 0,
    start = 0,
    end = 0;
  for (const [a, b] of intervals) {
    if (a > end) {
      total += end - start;
      start = a;
      end = b;
    } else end = Math.max(end, b);
  }
  return total + end - start;
}
export function capacity(
  state: State,
  from: string,
  to: string,
  professionalId?: string,
  period?: "morning" | "afternoon",
) {
  let total = 0;
  for (const date of daysBetween(from, to)) {
    const weekday = zoned(atTime(date, "12:00")).getDay();
    for (const schedule of state.schedules.filter(
      (s) =>
        s.weekday === weekday &&
        (!professionalId || s.professionalId === professionalId) &&
        state.professionals.some((p) => p.id === s.professionalId && p.active),
    )) {
      const start = Math.max(
        Date.parse(atTime(date, schedule.startTime)),
        period === "afternoon" ? Date.parse(atTime(date, "14:00")) : 0,
      );
      const end = Math.min(
        Date.parse(atTime(date, schedule.endTime)),
        period === "morning" ? Date.parse(atTime(date, "14:00")) : Infinity,
      );
      if (end <= start) continue;
      const blocked = state.blocks
        .filter(
          (b) =>
            !b.professionalId || b.professionalId === schedule.professionalId,
        )
        .map(
          (b) =>
            [
              Math.max(start, Date.parse(b.start)),
              Math.min(end, Date.parse(b.end)),
            ] as [number, number],
        )
        .filter(([a, b]) => b > a);
      total += (end - start - unionLength(blocked)) / 60000;
    }
  }
  return total;
}
export function clientSummary(state: State, client: Client) {
  const bookings = state.bookings
    .filter((b) => b.clientId === client.id)
    .sort((a, b) => a.start.localeCompare(b.start));
  const visits = bookings.filter((b) => b.status === "atendida");
  const upcoming = bookings.find(
    (b) =>
      ["confirmada", "pendiente"].includes(b.status) &&
      b.start >= state.meta.now,
  );
  const last = visits.at(-1);
  const daysSince = last
    ? Math.floor(
        (Date.parse(state.meta.now) - Date.parse(last.start)) / 86400000,
      )
    : null;
  const recentMisses = bookings.filter(
    (b) =>
      b.status === "no presentada" &&
      b.start >= atTime(nextDay(dayKey(state.meta.now), -90), "00:00"),
  ).length;
  const label =
    recentMisses >= 2
      ? "Varias ausencias"
      : daysSince !== null && daysSince >= 90 && !upcoming
        ? "Hace tiempo que no viene"
        : visits.length >= 3
          ? "Habitual"
          : visits.length === 0
            ? "Nuevo"
            : "Ya nos conoce";
  const explanation =
    label === "Varias ausencias"
      ? `${recentMisses} citas no presentadas en los últimos 90 días.`
      : label === "Hace tiempo que no viene"
        ? "Al menos 90 días desde la última visita y sin próxima cita."
        : label === "Habitual"
          ? "Ha asistido a tres o más citas."
          : label === "Nuevo"
            ? "Todavía no tiene visitas atendidas."
            : "Tiene una o dos visitas atendidas.";
  const counts = new Map<string, number>();
  visits.forEach((b) =>
    counts.set(b.serviceName, (counts.get(b.serviceName) || 0) + 1),
  );
  return {
    bookings,
    visits: visits.length,
    cancellations: bookings.filter((b) => b.status === "cancelada").length,
    misses: bookings.filter((b) => b.status === "no presentada").length,
    upcoming,
    last,
    daysSince,
    label,
    explanation,
    usual: [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name),
  };
}
export function metrics(state: State, from: string, to: string) {
  const all = filteredBookings(state, { from, to });
  const active = all.filter((b) => b.status !== "cancelada");
  const totalCapacity = capacity(state, from, to);
  const periodDays = daysBetween(from, to).length;
  const prior = filteredBookings(state, {
    from: nextDay(from, -periodDays),
    to: nextDay(from, -1),
  }).filter((b) => b.status !== "cancelada");
  const clients = [...new Set(active.map((b) => b.clientId))];
  let fresh = 0;
  for (const id of clients) {
    const first = active.find((b) => b.clientId === id)!;
    if (
      !state.bookings.some(
        (b) =>
          b.clientId === id && b.status === "atendida" && b.start < first.start,
      )
    )
      fresh++;
  }
  const serviceCounts = state.services
    .map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      count: active.filter((b) => b.serviceId === s.id).length,
    }))
    .sort((a, b) => b.count - a.count);
  const sources = ["WhatsApp", "teléfono", "presencial", "web"].map((name) => ({
    name,
    count: active.filter((b) => b.source === name).length,
  }));
  const weeks = daysBetween(from, to).map((date) => ({
    date,
    count: active.filter((b) => dayKey(b.start) === date).length,
  }));
  return {
    all,
    active,
    count: active.length,
    priorCount: prior.length,
    change: prior.length
      ? Math.round(((active.length - prior.length) / prior.length) * 100)
      : null,
    revenue: active
      .filter((b) => ["confirmada", "atendida"].includes(b.status))
      .reduce((sum, b) => sum + b.price, 0),
    capacity: totalCapacity,
    occupancy: totalCapacity
      ? Math.round(
          (active.reduce((sum, b) => sum + b.duration, 0) / totalCapacity) *
            100,
        )
      : 0,
    fresh,
    recurring: clients.length - fresh,
    cancellations: all.filter((b) => b.status === "cancelada").length,
    misses: all.filter((b) => b.status === "no presentada").length,
    missesValue: all
      .filter((b) => b.status === "no presentada")
      .reduce((sum, b) => sum + b.price, 0),
    repeatRate: clients.length
      ? Math.round(((clients.length - fresh) / clients.length) * 100)
      : 0,
    serviceCounts,
    sources,
    weeks,
  };
}
export function upcomingGaps(state: State, days = 1) {
  const gaps: {
    start: string;
    end: string;
    professionalId: string;
    professionalName: string;
    serviceId: string;
    serviceName: string;
  }[] = [];
  for (let i = 0; i <= days; i++)
    for (const service of state.services.filter((s) => s.active))
      for (const slot of availability(
        state,
        service.id,
        nextDay(dayKey(state.meta.now), i),
      ).slots) {
        if (
          Date.parse(slot.start) - Date.parse(state.meta.now) >=
          days * 86400000
        )
          continue;
        gaps.push({
          ...slot,
          professionalName: state.professionals.find(
            (p) => p.id === slot.professionalId,
          )!.name,
          serviceId: service.id,
          serviceName: service.name,
        });
      }
  return gaps
    .sort((a, b) => a.start.localeCompare(b.start))
    .filter(
      (gap, i, all) =>
        !all
          .slice(0, i)
          .some(
            (other) =>
              other.professionalId === gap.professionalId &&
              Math.abs(minutes(other.start, gap.start)) < 60,
          ),
    );
}

/* ───────────────────────── Impacto del agente ───────────────────────── */

/** Reserva hecha por el agente de WhatsApp. */
export const isAgentBooking = (b: Booking) => b.source === "WhatsApp";
/** Variación en % frente al periodo anterior (null si no hay base). */
export const change = (current: number, previous: number) =>
  previous ? Math.round(((current - previous) / previous) * 100) : null;
const share = (part: number, total: number) =>
  total ? Math.round((part / total) * 100) : 0;
/** Días anteriores de la misma duración. */
/** Primer día con datos: antes no se compara (no sería una base real). */
const firstDay = (state: State) =>
  state.bookings.reduce(
    (min, b) => (b.start < min ? b.start : min),
    state.meta.now,
  );
export const previousRange = (from: string, to: string) => {
  const days = daysBetween(from, to).length;
  return { from: nextDay(from, -days), to: nextDay(from, -1) };
};

function impact(state: State, from: string, to: string) {
  const within = (iso: string) => {
    const d = dayKey(iso);
    return d >= from && d <= to && iso <= state.meta.now;
  };
  const conversations = state.conversations.filter((c) => within(c.startedAt));
  const created = state.bookings.filter(
    (b) => within(b.createdAt) && b.status !== "cancelada",
  );
  const bookings = created.filter(isAgentBooking);
  const outside = bookings.filter((b) =>
    isOutsideHours(state, b.createdAt),
  ).length;
  const callsSaved = conversations.filter(
    (c) => !c.escalated && !c.takenOver,
  ).length;
  return {
    conversations: conversations.length,
    bookings: bookings.length,
    /** Todas las reservas pedidas en el periodo, por cualquier canal. */
    allBookings: created.length,
    sharePct: share(bookings.length, created.length),
    revenue: bookings.reduce((sum, b) => sum + b.price, 0),
    outsideHours: outside,
    outsideHoursPct: share(outside, bookings.length),
    callsSaved,
    minutesSaved: callsSaved * MINUTES_PER_CALL,
  };
}
export type Impact = ReturnType<typeof impact>;
/**
 * Lo que ha hecho el agente entre dos días (incluidos), según cuándo se
 * pidieron las reservas y cuándo empezaron las conversaciones, con la
 * variación frente al periodo anterior de igual duración.
 */
export function agentImpact(state: State, from: string, to: string) {
  const current = impact(state, from, to);
  const prior = previousRange(from, to);
  const previous = impact(state, prior.from, prior.to);
  const ok = prior.from >= dayKey(firstDay(state));
  const variation = Object.fromEntries(
    (Object.keys(current) as (keyof Impact)[]).map((k) => [
      k,
      ok ? change(current[k], previous[k]) : null,
    ]),
  ) as Record<keyof Impact, number | null>;
  return { ...current, previous, change: variation };
}

/** "1 h 20 min" */
export function duration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/* ───────────────────────── Periodos ───────────────────────── */

export type PeriodKind = "week" | "month" | "quarter";
export const PERIOD_DAYS: Record<PeriodKind, number> = {
  week: 7,
  month: 30,
  quarter: 91,
};
/** Periodo móvil que termina hoy (offset 0) o N periodos antes. */
export function periodRange(kind: PeriodKind, offset: number, today: string) {
  const days = PERIOD_DAYS[kind];
  const to = nextDay(today, -offset * days);
  return { from: nextDay(to, -(days - 1)), to };
}

/** Métricas del negocio del periodo con su variación frente al anterior. */
export function businessReport(state: State, from: string, to: string) {
  const current = metrics(state, from, to);
  const prior = previousRange(from, to);
  const previous = metrics(state, prior.from, prior.to);
  const ok = prior.from >= dayKey(firstDay(state));
  const vs = (a: number, b: number) => (ok ? change(a, b) : null);
  return {
    current,
    previous,
    /** Hay datos de todo el periodo anterior para comparar. */
    comparable: ok,
    change: {
      count: vs(current.count, previous.count),
      revenue: vs(current.revenue, previous.revenue),
      occupancy: vs(current.occupancy, previous.occupancy),
      fresh: vs(current.fresh, previous.fresh),
      repeatRate: vs(current.repeatRate, previous.repeatRate),
      missesValue: vs(current.missesValue, previous.missesValue),
    },
  };
}

/* ───────────────────────── Tendencia ───────────────────────── */

export interface TrendPoint {
  label: string;
  from: string;
  to: string;
  count: number;
  revenue: number;
  agentCount: number;
  agentRevenue: number;
}
function buckets(from: string, to: string, size: number) {
  const days = daysBetween(from, to);
  const out: { from: string; to: string }[] = [];
  for (let i = 0; i < days.length; i += size)
    out.push({ from: days[i], to: days[Math.min(i + size, days.length) - 1] });
  return out;
}
/** Citas e ingresos por día (o por semana) del periodo y del anterior. */
export function trend(state: State, from: string, to: string) {
  const size = daysBetween(from, to).length > 45 ? 7 : 1;
  const series = (a: string, b: string): TrendPoint[] => {
    const active = filteredBookings(state, { from: a, to: b }).filter(
      (x) => x.status !== "cancelada",
    );
    return buckets(a, b, size).map((r) => {
      const list = active.filter(
        (x) => dayKey(x.start) >= r.from && dayKey(x.start) <= r.to,
      );
      const agent = list.filter(isAgentBooking);
      return {
        label:
          size === 1 ? dateLabel(r.from, "EEE d") : dateLabel(r.from, "d MMM"),
        ...r,
        count: list.length,
        revenue: list.reduce((sum, x) => sum + x.price, 0),
        agentCount: agent.length,
        agentRevenue: agent.reduce((sum, x) => sum + x.price, 0),
      };
    });
  };
  const prior = previousRange(from, to);
  return {
    bucket: size === 1 ? ("day" as const) : ("week" as const),
    current: series(from, to),
    previous: series(prior.from, prior.to),
  };
}

/* ───────────────────────── Mapa de calor ───────────────────────── */

/** Ocupación por día de la semana y hora (minutos con cita / minutos abiertos). */
export function heatmap(state: State, from: string, to: string) {
  const open = state.schedules.filter((s) =>
    state.professionals.some((p) => p.id === s.professionalId && p.active),
  );
  const first = Math.min(...open.map((s) => Number(s.startTime.slice(0, 2))));
  const last = Math.max(
    ...open.map((s) => Math.ceil(Number(s.endTime.replace(":", ".")))),
  );
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const active = filteredBookings(state, { from, to }).filter(
    (b) => b.status !== "cancelada",
  );
  const days = daysBetween(from, to);
  const weekdays = [1, 2, 3, 4, 5, 6];
  const rows = weekdays.map((weekday) => {
    const dates = days.filter(
      (d) => zoned(atTime(d, "12:00")).getDay() === weekday,
    );
    return {
      weekday,
      label: dates.length ? dateLabel(dates[0], "EEE") : "",
      date: dates.at(-1) || "",
      cells: hours.map((hour) => {
        const slot = `${String(hour).padStart(2, "0")}:00`;
        const end = `${String(hour + 1).padStart(2, "0")}:00`;
        const capacity =
          open.filter(
            (s) =>
              s.weekday === weekday && s.startTime <= slot && s.endTime >= end,
          ).length *
          60 *
          dates.length;
        const used = active
          .filter(
            (b) =>
              zoned(b.start).getDay() === weekday &&
              Number(timeLabel(b.start).slice(0, 2)) === hour,
          )
          .reduce((sum, b) => sum + b.duration, 0);
        return {
          hour,
          capacity,
          pct: capacity
            ? Math.min(100, Math.round((used / capacity) * 100))
            : null,
        };
      }),
    };
  });
  return { hours, rows };
}

/* ───────────────────────── Por profesional ───────────────────────── */

export function byProfessional(state: State, from: string, to: string) {
  const active = filteredBookings(state, { from, to }).filter(
    (b) => b.status !== "cancelada",
  );
  return state.professionals
    .filter((p) => p.active)
    .map((p) => {
      const list = active.filter((b) => b.professionalId === p.id);
      const used = list.reduce((sum, b) => sum + b.duration, 0);
      const total = capacity(state, from, to, p.id);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        count: list.length,
        hours: Math.round(used / 6) / 10,
        occupancy: total ? Math.round((used / total) * 100) : 0,
        revenue: list
          .filter((b) => b.status !== "no presentada")
          .reduce((sum, b) => sum + b.price, 0),
      };
    });
}

/* ───────────────────────── Segmentos de clientes ───────────────────────── */

export const segmentIds = [
  "todos",
  "nuevos",
  "habituales",
  "riesgo",
  "perdidos",
  "top",
] as const;
export type Segment = (typeof segmentIds)[number];
export const SEGMENT_LABELS: Record<Segment, string> = {
  todos: "Todos",
  nuevos: "Nuevos",
  habituales: "Habituales",
  riesgo: "En riesgo",
  perdidos: "Perdidos",
  top: "Top gasto",
};
/** Etiqueta de un cliente concreto (singular). */
export const SEGMENT_SINGULAR: Record<Segment, string> = {
  todos: "",
  nuevos: "Nuevo",
  habituales: "Habitual",
  riesgo: "En riesgo",
  perdidos: "Perdido",
  top: "Top gasto",
};
export interface ClientRow {
  client: Client;
  segments: Segment[];
  /** Segmento que se enseña en la fila. */
  primary: Segment | null;
  visits: number;
  spend: number;
  avgTicket: number;
  last?: Booking;
  upcoming?: Booking;
  daysSince: number | null;
  firstVisit?: string;
  fromAgent: boolean;
}
/**
 * Segmentos de clientes:
 * - Nuevos: primera visita (o primera cita) en los últimos 30 días.
 * - Habituales: 3 o más visitas atendidas.
 * - En riesgo: 60–90 días sin venir y sin próxima cita.
 * - Perdidos: más de 90 días sin venir y sin próxima cita.
 * - Top gasto: el 20 % de clientes con más gasto.
 */
export function segments(state: State) {
  const now = state.meta.now;
  const monthAgo = atTime(nextDay(dayKey(now), -30), "00:00");
  const rows: ClientRow[] = state.clients.map((client) => {
    const s = clientSummary(state, client);
    const attended = s.bookings.filter((b) => b.status === "atendida");
    const spend = attended.reduce((sum, b) => sum + b.price, 0);
    const firstBooking = s.bookings.find((b) => b.status !== "cancelada");
    const segs: Segment[] = [];
    if ((firstBooking ? firstBooking.start : client.createdAt) >= monthAgo)
      segs.push("nuevos");
    if (s.visits >= 3) segs.push("habituales");
    if (!s.upcoming && s.daysSince !== null) {
      if (s.daysSince >= 60 && s.daysSince <= 90) segs.push("riesgo");
      if (s.daysSince > 90) segs.push("perdidos");
    }
    return {
      client,
      segments: segs,
      primary: null,
      visits: s.visits,
      spend,
      avgTicket: attended.length ? Math.round(spend / attended.length) : 0,
      last: s.last,
      upcoming: s.upcoming,
      daysSince: s.daysSince,
      firstVisit: firstBooking?.start,
      fromAgent: firstBooking?.source === "WhatsApp",
    };
  });
  const spenders = rows
    .filter((r) => r.spend > 0)
    .sort((a, b) => b.spend - a.spend);
  spenders
    .slice(0, Math.ceil(spenders.length * 0.2))
    .forEach((r) => r.segments.push("top"));
  const priority: Segment[] = [
    "perdidos",
    "riesgo",
    "nuevos",
    "top",
    "habituales",
  ];
  for (const r of rows)
    r.primary = priority.find((p) => r.segments.includes(p)) || null;
  const counts = Object.fromEntries(
    segmentIds.map((id) => [
      id,
      id === "todos"
        ? rows.length
        : rows.filter((r) => r.segments.includes(id)).length,
    ]),
  ) as Record<Segment, number>;
  return { rows, counts };
}
/** Clientes para reactivar (en riesgo + perdidos) y lo que suelen gastar. */
export function reactivation(rows: ClientRow[], segment?: Segment) {
  const list = rows.filter((r) =>
    segment === "riesgo" || segment === "perdidos"
      ? r.segments.includes(segment)
      : r.segments.includes("riesgo") || r.segments.includes("perdidos"),
  );
  return {
    rows: list,
    // En euros redondos: es una estimación.
    value:
      Math.round(list.reduce((sum, r) => sum + r.avgTicket, 0) / 100) * 100,
  };
}

/* ───────────────────────── Huecos del día ───────────────────────── */

/** Tramos libres de un profesional ese día (≥ min minutos, desde una hora dada). */
export function freeIntervals(
  state: State,
  date: string,
  professionalId: string,
  after = "00:00",
  min = 30,
) {
  const weekday = zoned(atTime(date, "12:00")).getDay();
  const busy = [
    ...state.bookings
      .filter(
        (b) =>
          b.professionalId === professionalId &&
          b.status !== "cancelada" &&
          dayKey(b.start) === date,
      )
      .map((b) => [
        Date.parse(b.start),
        Date.parse(b.end) + b.bufferMinutes * 60000,
      ]),
    ...state.blocks
      .filter((b) => !b.professionalId || b.professionalId === professionalId)
      .map((b) => [Date.parse(b.start), Date.parse(b.end)]),
  ].sort((a, b) => a[0] - b[0]);
  const floor = Date.parse(atTime(date, after));
  const out: { start: string; end: string; professionalId: string }[] = [];
  for (const s of state.schedules
    .filter((s) => s.professionalId === professionalId && s.weekday === weekday)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    let cursor = Math.max(Date.parse(atTime(date, s.startTime)), floor);
    const end = Date.parse(atTime(date, s.endTime));
    for (const [a, b] of [...busy, [end, end]]) {
      if (b <= cursor) continue;
      const stop = Math.min(a, end);
      if (stop - cursor >= min * 60000)
        out.push({
          start: new Date(cursor).toISOString(),
          end: new Date(stop).toISOString(),
          professionalId,
        });
      cursor = Math.max(cursor, b);
      if (cursor >= end) break;
    }
  }
  return out;
}

/* ───────────────────────── Recomendaciones ───────────────────────── */

export type RecommendationAction =
  | { kind: "offer"; label: string; clientIds: string[]; text: string }
  | { kind: "segment"; label: string; segment: Segment }
  | { kind: "reminder"; label: string }
  | { kind: "agenda"; label: string; date?: string; serviceId?: string };
export interface Recommendation {
  id: string;
  title: string;
  /** Cifra principal (€ o nº) que justifica la recomendación. */
  figure: string;
  text: string;
  action: RecommendationAction;
}
/** Recomendaciones con una acción. Solo cifras sacadas de la agenda. */
export function recommendations(
  state: State,
  from: string,
  to: string,
): Recommendation[] {
  const data = metrics(state, from, to);
  const result: Recommendation[] = [];
  if (!data.all.length) return result;
  const bands: {
    weekday: number;
    period: "morning" | "afternoon";
    date: string;
    capacity: number;
    used: number;
  }[] = [];
  for (const date of daysBetween(from, to))
    for (const period of ["morning", "afternoon"] as const) {
      const total = capacity(state, date, date, undefined, period);
      if (!total) continue;
      const used = data.active
        .filter(
          (b) =>
            dayKey(b.start) === date &&
            Number(timeLabel(b.start).slice(0, 2)) < 14 ===
              (period === "morning"),
        )
        .reduce((sum, b) => sum + b.duration, 0);
      const weekday = zoned(atTime(date, "12:00")).getDay();
      const band = bands.find(
        (b) => b.weekday === weekday && b.period === period,
      );
      if (band) {
        band.capacity += total;
        band.used += used;
      } else bands.push({ weekday, period, date, capacity: total, used });
    }
  const quiet = bands.sort(
    (a, b) => a.used / a.capacity - b.used / b.capacity,
  )[0];
  const { rows } = segments(state);
  if (quiet) {
    const regulars = rows
      .filter(
        (r) =>
          r.segments.includes("habituales") &&
          r.client.communicationConsent &&
          !r.upcoming,
      )
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 8);
    const band = `${dateLabel(quiet.date, "EEEE")} por la ${quiet.period === "morning" ? "mañana" : "tarde"}`;
    const occupancy = Math.round((quiet.used / quiet.capacity) * 100);
    result.push({
      id: "quiet",
      title: `${band.charAt(0).toUpperCase()}${band.slice(1)} al ${occupancy} % de ocupación`,
      figure: `${occupancy} %`,
      text: regulars.length
        ? `Ofrece esa franja a ${regulars.length} clientes habituales sin próxima cita.`
        : "Es la franja con más huecos del periodo.",
      action: regulars.length
        ? {
            kind: "offer",
            label: "Enviar oferta (simulado)",
            clientIds: regulars.map((r) => r.client.id),
            text: `Hola {nombre} 👋 Este ${band} tenemos huecos libres en ${state.business.name}. ¿Te reservamos uno?`,
          }
        : { kind: "agenda", label: "Ver esa franja", date: quiet.date },
    });
  }
  const risk = reactivation(rows);
  if (risk.rows.length)
    result.push({
      id: "risk",
      title: `${risk.rows.length} clientes en riesgo o perdidos`,
      figure: `≈ ${money(risk.value)}`,
      text: "Llevan más de 60 días sin venir y no tienen próxima cita. Es lo que suelen gastar en una visita.",
      action: { kind: "segment", label: "Ver y reactivar", segment: "riesgo" },
    });
  if (data.missesValue)
    result.push({
      id: "misses",
      title: `Las ausencias te han costado ${money(data.missesValue)}`,
      figure: money(data.missesValue),
      text: `${data.misses} citas sin presentarse en el periodo. Un recordatorio 24 h antes ayuda a evitarlas.`,
      action: {
        kind: "reminder",
        label: "Activar recordatorio 24 h antes (simulado)",
      },
    });
  const service = data.serviceCounts[0];
  if (service?.count)
    result.push({
      id: "service",
      title: `${service.name}: el ${Math.round((service.count / data.count) * 100)} % de tus citas`,
      figure: `${service.count} citas`,
      text: "Es tu servicio más pedido en el periodo.",
      action: {
        kind: "agenda",
        label: "Ver estas citas",
        serviceId: service.id,
      },
    });
  return result.slice(0, 4);
}
