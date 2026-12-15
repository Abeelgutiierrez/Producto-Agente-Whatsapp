import { describe, expect, it, vi, afterEach } from "vitest";
import { Store } from "@/server/db";
import { createSeed } from "@/domain/seed";
import {
  availabilityView,
  businessInfo,
  cancelWhatsAppBooking,
  clientView,
  createWhatsAppBooking,
  logMessages,
  rescheduleWhatsAppBooking,
} from "@/domain/integration";
import {
  acknowledge,
  pendingOutbox,
  queueReminders,
  MESSAGE_STATUS,
} from "@/domain/outbox";
import { conversationAction, broadcast } from "@/domain/conversations";
import { createBooking, messageText } from "@/domain/operations";
import { availability } from "@/domain/availability";
import { dayKey, nextDay, timeLabel } from "@/domain/time";
import { checkApiKey } from "@/server/integration";
import { REFERENCE } from "./helpers";

const store = (integration = true, onOutbox?: (n: number) => void) =>
  new Store(":memory:", {
    clock: () => REFERENCE,
    initial: (d) => createSeed(d),
    integration,
    onOutbox,
  });
const PHONE = "34 600 111 222";
const tomorrow = nextDay(dayKey(REFERENCE.toISOString()), 1);
function firstSlot(s: Store, serviceId = "fisio", date = tomorrow) {
  return availability(s.read(), serviceId, date).slots[0];
}

describe("API de integración: información y disponibilidad", () => {
  it("describe el negocio con servicios, equipo, horario y normas", () => {
    const info = businessInfo(store().read());
    expect(info.servicios.map((s) => s.id)).toContain("fisio");
    expect(info.servicios[0].precioEuros).toBeGreaterThan(0);
    expect(info.horario).toHaveLength(7);
    expect(info.horario[0].dia).toBe("lunes");
    expect(info.horario.some((d) => d.abierto)).toBe(true);
    expect(info.normas.cancelarOCambiarHastaHorasAntes).toBe(24);
  });
  it("devuelve huecos por día con horas únicas", () => {
    const days = availabilityView(store().read(), {
      servicio: "fisio",
      desde: tomorrow,
      dias: "3",
    });
    expect(days).toHaveLength(3);
    expect(days[0].horas.length).toBeGreaterThan(0);
    expect(new Set(days[0].horas).size).toBe(days[0].horas.length);
    expect(() =>
      availabilityView(store().read(), { servicio: "no-existe" }),
    ).toThrow("No existe el servicio");
  });
});

describe("API de integración: citas por WhatsApp", () => {
  it("reserva con fecha + hora, sin profesional, y es idempotente", () => {
    const s = store();
    const slot = firstSlot(s);
    const body = {
      servicio: "fisio",
      fecha: tomorrow,
      hora: timeLabel(slot.start),
      nombre: "Lucía WhatsApp",
      telefono: PHONE,
    };
    const first = s.mutate((st) => createWhatsAppBooking(st, body));
    const again = s.mutate((st) => createWhatsAppBooking(st, body));
    expect(again.codigo).toBe(first.codigo);
    expect(first.codigo).toMatch(/^RS-/);
    expect(first.origen).toBe("WhatsApp");
    expect(first.inicio).toBe(slot.start);
    const view = clientView(s.read(), "600111222");
    expect(view.existe).toBe(true);
    expect(view.citasProximas.map((c) => c.codigo)).toContain(first.codigo);
    // Las reservas de WhatsApp no generan confirmación en la bandeja: ya la da el agente.
    expect(pendingOutbox(s.read())).toHaveLength(0);
  });
  it("una hora ocupada devuelve conflicto", () => {
    const s = store();
    expect(() =>
      s.mutate((st) =>
        createWhatsAppBooking(st, {
          servicio: "fisio",
          fecha: tomorrow,
          hora: "03:00",
          nombre: "Sin Hueco",
          telefono: PHONE,
        }),
      ),
    ).toThrow("no está libre");
  });
  it("cambia y cancela solo con el teléfono de la cita", () => {
    const s = store();
    const date = nextDay(tomorrow, 3);
    const slot = firstSlot(s, "fisio", date);
    const booking = s.mutate((st) =>
      createWhatsAppBooking(st, {
        servicio: "fisio",
        inicio: slot.start,
        nombre: "Pau Cambios",
        telefono: PHONE,
      }),
    );
    expect(() =>
      s.mutate((st) =>
        cancelWhatsAppBooking(st, booking.codigo, { telefono: "699999999" }),
      ),
    ).toThrow("No encontramos");
    const other = availability(s.read(), "fisio", nextDay(date, 1)).slots[2];
    const moved = s.mutate((st) =>
      rescheduleWhatsAppBooking(st, booking.codigo, {
        telefono: PHONE,
        inicio: other.start,
      }),
    );
    expect(moved.inicio).toBe(other.start);
    const cancelled = s.mutate((st) =>
      cancelWhatsAppBooking(st, booking.codigo, { telefono: PHONE }),
    );
    expect(cancelled.estado).toBe("cancelada");
  });
  it("respeta el plazo de cancelación", () => {
    const s = store();
    const today = dayKey(REFERENCE.toISOString());
    const slot = availability(s.read(), "fisio", today).slots.at(-1)!;
    const booking = s.mutate((st) =>
      createWhatsAppBooking(st, {
        servicio: "fisio",
        inicio: slot.start,
        nombre: "Hoy Mismo",
        telefono: PHONE,
      }),
    );
    expect(() =>
      s.mutate((st) =>
        cancelWhatsAppBooking(st, booking.codigo, { telefono: PHONE }),
      ),
    ).toThrow("Quedan menos de 24 horas");
  });
});

describe("API de integración: conversaciones", () => {
  it("registra mensajes, escala y enlaza la reserva a la misma conversación", () => {
    const s = store();
    const c1 = s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        nombre: "Marta Chat",
        mensajes: [
          { de: "cliente", texto: "Hola, ¿tenéis hueco mañana?" },
          { de: "agente", texto: "¡Claro! ¿Para qué servicio?" },
        ],
      }),
    );
    expect(c1.estado).toBe("consulta");
    expect(c1.atendidaPorPersona).toBe(false);
    const slot = firstSlot(s);
    s.mutate((st) =>
      createWhatsAppBooking(st, {
        servicio: "fisio",
        inicio: slot.start,
        nombre: "Marta Chat",
        telefono: PHONE,
        conversacion: [{ de: "cliente", texto: "Fisio a esa hora, gracias" }],
      }),
    );
    const state = s.read();
    const conv = state.conversations.find((c) => c.id === c1.id)!;
    expect(conv.status).toBe("reservada");
    expect(conv.bookingId).toBeTruthy();
    expect(conv.messages).toHaveLength(3);
    const escalated = s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        mensajes: [{ de: "cliente", texto: "Quiero hablar con alguien" }],
        escalar: true,
      }),
    );
    expect(escalated.id).toBe(c1.id);
    expect(escalated.estado).toBe("escalada");
  });
  it("si el negocio responde desde el panel, el agente debe callar y el mensaje sale por WhatsApp", () => {
    const s = store();
    const conv = s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        nombre: "Jordi Persona",
        mensajes: [{ de: "cliente", texto: "¿Aceptáis mutuas?" }],
        escalar: true,
      }),
    );
    s.mutate((st) =>
      conversationAction(st, {
        id: conv.id,
        op: "reply",
        text: "Sí, Adeslas y Sanitas.",
      }),
    );
    const again = s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        mensajes: [{ de: "cliente", texto: "¡Gracias!" }],
      }),
    );
    expect(again.atendidaPorPersona).toBe(true);
    const out = pendingOutbox(s.read());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      phone: "+34600111222",
      text: "Sí, Adeslas y Sanitas.",
      kind: "Respuesta del negocio",
      conversationId: conv.id,
    });
  });
});

describe("bandeja de salida", () => {
  it("sin integración los mensajes quedan como simulados y no hay cola", () => {
    const s = store(false);
    const clientId = s.read().clients[0].id;
    s.mutate((st) =>
      broadcast(st, {
        clientIds: [clientId],
        kind: "Oferta",
        text: "Hola {nombre}",
      }),
    );
    expect(pendingOutbox(s.read())).toHaveLength(0);
    expect(s.read().messages.at(-1)?.status).toBe(MESSAGE_STATUS.simulated);
  });
  it("una reserva web genera la confirmación y avisa a n8n", () => {
    const hook = vi.fn();
    const s = store(true, hook);
    const slot = firstSlot(s);
    s.mutate((st) =>
      createBooking(st, {
        ...slot,
        serviceId: "fisio",
        operationKey: "web-confirmacion",
        source: "web",
        client: { name: "Ana Web", phone: "600222333", privacyConsent: true },
      }),
    );
    const out = pendingOutbox(s.read());
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("Confirmación");
    expect(out[0].text).toContain("Ana");
    expect(hook).toHaveBeenCalledWith(1);
  });
  it("encola recordatorios una sola vez y registra el resultado del envío", () => {
    const s = store();
    const added = s.mutate((st) =>
      queueReminders(st, 24, (b) => messageText(st, b, "reminder")),
    );
    expect(added).toBeGreaterThan(0);
    expect(
      s.mutate((st) =>
        queueReminders(st, 24, (b) => messageText(st, b, "reminder")),
      ),
    ).toBe(0);
    const clientId = s.read().clients[0].id;
    s.mutate((st) =>
      broadcast(st, {
        clientIds: [clientId],
        kind: "Oferta",
        text: "Hola {nombre}",
      }),
    );
    const item = pendingOutbox(s.read(), 500).find((m) => m.kind === "Oferta")!;
    expect(s.read().messages.at(-1)?.status).toBe(MESSAGE_STATUS.queued);
    s.mutate((st) => acknowledge(st, item.id, { estado: "enviado" }));
    expect(s.read().messages.at(-1)?.status).toBe(MESSAGE_STATUS.sent);
    expect(pendingOutbox(s.read(), 500).some((m) => m.id === item.id)).toBe(
      false,
    );
  });
  it("los errores se reintentan hasta 3 veces", () => {
    const s = store();
    const clientId = s.read().clients[0].id;
    s.mutate((st) =>
      broadcast(st, { clientIds: [clientId], kind: "Oferta", text: "Hola" }),
    );
    const id = pendingOutbox(s.read())[0].id;
    for (let i = 0; i < 3; i++)
      s.mutate((st) =>
        acknowledge(st, id, { estado: "error", detalle: "timeout" }),
      );
    expect(pendingOutbox(s.read()).some((m) => m.id === id)).toBe(false);
  });
});

describe("clave de la API", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  it("acepta Bearer o X-API-Key y rechaza el resto", () => {
    process.env.INTEGRATION_API_KEY = "clave-n8n";
    expect(
      checkApiKey(new Headers({ authorization: "Bearer clave-n8n" })),
    ).toBe(true);
    expect(checkApiKey(new Headers({ "x-api-key": "clave-n8n" }))).toBe(true);
    expect(checkApiKey(new Headers({ authorization: "Bearer otra" }))).toBe(
      false,
    );
    expect(checkApiKey(new Headers())).toBe(false);
    delete process.env.INTEGRATION_API_KEY;
    expect(checkApiKey(new Headers({ authorization: "Bearer " }))).toBe(false);
  });
});
