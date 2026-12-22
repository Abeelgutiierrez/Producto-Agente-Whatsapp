import { describe, expect, it } from "vitest";
import type { Conversation, OutboxItem, State } from "@/domain/types";
import {
  explainError,
  healthVerdict,
  needsReply,
  turns,
  waitLabel,
  whatsappHealth,
  whatsappNow,
} from "@/domain/whatsapp-health";

const NOW = "2026-12-18T12:00:00.000Z";
const at = (minutesAgo: number, seconds = 0) =>
  new Date(
    Date.parse(NOW) - minutesAgo * 60_000 + seconds * 1000,
  ).toISOString();

type Line = [Conversation["messages"][number]["from"], number, number?];
function conv(
  id: string,
  lines: Line[],
  extra: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    clientId: `cli-${id}`,
    status: "consulta",
    startedAt: at(lines[0][1], lines[0][2]),
    updatedAt: at(lines.at(-1)![1], lines.at(-1)![2]),
    outsideHours: false,
    takenOver: false,
    messages: lines.map(([from, ago, s]) => ({
      from,
      text: `${from} ${ago}`,
      at: at(ago, s),
    })),
    ...extra,
  };
}
function out(
  id: string,
  minutesAgo: number,
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  return {
    id,
    clientId: "c",
    phone: "+34600000000",
    name: "Cliente",
    text: "Hola",
    kind: "Confirmación",
    createdAt: at(minutesAgo),
    status: "enviado",
    attempts: 1,
    sentAt: at(minutesAgo, 30),
    ...extra,
  };
}
const state = (
  conversations: Conversation[],
  outbox: OutboxItem[] = [],
  whatsapp = true,
) =>
  ({
    meta: { now: NOW, whatsapp },
    clients: [],
    conversations,
    outbox,
  }) as unknown as State;
const today = NOW.slice(0, 10);

describe("salud de WhatsApp", () => {
  it("agrupa los mensajes seguidos del cliente en un turno con su respuesta", () => {
    const c = conv("1", [
      ["cliente", 30],
      ["cliente", 30, 20],
      ["agente", 29],
      ["cliente", 20],
      ["negocio", 18],
      ["cliente", 5],
    ]);
    expect(turns(c)).toEqual([
      { askedAt: at(30), repliedAt: at(29), by: "agente", text: "cliente 30" },
      { askedAt: at(20), repliedAt: at(18), by: "negocio", text: "cliente 20" },
      { askedAt: at(5), text: "cliente 5" },
    ]);
  });

  it("mide lo que tarda el agente (mediana y 9 de cada 10)", () => {
    const conversations = [10, 20, 30, 40, 50, 60, 70, 80, 90, 600].map(
      (seconds, i) =>
        conv(String(i), [
          ["cliente", 120],
          ["agente", 120, seconds],
        ]),
    );
    const { agent } = whatsappHealth(state(conversations), today, today);
    expect(agent.replies).toBe(10);
    expect(agent.medianSeconds).toBeCloseTo(50);
    expect(agent.p90Seconds).toBeCloseTo(90);
    expect(agent.answeredPct).toBe(100);
  });

  it("detecta clientes sin respuesta del agente, pero no los recientes ni los que esperan a una persona", () => {
    const s = state([
      conv("callado", [["cliente", 25]]),
      conv("reciente", [["cliente", 3]]),
      conv("escalada", [["cliente", 60]], { status: "escalada" }),
      conv("tomada", [["cliente", 40]], { takenOver: true }),
      conv("respondida", [
        ["cliente", 50],
        ["agente", 49],
      ]),
    ]);
    const now = whatsappNow(s);
    expect(now.unanswered.map((u) => u.conversationId)).toEqual(["callado"]);
    expect(now.unanswered[0].minutes).toBe(25);
    expect(now.waitingPerson.map((u) => u.conversationId)).toEqual([
      "escalada",
      "tomada",
    ]);
    const verdict = healthVerdict(now);
    expect(verdict.state).toBe("problema");
    expect(verdict.reasons[0]).toMatch(/1 cliente sin respuesta del agente/);
    const { agent } = whatsappHealth(s, today, today);
    // El de hace 3 min aún no cuenta como sin respuesta.
    expect(agent.unanswered).toBe(3);
  });

  it("detecta la bandeja de salida atascada y los errores de envío", () => {
    const outbox = [
      out("ok1", 60, { deliveredAt: at(59), readAt: at(50) }),
      out("ok2", 60, { deliveredAt: at(59) }),
      out("ok3", 60),
      out("atascado", 20, { status: "pendiente", sentAt: undefined }),
      out("nuevo", 2, { status: "pendiente", sentAt: undefined }),
      out("e1", 30, { status: "error", error: "Plantilla no aprobada" }),
      out("e2", 30, { status: "error", error: "Plantilla no aprobada" }),
      out("e3", 26 * 60, { status: "error", error: "Número no válido" }),
    ];
    const s = state([], outbox);
    const now = whatsappNow(s);
    expect(now.stuck).toBe(1);
    expect(now.recentErrors).toBe(2);
    const verdict = healthVerdict(now);
    expect(verdict.state).toBe("problema");
    expect(verdict.reasons).toContain(
      "1 mensaje lleva más de 15 min sin enviarse",
    );
    expect(verdict.reasons.join()).not.toMatch(/no se han podido/);
    const stats = whatsappHealth(s, today, today).outbox;
    expect(stats).toMatchObject({
      sent: 3,
      delivered: 2,
      read: 1,
      errors: 2,
      pending: 2,
      deliveredPct: 67,
      readPct: 33,
    });
    expect(stats.sendMinutes).toBeCloseTo(0.5);
    expect(stats.topErrors[0]).toEqual({
      reason: "Plantilla no aprobada",
      count: 2,
    });
    expect(verdict.focus).toBe("outbox");
  });

  it("pocos errores o alguien esperando a una persona es «atención»; sin nada raro, «ok»", () => {
    const answered = conv("r", [
      ["cliente", 50],
      ["agente", 49],
    ]);
    expect(
      healthVerdict(
        whatsappNow(state([answered], [out("e", 30, { status: "error" })])),
      ),
    ).toEqual({
      state: "atencion",
      reasons: ["1 mensaje no se ha podido enviar en las últimas 24 h"],
      focus: "outbox",
    });
    expect(
      healthVerdict(
        whatsappNow(
          state([conv("p", [["cliente", 30]], { status: "escalada" })]),
        ),
      ).state,
    ).toBe("atencion");
    expect(healthVerdict(whatsappNow(state([answered]))).state).toBe("ok");
    expect(healthVerdict(whatsappNow(state([]))).state).toBe("sin-datos");
  });

  it("resume las conversaciones del periodo: solas, con persona y con resultado", () => {
    const s = state([
      conv(
        "a",
        [
          ["cliente", 90],
          ["agente", 89],
        ],
        { status: "reservada" },
      ),
      conv(
        "b",
        [
          ["cliente", 80],
          ["agente", 79],
        ],
        { status: "resuelta" },
      ),
      conv(
        "c",
        [
          ["cliente", 70],
          ["agente", 69],
        ],
        {
          status: "resuelta",
          escalated: true,
        },
      ),
      conv(
        "d",
        [
          ["cliente", 60],
          ["agente", 59],
        ],
        {
          status: "cancelacion",
          outsideHours: true,
        },
      ),
      // Fuera del periodo: no cuenta.
      conv("e", [["cliente", 3 * 24 * 60]]),
    ]);
    const { conversations, daily } = whatsappHealth(s, today, today);
    expect(conversations).toMatchObject({
      total: 4,
      resolvedAlone: 3,
      resolvedAlonePct: 75,
      escalated: 1,
      withOutcome: 2,
      withOutcomePct: 50,
      outsideHours: 1,
    });
    expect(daily).toEqual([{ date: today, conversations: 4, errors: 0 }]);
  });

  it("las despedidas no piden respuesta; las preguntas sí", () => {
    for (const text of [
      "Perfecto",
      "Gracias, ya os digo",
      "De momento no, gracias!",
      "Ahora no, ya os escribo. Gracias",
      "Vale 👍",
      "👍",
      "🙏🙏",
      "Ok",
      "No, gracias 😊",
    ])
      expect(needsReply(text), text).toBe(false);
    for (const text of [
      "Hola, ¿tenéis hueco mañana?",
      "Vale, pero ¿a qué hora?",
      "Quiero cambiar mi cita del jueves",
      "Me duele mucho la espalda desde ayer",
    ])
      expect(needsReply(text), text).toBe(true);
  });

  it("no avisa de una despedida sin contestar ni de lo de hace más de 24 h", () => {
    const s = state([
      conv("gracias", [
        ["cliente", 60],
        ["agente", 59],
        ["cliente", 50],
      ]),
      conv("antigua", [["cliente", 30 * 60]]),
    ]);
    s.conversations[0].messages[2].text = "Perfecto, gracias!";
    const now = whatsappNow(s);
    expect(now.unanswered).toEqual([]);
    expect(healthVerdict(now).state).toBe("ok");
    const { agent } = whatsappHealth(s, "2026-12-17", today);
    // La antigua sí cuenta en el informe del periodo; la despedida no.
    expect(agent.unanswered).toBe(1);
    expect(agent.answeredPct).toBe(50);
  });

  it("explica los errores habituales de WhatsApp en lenguaje del negocio", () => {
    expect(
      explainError("(#132001) Template name does not exist in the translation"),
    ).toMatch(/plantilla no existe/);
    expect(
      explainError(
        "(#131047) Re-engagement message: More than 24 hours have passed",
      ),
    ).toMatch(/más de 24 h/);
    expect(
      explainError("Error validating access token: Session has expired"),
    ).toMatch(/token de acceso/);
    expect(explainError("(#131026) Message undeliverable")).toMatch(
      /no tiene WhatsApp/,
    );
    expect(explainError("Algo raro")).toBe("Algo raro");
    expect(explainError(undefined)).toBe("Sin detalle del error");
  });

  it("escribe las esperas de forma legible", () => {
    expect(waitLabel(null)).toBe("—");
    expect(waitLabel(0.2)).toBe("1 s");
    expect(waitLabel(42)).toBe("42 s");
    expect(waitLabel(150)).toBe("3 min");
    expect(waitLabel(3900)).toBe("1 h 5 min");
    expect(waitLabel(7200)).toBe("2 h");
  });
});
