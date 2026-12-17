import { describe, expect, it } from "vitest";
import { Store } from "@/server/db";
import { createSeed } from "@/domain/seed";
import {
  ANONYMIZED_NAME,
  anonymizeClient,
  applyRetention,
  clientData,
  expiredConversations,
  retentionMonths,
} from "@/domain/privacy";
import { createWhatsAppBooking, logMessages } from "@/domain/integration";
import {
  acknowledge,
  deliveryStatus,
  MESSAGE_STATUS,
  pendingOutbox,
} from "@/domain/outbox";
import { broadcast } from "@/domain/conversations";
import { updateClient } from "@/domain/operations";
import { availability } from "@/domain/availability";
import { dayKey, nextDay } from "@/domain/time";
import type { State } from "@/domain/types";
import { REFERENCE } from "./helpers";

const store = (integration = true) =>
  new Store(":memory:", {
    clock: () => REFERENCE,
    initial: (d) => createSeed(d),
    integration,
  });
const PHONE = "34 600 999 888";
const tomorrow = nextDay(dayKey(REFERENCE.toISOString()), 1);
const waMessages = (s: Store) =>
  s
    .read()
    .conversations.flatMap((c) => c.messages)
    .filter((m) => m.waId);

describe("WhatsApp: mensajes duplicados", () => {
  it("no guarda dos veces un mensaje que n8n reenvía con el mismo id", () => {
    const s = store();
    const body = {
      telefono: PHONE,
      nombre: "Lucía Reintento",
      mensajes: [
        { de: "cliente", texto: "Hola", id: "wamid.A1" },
        { de: "agente", texto: "¡Hola! ¿En qué te ayudo?", id: "wamid.A2" },
      ],
    };
    const first = s.mutate((st) => logMessages(st, body));
    expect(first).toMatchObject({ nuevos: 2, duplicados: 0 });
    const again = s.mutate((st) => logMessages(st, body));
    expect(again).toMatchObject({ id: first.id, nuevos: 0, duplicados: 2 });
    const mixed = s.mutate((st) =>
      logMessages(st, {
        ...body,
        mensajes: [
          { de: "cliente", texto: "Hola", id: "wamid.A1" },
          { de: "cliente", texto: "¿Mañana?", id: "wamid.A3" },
          { de: "cliente", texto: "¿Mañana?", id: "wamid.A3" },
        ],
      }),
    );
    expect(mixed).toMatchObject({ nuevos: 1, duplicados: 2 });
    expect(waMessages(s).map((m) => m.waId)).toEqual([
      "wamid.A1",
      "wamid.A2",
      "wamid.A3",
    ]);
  });

  it("la base de datos rechaza un id de WhatsApp repetido", () => {
    const s = store();
    s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        mensajes: [{ de: "cliente", texto: "Hola", id: "wamid.B1" }],
      }),
    );
    expect(() =>
      s.mutate((st) => {
        const other = st.conversations.find(
          (c) => !c.messages.some((m) => m.waId),
        )!;
        other.messages.push({
          from: "cliente",
          text: "Copia",
          at: st.meta.now,
          waId: "wamid.B1",
        });
      }),
    ).toThrow(/UNIQUE/);
  });

  it("la conversación de una reserva tampoco duplica lo ya registrado", () => {
    const s = store();
    s.mutate((st) =>
      logMessages(st, {
        telefono: PHONE,
        nombre: "Lucía Reserva",
        mensajes: [{ de: "cliente", texto: "Quiero fisio", id: "wamid.C1" }],
      }),
    );
    const slot = availability(s.read(), "fisio", tomorrow).slots[0];
    s.mutate((st) =>
      createWhatsAppBooking(st, {
        servicio: "fisio",
        inicio: slot.start,
        nombre: "Lucía Reserva",
        telefono: PHONE,
        conversacion: [
          { de: "cliente", texto: "Quiero fisio", id: "wamid.C1" },
          { de: "agente", texto: "Reservado", id: "wamid.C2" },
        ],
      }),
    );
    expect(waMessages(s).map((m) => m.waId)).toEqual(["wamid.C1", "wamid.C2"]);
  });
});

describe("WhatsApp: estado de entrega", () => {
  function sentItem(s: Store) {
    const clientId = s.read().clients[0].id;
    s.mutate((st) =>
      broadcast(st, { clientIds: [clientId], kind: "Oferta", text: "Hola" }),
    );
    const item = pendingOutbox(s.read(), 500).find((m) => m.kind === "Oferta")!;
    s.mutate((st) =>
      acknowledge(st, item.id, { estado: "enviado", whatsappId: "wamid.S1" }),
    );
    return item.id;
  }
  const status = (s: Store) => s.read().messages.at(-1)?.status;

  it("guarda entregado y leído sin retroceder si llegan desordenados", () => {
    const s = store();
    const id = sentItem(s);
    expect(status(s)).toBe(MESSAGE_STATUS.sent);
    s.mutate((st) =>
      deliveryStatus(st, { whatsappId: "wamid.S1", estado: "entregado" }),
    );
    expect(status(s)).toBe(MESSAGE_STATUS.delivered);
    s.mutate((st) =>
      deliveryStatus(st, { whatsappId: "wamid.S1", estado: "leido" }),
    );
    s.mutate((st) =>
      deliveryStatus(st, { whatsappId: "wamid.S1", estado: "entregado" }),
    );
    expect(status(s)).toBe(MESSAGE_STATUS.read);
    const item = s.read().outbox.find((m) => m.id === id)!;
    expect(item).toMatchObject({ waId: "wamid.S1", status: "enviado" });
    expect(item.deliveredAt).toBeTruthy();
    expect(item.readAt).toBeTruthy();
  });

  it("marca el error que notifica WhatsApp y rechaza ids desconocidos", () => {
    const s = store();
    sentItem(s);
    s.mutate((st) =>
      deliveryStatus(st, {
        whatsappId: "wamid.S1",
        estado: "error",
        detalle: "Número no válido",
      }),
    );
    expect(status(s)).toBe(`${MESSAGE_STATUS.failed}: Número no válido`);
    expect(() =>
      s.mutate((st) =>
        deliveryStatus(st, { whatsappId: "wamid.X", estado: "leido" }),
      ),
    ).toThrow(/ningún mensaje/);
  });
});

describe("RGPD: acceso y supresión", () => {
  function clientWithHistory(s: Store) {
    const state = s.read();
    const now = Date.parse(state.meta.now);
    return state.clients.find(
      (c) =>
        state.bookings.some(
          (b) => b.clientId === c.id && Date.parse(b.end) < now,
        ) &&
        !state.bookings.some(
          (b) =>
            b.clientId === c.id &&
            ["pendiente", "confirmada"].includes(b.status) &&
            Date.parse(b.end) > now,
        ),
    )!;
  }

  it("entrega todos los datos guardados de un cliente", () => {
    const s = store();
    const client = clientWithHistory(s);
    const data = clientData(s.read(), client.id);
    expect(data.cliente.telefono).toBe(client.phone);
    expect(data.citas.length).toBeGreaterThan(0);
    expect(data.citas[0].historial).toBeInstanceOf(Array);
  });

  it("anonimiza datos personales y conserva las citas para los informes", () => {
    const s = store();
    const client = clientWithHistory(s);
    const before = s.read();
    const bookings = before.bookings.filter((b) => b.clientId === client.id);
    const revenue = (st: State) =>
      st.bookings.reduce((sum, b) => sum + b.price, 0);
    s.mutate((st) =>
      logMessages(st, {
        telefono: client.phone,
        mensajes: [{ de: "cliente", texto: "Borrad mis datos", id: "wamid.R" }],
      }),
    );
    const result = s.mutate((st) =>
      anonymizeClient(st, { id: client.id, confirmation: "ANONIMIZAR" }),
    );
    expect(result.borrado.conversaciones).toBeGreaterThan(0);
    const after = s.read();
    const anon = after.clients.find((c) => c.id === client.id)!;
    expect(anon).toMatchObject({
      name: ANONYMIZED_NAME,
      phone: "",
      email: "",
      notes: "",
      communicationConsent: false,
    });
    expect(anon.anonymizedAt).toBe(after.meta.now);
    expect(after.bookings.filter((b) => b.clientId === client.id)).toHaveLength(
      bookings.length,
    );
    expect(revenue(after)).toBe(revenue(before));
    expect(after.conversations.some((c) => c.clientId === client.id)).toBe(
      false,
    );
    expect(after.messages.some((m) => m.clientId === client.id)).toBe(false);
    expect(after.outbox.some((m) => m.clientId === client.id)).toBe(false);
    expect(JSON.stringify(after)).not.toContain(client.phone);
    // Ya no se le pueden enviar mensajes ni editar su ficha.
    s.mutate((st) =>
      broadcast(st, { clientIds: [client.id], kind: "Oferta", text: "Hola" }),
    );
    expect(s.read().outbox.some((m) => m.clientId === client.id)).toBe(false);
    expect(() =>
      s.mutate((st) =>
        updateClient(st, {
          id: client.id,
          name: "Otra vez",
          phone: "600111222",
          email: "",
          notes: "",
          communicationConsent: true,
        }),
      ),
    ).toThrow(/anonimizado/);
    expect(() =>
      s.mutate((st) =>
        anonymizeClient(st, { id: client.id, confirmation: "ANONIMIZAR" }),
      ),
    ).toThrow(/ya está anonimizado/);
  });

  it("exige confirmación y no anonimiza a quien tiene citas pendientes", () => {
    const s = store();
    const state = s.read();
    const now = Date.parse(state.meta.now);
    const upcoming = state.bookings.find(
      (b) => b.status === "confirmada" && Date.parse(b.end) > now,
    )!;
    expect(() =>
      s.mutate((st) =>
        anonymizeClient(st, { id: upcoming.clientId, confirmation: "si" }),
      ),
    ).toThrow(/ANONIMIZAR/);
    expect(() =>
      s.mutate((st) =>
        anonymizeClient(st, {
          id: upcoming.clientId,
          confirmation: "ANONIMIZAR",
        }),
      ),
    ).toThrow(/citas pendientes/);
  });
});

describe("RGPD: conservación de conversaciones", () => {
  it("borra las conversaciones inactivas más antiguas que el plazo", () => {
    const s = store();
    const state = s.read();
    const old = state.conversations.filter((c) => c.status !== "escalada")[0];
    const escalated = state.conversations.find((c) => c.status === "escalada");
    s.mutate((st) => {
      for (const c of st.conversations)
        if (c.id === old.id || c.id === escalated?.id)
          c.updatedAt = "2023-01-01T10:00:00.000Z";
    });
    expect(expiredConversations(s.read(), 24).map((c) => c.id)).toEqual([
      old.id,
    ]);
    expect(s.mutate((st) => applyRetention(st, 0))).toBe(0);
    expect(s.mutate((st) => applyRetention(st, 24))).toBe(1);
    const after = s.read();
    expect(after.conversations.some((c) => c.id === old.id)).toBe(false);
    if (escalated)
      expect(after.conversations.some((c) => c.id === escalated.id)).toBe(true);
    expect(after.bookings).toHaveLength(state.bookings.length);
  });

  it("lee el plazo de CONVERSATION_RETENTION_MONTHS (24 por defecto)", () => {
    expect(retentionMonths(undefined)).toBe(24);
    expect(retentionMonths("")).toBe(24);
    expect(retentionMonths("6")).toBe(6);
    expect(retentionMonths("0")).toBe(0);
    expect(retentionMonths("abc")).toBe(24);
  });
});
