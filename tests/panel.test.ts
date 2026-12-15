import { describe, it, expect } from "vitest";
import { createSeed } from "@/domain/seed";
import { createBooking } from "@/domain/operations";
import { availability } from "@/domain/availability";
import {
  broadcast,
  conversationAction,
  escalate,
  notifyWaitlist,
} from "@/domain/conversations";
import { isOutsideHours } from "@/domain/schedule";
import {
  agentImpact,
  businessReport,
  duration,
  freeIntervals,
  heatmap,
  periodRange,
  reactivation,
  recommendations,
  segments,
  trend,
} from "@/domain/insights";
import { MINUTES_PER_CALL } from "@/config/agent";
import { atTime, dayKey, nextDay } from "@/domain/time";

const seed = () => createSeed(new Date("2026-11-30T08:00:00Z"));
const chat = [
  { from: "cliente" as const, text: "Hola, quiero fisio" },
  { from: "agente" as const, text: "¡Claro! ¿Qué día te va bien?" },
];
function bookByChat(s: ReturnType<typeof seed>) {
  const slot = availability(s, "fisio", nextDay(dayKey(s.meta.now), 1))
    .slots[0];
  return createBooking(s, {
    serviceId: "fisio",
    ...slot,
    operationKey: `chat-${Math.random()}`,
    source: "WhatsApp",
    client: { name: "Bruno Chat", phone: "600000011", privacyConsent: true },
    transcript: chat,
  });
}

describe("conversaciones del agente", () => {
  it("reservar por el chat crea una conversación enlazada a la cita", () => {
    const s = seed();
    const booking = bookByChat(s);
    const c = s.conversations.find((x) => x.bookingId === booking.id)!;
    expect(c.status).toBe("reservada");
    expect(c.clientId).toBe(booking.clientId);
    expect(c.messages.map((m) => m.text).slice(0, 2)).toEqual(
      chat.map((m) => m.text),
    );
    expect(c.messages.at(-1)!.text).toContain(booking.code);
    expect(c.outsideHours).toBe(false);
  });
  it("«Hablar con una persona» crea una conversación escalada", () => {
    const s = seed();
    const c = escalate(s, {
      name: "Nora Prueba",
      phone: "600 000 099",
      transcript: [{ from: "cliente", text: "¿Puedo hablar con alguien?" }],
    });
    expect(c.status).toBe("escalada");
    expect(c.escalated).toBe(true);
    expect(s.clients.find((x) => x.id === c.clientId)?.name).toBe(
      "Nora Prueba",
    );
  });
  it("el negocio responde, devuelve al agente y marca como resuelta", () => {
    const s = seed();
    const open = s.conversations.find((c) => c.status === "escalada")!;
    conversationAction(s, { id: open.id, op: "takeover" });
    expect(open.takenOver).toBe(true);
    conversationAction(s, { id: open.id, op: "reply", text: "Hola, te llamo" });
    expect(open.messages.at(-1)).toMatchObject({ from: "negocio" });
    conversationAction(s, { id: open.id, op: "release" });
    expect(open.takenOver).toBe(false);
    conversationAction(s, { id: open.id, op: "resolve" });
    expect(open.status).toBe("resuelta");
  });
  it("calcula fuera de horario con los horarios del equipo", () => {
    const s = seed();
    const today = dayKey(s.meta.now);
    expect(isOutsideHours(s, atTime(today, "10:00"))).toBe(false);
    expect(isOutsideHours(s, atTime(today, "23:14"))).toBe(true);
    expect(isOutsideHours(s, atTime(today, "15:00"))).toBe(true);
  });
  it("simula avisos a la lista de espera y campañas", () => {
    const s = seed();
    const start = atTime(dayKey(s.meta.now), "17:00");
    const r = notifyWaitlist(s, { serviceId: "fisio", start });
    expect(r.sent).toBe(2);
    expect(s.waitlist.filter((w) => w.notifiedAt).length).toBe(2);
    const sent = broadcast(s, {
      clientIds: [s.clients[0].id, s.clients[1].id],
      kind: "Reactivación",
      text: "Hola {nombre}, hace tiempo que no te vemos",
    });
    expect(sent.sent).toBe(2);
    expect(s.messages.at(-1)!.text).toBe(
      `Hola ${s.clients[1].name.split(" ")[0]}, hace tiempo que no te vemos`,
    );
  });
});

describe("seed con historia", () => {
  const s = seed();
  const today = dayKey(s.meta.now);
  it("es determinista", () => {
    expect(JSON.stringify(seed())).toBe(JSON.stringify(s));
  });
  it("crece en citas y en reservas del agente semana a semana", () => {
    const week = (w: number) =>
      agentImpact(s, nextDay(today, -7 * w), nextDay(today, -7 * w + 6));
    const citas = (w: number) =>
      businessReport(s, nextDay(today, -7 * w), nextDay(today, -7 * w + 6))
        .current.count;
    expect(citas(1) + citas(2)).toBeGreaterThan(citas(7) + citas(8));
    expect(week(8).sharePct).toBeLessThan(35);
    expect(week(1).sharePct).toBeGreaterThan(50);
    const last8 = agentImpact(s, nextDay(today, -56), nextDay(today, -1));
    expect(last8.outsideHoursPct).toBeGreaterThanOrEqual(30);
    expect(last8.outsideHoursPct).toBeLessThanOrEqual(48);
  });
  it("tiene conversaciones de todos los estados y una escalada hoy", () => {
    expect(s.conversations.length).toBeGreaterThanOrEqual(30);
    for (const status of [
      "reservada",
      "cambio",
      "cancelacion",
      "consulta",
      "escalada",
      "resuelta",
    ])
      expect(
        s.conversations.some((c) => c.status === status),
        status,
      ).toBe(true);
    const open = s.conversations.filter((c) => c.status === "escalada");
    expect(open.length).toBe(1);
    expect(dayKey(open[0].startedAt)).toBe(today);
  });
  it("tiene clientes para reactivar, ausencias, lista de espera y un hueco liberado hoy", () => {
    const { counts, rows } = segments(s);
    expect(counts.riesgo + counts.perdidos).toBeGreaterThanOrEqual(10);
    expect(counts.riesgo + counts.perdidos).toBeLessThanOrEqual(15);
    expect(reactivation(rows).value).toBeGreaterThan(0);
    expect(s.bookings.some((b) => b.status === "no presentada")).toBe(true);
    expect(s.waitlist.length).toBeGreaterThanOrEqual(2);
    const cancelled = s.bookings.find(
      (b) => b.status === "cancelada" && dayKey(b.start) === today,
    )!;
    expect(cancelled).toBeTruthy();
    expect(
      freeIntervals(s, today, cancelled.professionalId, "14:00").some(
        (g) => g.start <= cancelled.start && g.end >= cancelled.end,
      ),
    ).toBe(true);
  });
  it("prepara los datos por sector", () => {
    const taller = createSeed(new Date("2026-11-30T08:00:00Z"), "taller");
    expect(taller.services.find((x) => x.id === "osteo")?.name).toBe("Pre-ITV");
    expect(taller.bookings.map((b) => b.start)).toEqual(
      s.bookings.map((b) => b.start),
    );
    expect(
      taller.conversations.some((c) =>
        c.messages.some((m) => m.text.includes("pre-itv")),
      ),
    ).toBe(true);
  });
});

describe("métricas del panel", () => {
  it("agentImpact cuenta conversaciones, reservas, € y tiempo ahorrado", () => {
    const s = seed();
    const today = dayKey(s.meta.now);
    const before = agentImpact(s, today, today);
    const booking = bookByChat(s);
    const after = agentImpact(s, today, today);
    expect(after.conversations).toBe(before.conversations + 1);
    expect(after.bookings).toBe(before.bookings + 1);
    expect(after.revenue).toBe(before.revenue + booking.price);
    expect(after.minutesSaved).toBe(after.callsSaved * MINUTES_PER_CALL);
    // La escalada de hoy no cuenta como llamada ahorrada.
    expect(after.callsSaved).toBe(after.conversations - 1);
    expect(after.previous).toBeTruthy();
    expect(duration(80)).toBe("1 h 20 min");
    expect(duration(12)).toBe("12 min");
  });
  it("compara con el periodo anterior solo si hay datos", () => {
    const s = seed();
    const today = dayKey(s.meta.now);
    const month = periodRange("month", 0, today);
    expect(month.to).toBe(today);
    const report = businessReport(s, month.from, month.to);
    expect(report.comparable).toBe(true);
    expect(report.change.count).not.toBeNull();
    const quarter = periodRange("quarter", 1, today);
    expect(businessReport(s, quarter.from, quarter.to).change.count).toBe(null);
  });
  it("segmenta clientes según sus visitas", () => {
    const s = seed();
    const { rows, counts } = segments(s);
    expect(counts.todos).toBe(s.clients.length);
    for (const r of rows) {
      if (r.segments.includes("riesgo"))
        expect(r.daysSince! >= 60 && r.daysSince! <= 90 && !r.upcoming).toBe(
          true,
        );
      if (r.segments.includes("perdidos"))
        expect(r.daysSince! > 90 && !r.upcoming).toBe(true);
      if (r.segments.includes("habituales"))
        expect(r.visits).toBeGreaterThanOrEqual(3);
    }
    expect(counts.top).toBe(
      Math.ceil(rows.filter((r) => r.spend > 0).length * 0.2),
    );
  });
  it("tendencia, mapa de calor y recomendaciones con acción", () => {
    const s = seed();
    const today = dayKey(s.meta.now);
    const { from, to } = periodRange("month", 0, today);
    const t = trend(s, from, to);
    expect(t.current.length).toBe(30);
    expect(t.previous.length).toBe(30);
    const q = periodRange("quarter", 0, today);
    expect(trend(s, q.from, q.to).bucket).toBe("week");
    const h = heatmap(s, from, to);
    expect(h.rows.length).toBe(6);
    expect(h.rows[0].cells.some((c) => (c.pct ?? 0) > 0)).toBe(true);
    const recs = recommendations(s, from, to);
    expect(recs.length).toBeGreaterThanOrEqual(3);
    expect(recs.every((r) => r.action.label && r.figure)).toBe(true);
    expect(recs.find((r) => r.id === "risk")?.action).toMatchObject({
      kind: "segment",
    });
  });
});

describe("agenda del negocio", () => {
  it("mueve una cita a un cuarto de hora libre y respeta los conflictos", async () => {
    const { changeBooking } = await import("@/domain/operations");
    const s = seed();
    const today = dayKey(s.meta.now);
    const b = s.bookings.find(
      (x) =>
        x.professionalId === "laura" &&
        dayKey(x.start) === today &&
        x.status === "confirmada",
    )!;
    // Laura tiene la tarde libre: se puede mover a las 16:15 (fuera del paso de 10 min).
    const moved = changeBooking(s, {
      id: b.id,
      version: b.version,
      start: atTime(today, "16:15"),
    });
    expect(moved.start).toBe(atTime(today, "16:15"));
    // Encima de otra cita, no.
    const other = s.bookings.find(
      (x) =>
        x.professionalId === "marta" &&
        dayKey(x.start) === today &&
        x.status !== "cancelada",
    )!;
    expect(() =>
      changeBooking(s, {
        id: moved.id,
        version: moved.version,
        professionalId: "marta",
        serviceId: "fisio",
        start: other.start,
      }),
    ).toThrow("no está disponible");
    // El cliente sigue limitado a los huecos que se le ofrecen.
    expect(() =>
      changeBooking(
        s,
        {
          id: moved.id,
          version: moved.version,
          start: atTime(nextDay(today, 7), "16:15"),
        },
        "Cliente",
      ),
    ).toThrow();
  });
});
