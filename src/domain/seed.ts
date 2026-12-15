import type {
  Booking,
  Client,
  Conversation,
  ConversationMessage,
  ConversationStatus,
  Sector,
  State,
} from "./types";
import {
  business,
  services,
  professionals,
  assignments,
  schedules,
} from "./defaults";
import { SECTOR_PRESETS } from "./sectors";
import { isOutsideHours } from "./schedule";
import {
  atTime,
  dateLabel,
  dayKey,
  nextDay,
  plusMinutes,
  timeLabel,
  zoned,
  money,
} from "./time";

/**
 * Datos de ejemplo con historia. Todo es determinista y relativo a «hoy»:
 *
 * - 18 semanas de historial con tendencia al alza de citas e ingresos.
 * - El agente de WhatsApp reserva cada vez más: ≈ 20 % de las citas hace ocho
 *   semanas y ≈ 60 % la última; ≈ 35–40 % de sus reservas llegan fuera de
 *   horario (noches y domingos).
 * - Cada reserva del agente tiene su conversación, más consultas, cambios,
 *   cancelaciones y escaladas. Hoy hay una escalada sin resolver.
 * - Clientes nuevos, habituales, en riesgo (60–90 días) y perdidos (+90 días).
 * - Ausencias y cancelaciones; hoy, una cancelación ha liberado un hueco por la
 *   tarde y hay clientes en lista de espera para ese servicio.
 */
export const SEED_VERSION = 2;
const HISTORY_DAYS = 126;
const FUTURE_DAYS = 42;

const FIRST = [
  "Elena",
  "Pablo",
  "Lucía",
  "Daniel",
  "Carmen",
  "Hugo",
  "Isabel",
  "Javier",
  "Ana",
  "Marcos",
  "Nuria",
  "Sergio",
  "Clara",
  "Mario",
  "Silvia",
  "Gabriel",
  "Cristina",
  "Raúl",
  "Laia",
  "Oriol",
  "Marina",
  "Jordi",
  "Paula",
  "Àlex",
  "Teresa",
  "Víctor",
  "Irene",
  "Adrià",
  "Rosa",
  "Iván",
  "Montse",
  "Pol",
  "Eva",
  "Rubén",
  "Júlia",
  "Andrés",
  "Mireia",
  "Toni",
  "Sara",
  "Joan",
];
const LAST = [
  "Ríos",
  "Soler",
  "Vega",
  "Robles",
  "Valle",
  "Marín",
  "Luna",
  "Soto",
  "Beltrán",
  "Vidal",
  "Pardo",
  "Alba",
  "Montes",
  "Sierra",
  "Rey",
  "Vela",
  "Costa",
  "Puig",
  "Serra",
  "Font",
  "Casals",
  "Riera",
  "Prat",
  "Ferrer",
  "Molina",
  "Romero",
  "Navarro",
  "Gil",
  "Torres",
  "Mas",
  "Roca",
  "Sala",
];
// Grupos de clientes (índices).
const REGULARS = 46;
const AT_RISK = 8; // última visita hace 60–90 días
const LOST = 6; // última visita hace más de 90 días
const NEW = 10; // primera visita en los últimos dos meses
const CLIENTS = REGULARS + AT_RISK + LOST + NEW;
const isAtRisk = (i: number) => i >= REGULARS && i < REGULARS + AT_RISK;
const isLost = (i: number) =>
  i >= REGULARS + AT_RISK && i < REGULARS + AT_RISK + LOST;
const isNew = (i: number) => i >= REGULARS + AT_RISK + LOST;

/** Clientes ficticios para el botón «Usar datos de prueba» del chat. */
export const DEMO_CUSTOMERS = [
  "Laura Martín",
  "Jordi Puig",
  "Marta Soler",
  "Pau Ferrer",
  "Nuria Casas",
  "Sergi Vidal",
  "Elena Roca",
  "Marc Font",
];
export function demoCustomer() {
  const name =
    DEMO_CUSTOMERS[Math.floor(Math.random() * DEMO_CUSTOMERS.length)];
  const suffix = String(Math.floor(Math.random() * 90) + 10);
  return { name, phone: `600 000 0${suffix}` };
}

/** Generador pseudoaleatorio con semilla fija: mismos datos en cada sesión. */
function random(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSeed(
  reference = new Date(),
  sector: Sector = "clinica",
  name?: string,
): State {
  let today = dayKey(reference);
  if (zoned(atTime(today, "12:00")).getDay() === 0) today = nextDay(today, 1);
  const now = atTime(today, "10:00");
  const preset = SECTOR_PRESETS[sector];
  const state: State = {
    business: {
      ...structuredClone(business),
      name: name || business.name,
      tagline: preset.tagline,
    },
    meta: {
      id: "demo",
      now,
      revision: 1,
      sector,
      seedVersion: SEED_VERSION,
    },
    services: structuredClone(services).map((s) => ({
      ...s,
      ...preset.services[s.id as keyof typeof preset.services],
    })),
    professionals: structuredClone(professionals).map((p) => ({
      ...p,
      role: preset.roles[p.id as keyof typeof preset.roles] || p.role,
    })),
    assignments: structuredClone(assignments),
    schedules: structuredClone(schedules),
    blocks: [],
    clients: [],
    bookings: [],
    events: [],
    messages: [],
    operations: [],
    conversations: [],
    waitlist: [],
    outbox: [],
  };
  const rnd = random(20261130);
  const pick = <T>(list: T[]) => list[Math.floor(rnd() * list.length)];
  const weekday = (date: string) => zoned(atTime(date, "12:00")).getDay();
  const service = (id: string) => state.services.find((s) => s.id === id)!;
  const pro = (id: string) => state.professionals.find((p) => p.id === id)!;

  // Clientes.
  const firstVisit: number[] = [];
  for (let i = 0; i < CLIENTS; i++) {
    const first = FIRST[(i * 7) % FIRST.length];
    const last = LAST[(i * 5 + Math.floor(i / FIRST.length)) % LAST.length];
    const full = `${first} ${last}`;
    // Día (relativo a hoy) de su primera visita.
    firstVisit.push(
      isNew(i)
        ? -60 + (i - (CLIENTS - NEW)) * 6
        : -HISTORY_DAYS +
            Math.floor(rnd() * (isAtRisk(i) || isLost(i) ? 20 : 40)),
    );
    state.clients.push({
      id: `client-${i}`,
      name: full,
      phone: `+34000${String(100000 + i)}`,
      email: `${first
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()}${i}@example.invalid`,
      privacyConsent: true,
      communicationConsent: i % 4 !== 0,
      notes:
        i === 0
          ? "Prefiere citas a primera hora de la tarde. Viene desde hace dos años."
          : i % 9 === 0
            ? "Prefiere que contactemos por la mañana."
            : "",
      createdAt: atTime(nextDay(today, firstVisit[i] - 2), "10:00"),
    });
  }
  // Clientes que pueden tener una cita ese día (relativo a hoy).
  function clientFor(offset: number) {
    const roll = rnd();
    if (offset < 0) {
      if (roll < 0.07 && offset <= -62)
        return REGULARS + Math.floor(rnd() * AT_RISK);
      if (roll < 0.11 && offset < -95)
        return REGULARS + AT_RISK + Math.floor(rnd() * LOST);
    }
    if (roll > 0.9) {
      const fresh = Array.from(
        { length: NEW },
        (_, k) => CLIENTS - NEW + k,
      ).filter((i) => firstVisit[i] <= offset);
      if (fresh.length) return pick(fresh);
    }
    return Math.floor(rnd() * REGULARS);
  }

  // Reservas.
  let n = 0;
  const outsideSlots = ["21:12", "22:05", "22:47", "23:14", "07:20", "07:48"];
  const insideSlots = ["09:35", "11:02", "12:18", "16:40", "17:25", "18:51"];
  /** Cuándo se pidió la cita y por qué canal. */
  function origin(offset: number) {
    // Se piden con 1–14 días de antelación; las futuras, en las últimas dos semanas.
    const lead = 1 + Math.floor(rnd() * 14);
    let day = nextDay(
      today,
      offset - lead < 0 ? offset - lead : -1 - Math.floor(rnd() * 14),
    );
    // ≈ 20 % hace ocho semanas → ≈ 60 % la última; antes, el agente apenas se usaba.
    const daysAgo = Math.round(
      (Date.parse(atTime(today, "12:00")) - Date.parse(atTime(day, "12:00"))) /
        86400000,
    );
    const weeksAgo = Math.ceil(daysAgo / 7);
    const agentShare = weeksAgo <= 8 ? 0.2 + ((8 - weeksAgo) / 7) * 0.45 : 0.12;
    const agent = rnd() < agentShare;
    if (!agent) {
      if (weekday(day) === 0) day = nextDay(day, -1);
      return {
        source: pick<Booking["source"]>([
          "teléfono",
          "teléfono",
          "teléfono",
          "presencial",
          "web",
        ]),
        createdAt: atTime(day, pick(insideSlots.slice(0, 3))),
      };
    }
    const outside = rnd() < 0.36;
    if (outside && rnd() < 0.25) day = nextDay(day, -weekday(day)); // domingo
    if (!outside && weekday(day) === 0) day = nextDay(day, -1);
    const inside = weekday(day) === 6 ? insideSlots.slice(0, 3) : insideSlots;
    return {
      source: "WhatsApp" as Booking["source"],
      createdAt: atTime(day, pick(outside ? outsideSlots : inside)),
    };
  }
  function add(
    date: string,
    time: string,
    professionalId: string,
    clientIndex: number,
    status: Booking["status"],
    serviceId?: string,
    source?: Booking["source"],
    createdAt?: string,
  ) {
    const options = state.assignments.filter(
      (a) => a.professionalId === professionalId,
    );
    const s = service(serviceId || pick(options).serviceId);
    const start = atTime(date, time);
    const id = `seed-${++n}`;
    const offset = Math.round(
      (Date.parse(atTime(date, "12:00")) - Date.parse(atTime(today, "12:00"))) /
        86400000,
    );
    const made = source && createdAt ? { source, createdAt } : origin(offset);
    const booking: Booking = {
      id,
      code: `AR-${String(n).padStart(5, "0")}`,
      clientId: state.clients[clientIndex].id,
      serviceId: s.id,
      serviceName: s.name,
      professionalId,
      start,
      end: plusMinutes(start, s.duration),
      duration: s.duration,
      price: s.price,
      bufferMinutes: 10,
      status,
      source: made.source,
      customerNote: "",
      internalNote: "",
      createdAt: made.createdAt,
      version: 1,
    };
    state.bookings.push(booking);
    if (date >= today)
      state.events.push({
        id: `event-${id}`,
        bookingId: id,
        at: booking.createdAt,
        action: "Reserva creada",
        actor:
          booking.source === "WhatsApp" ? "Agente de WhatsApp" : "Recepción",
        before: "",
        after: status,
      });
    return booking;
  }
  const hoursFor = (date: string) =>
    weekday(date) === 6 ? [9, 10, 11, 12] : [9, 10, 11, 12, 13, 16, 17, 18, 19];
  for (let offset = -HISTORY_DAYS; offset < FUTURE_DAYS; offset++) {
    if (offset === 0) continue;
    const date = nextDay(today, offset);
    if (!weekday(date)) continue;
    // Más citas cada semana: ≈ 18 % de ocupación hace medio año, ≈ 46 % ahora.
    const density =
      offset < 0
        ? 0.22 + ((HISTORY_DAYS + offset) / HISTORY_DAYS) * 0.24
        : offset <= 14
          ? 0.34
          : 0.1;
    for (const p of state.professionals)
      for (const hour of hoursFor(date)) {
        if (rnd() >= density) continue;
        const roll = rnd();
        const status: Booking["status"] =
          offset < 0
            ? roll < 0.045
              ? "no presentada"
              : roll < 0.11
                ? "cancelada"
                : "atendida"
            : roll < 0.1
              ? "pendiente"
              : "confirmada";
        add(date, `${hour}:00`, p.id, clientFor(offset), status);
      }
  }
  // En riesgo: última visita hace 60–90 días y nada después.
  // Perdidos: más de 90 días. Nuevos: primera visita hace menos de 30 días.
  const lastDayAllowed = (i: number) =>
    isAtRisk(i) ? -62 : isLost(i) ? -96 : Infinity;
  state.bookings = state.bookings.filter((b) => {
    const i = Number(b.clientId.slice(7));
    const offset = Math.round(
      (Date.parse(b.start) - Date.parse(now)) / 86400000,
    );
    return offset <= lastDayAllowed(i) && offset >= firstVisit[i];
  });
  const free = (date: string, time: string, professionalId: string) =>
    !state.bookings.some(
      (b) =>
        b.professionalId === professionalId &&
        b.start === atTime(date, time) &&
        b.status !== "cancelada",
    );
  function ensureVisit(i: number, offset: number, serviceId?: string) {
    let date = nextDay(today, offset);
    if (!weekday(date)) date = nextDay(date, 1);
    for (const p of state.professionals)
      if (
        (!serviceId ||
          state.assignments.some(
            (a) => a.professionalId === p.id && a.serviceId === serviceId,
          )) &&
        free(date, "16:00", p.id)
      )
        return add(date, "16:00", p.id, i, "atendida", serviceId);
  }
  for (let i = REGULARS; i < CLIENTS - NEW; i++)
    ensureVisit(i, isAtRisk(i) ? -64 - (i - REGULARS) * 3 : -96 - (i % 5) * 4);
  for (let i = CLIENTS - NEW; i < CLIENTS; i++)
    if (!state.bookings.some((b) => b.clientId === `client-${i}`))
      ensureVisit(i, firstVisit[i]);

  // Hoy: pocas citas, fáciles de explicar una a una.
  const todayPlan: [string, string, number, Booking["status"], string?][] = [
    ["09:00", "laura", 0, "atendida", "osteo"],
    ["12:00", "laura", 3, "confirmada", "fisio"],
    ["10:00", "marta", 5, "confirmada", "masaje"],
    ["17:00", "marta", 7, "pendiente", "fisio"],
    // A las 9 no ha venido nadie a marcar: ausencia sin registrar.
    ["09:00", "carlos", 9, "confirmada", "podo"],
    ["11:00", "carlos", 11, "confirmada", "podo"],
  ];
  for (const [time, p, c, status, s] of todayPlan)
    add(
      today,
      time,
      p,
      c,
      status,
      s,
      "teléfono",
      atTime(nextDay(today, -3), "11:02"),
    );
  // Reservas del agente esta noche y esta mañana, antes de abrir.
  const nightBooking = add(
    today,
    "18:00",
    "carlos",
    13,
    "confirmada",
    "podo",
    "WhatsApp",
    atTime(today, "00:41"),
  );
  let tomorrow = nextDay(today, 1);
  if (!weekday(tomorrow)) tomorrow = nextDay(tomorrow, 1);
  const tomorrowHour =
    ["16:00", "17:00", "18:00", "19:00", "09:00", "10:00", "11:00"].find(
      (t) =>
        free(tomorrow, t, "laura") &&
        hoursFor(tomorrow).includes(Number(t.slice(0, 2))),
    ) || "12:00";
  state.bookings = state.bookings.filter(
    (b) =>
      !(
        b.professionalId === "laura" &&
        b.start === atTime(tomorrow, tomorrowHour)
      ),
  );
  const morningBooking = add(
    tomorrow,
    tomorrowHour,
    "laura",
    17,
    "confirmada",
    "fisio",
    "WhatsApp",
    atTime(today, "07:52"),
  );
  // Cancelación de hace 20 minutos: deja libre la tarde de Laura.
  const cancelled = add(
    today,
    "17:00",
    "laura",
    21,
    "cancelada",
    "fisio",
    "WhatsApp",
    atTime(nextDay(today, -4), "22:47"),
  );
  state.events.push({
    id: `cancel-${cancelled.id}`,
    bookingId: cancelled.id,
    at: plusMinutes(now, -20),
    action: "Cita cancelada · hueco liberado",
    actor: "Agente de WhatsApp",
    before: "confirmada",
    after: "cancelada",
  });

  // Vacaciones y bloqueos.
  const vacationDate = nextDay(today, 21);
  state.blocks.push({
    id: "vacation-marta",
    professionalId: "marta",
    start: atTime(vacationDate, "00:00"),
    end: atTime(nextDay(vacationDate, 3), "00:00"),
    reason: "Vacaciones",
  });
  let training = nextDay(today, 3);
  if (weekday(training) === 0 || weekday(training) === 6)
    training = nextDay(training, 2);
  state.blocks.push({
    id: "training-carlos",
    professionalId: "carlos",
    start: atTime(training, "16:00"),
    end: atTime(training, "20:00"),
    reason: "Formación",
  });
  state.bookings = state.bookings.filter(
    (b) =>
      !state.blocks.some(
        (block) =>
          (!block.professionalId ||
            block.professionalId === b.professionalId) &&
          b.start < block.end &&
          b.end > block.start,
      ),
  );
  state.bookings.sort((a, b) => a.start.localeCompare(b.start));
  state.events = state.events.filter((e) =>
    state.bookings.some((b) => b.id === e.bookingId),
  );
  // Los clientes existen desde su primera cita.
  for (const client of state.clients) {
    const first = state.bookings.find((b) => b.clientId === client.id);
    if (first && first.createdAt < client.createdAt)
      client.createdAt = first.createdAt;
  }

  // Conversaciones del agente.
  const first = (c: Client) => c.name.split(" ")[0];
  const when = (b: Booking) =>
    `el ${dateLabel(b.start, "EEEE d")} a las ${timeLabel(b.start)}`;
  function conversation(
    client: Client,
    startedAt: string,
    status: ConversationStatus,
    lines: [ConversationMessage["from"], string][],
    booking?: Booking,
    escalated = false,
  ) {
    const c: Conversation = {
      id: `conv-${state.conversations.length + 1}`,
      clientId: client.id,
      bookingId: booking?.id,
      status,
      startedAt,
      updatedAt: plusMinutes(startedAt, lines.length),
      outsideHours: isOutsideHours(state, startedAt),
      takenOver: false,
      escalated: escalated || undefined,
      messages: lines.map(([from, text], i) => ({
        from,
        text,
        at: plusMinutes(startedAt, i),
      })),
    };
    state.conversations.push(c);
    return c;
  }
  const asks = [
    (s: string) => `Hola, ¿tenéis hueco para ${s.toLowerCase()} esta semana?`,
    (s: string) => `Buenas, quería pedir cita para ${s.toLowerCase()}`,
    (s: string) =>
      `Hola! Me gustaría reservar ${s.toLowerCase()}, ¿cuándo podéis?`,
    (s: string) => `¿Me dais hora para ${s.toLowerCase()}? Mejor por la tarde`,
  ];
  for (const b of state.bookings) {
    if (b.source !== "WhatsApp" || b.createdAt > now) continue;
    const client = state.clients.find((c) => c.id === b.clientId)!;
    const p = pro(b.professionalId);
    const late = isOutsideHours(state, b.createdAt);
    const lines: [ConversationMessage["from"], string][] = [
      [
        "cliente",
        late && rnd() < 0.5
          ? `Perdón por la hora 🙈 ¿Me podéis dar cita para ${b.serviceName.toLowerCase()}?`
          : pick(asks)(b.serviceName),
      ],
      [
        "agente",
        `¡Hola ${first(client)}! Tengo hueco ${when(b)} con ${p.name}. Son ${b.duration} min y ${money(b.price)}. ¿Te lo reservo?`,
      ],
      [
        "cliente",
        pick(["Sí, perfecto", "Genial, sí", "Vale 👍", "Perfecto, gracias"]),
      ],
      [
        "agente",
        `¡Hecho! ✅ Tu cita queda confirmada ${when(b)}. Te recordaré un día antes.`,
      ],
    ];
    let status: ConversationStatus = "reservada";
    if (b.status === "cancelada") {
      status = "cancelacion";
      lines.push(
        ["cliente", `Al final no puedo ir ${when(b)}, ¿la podemos anular?`],
        [
          "agente",
          `Sin problema, ${first(client)}. Cita cancelada y el hueco queda libre para otra persona. ¿Quieres que te busque otro día?`,
        ],
        ["cliente", "Ahora no, ya os escribo. Gracias"],
      );
    } else if (rnd() < 0.12) {
      status = "cambio";
      lines.splice(
        2,
        2,
        ["cliente", "Uy, ese día no puedo. ¿Algo un día después?"],
        ["agente", `Claro. Te lo paso a ${when(b)}. ¿Te va bien?`],
        ["cliente", "Sí, mucho mejor"],
        ["agente", `Listo 🔁 Te queda ${when(b)}. ¡Hasta pronto!`],
      );
    }
    conversation(client, b.createdAt, status, lines, b);
  }
  // Consultas que el agente resuelve solo y escaladas ya resueltas.
  const questions: ((c: Client) => [ConversationMessage["from"], string][])[] =
    [
      () => {
        const s = pick(state.services);
        return [
          ["cliente", `¿Cuánto cuesta ${s.name.toLowerCase()}?`],
          [
            "agente",
            `${s.name} cuesta ${money(s.price)} y dura ${s.duration} minutos. ¿Quieres que te busque hueco?`,
          ],
          ["cliente", "De momento no, gracias!"],
        ];
      },
      () => [
        ["cliente", "¿Abrís los sábados?"],
        [
          "agente",
          "Sí 🙂 Los sábados abrimos de 9:00 a 13:00. Entre semana, de 9:00 a 14:00 y de 16:00 a 20:00.",
        ],
        ["cliente", "Perfecto"],
      ],
      () => [
        ["cliente", "¿Dónde estáis exactamente?"],
        [
          "agente",
          `Estamos en ${state.business.address}. ¿Te reservo una cita?`,
        ],
        ["cliente", "Gracias, ya os digo"],
      ],
      () => [
        ["cliente", "¿Se puede pagar con tarjeta?"],
        [
          "agente",
          "Sí, con tarjeta, Bizum o efectivo. ¿Te ayudo con algo más?",
        ],
        ["cliente", "No, gracias 😊"],
      ],
    ];
  const escalations: ((
    c: Client,
  ) => [ConversationMessage["from"], string][])[] = [
    (c) => [
      [
        "cliente",
        "Necesito la factura de mi última visita a nombre de mi empresa",
      ],
      [
        "agente",
        "Eso lo gestiona el equipo. Les paso tu mensaje y te escriben por aquí 🤝",
      ],
      ["negocio", `Hola ${first(c)}, te la enviamos hoy por correo. ¡Gracias!`],
      ["cliente", "Genial, gracias!"],
    ],
    (c) => [
      ["cliente", "¿Hacéis precio si venimos dos personas juntas?"],
      [
        "agente",
        "Eso lo decide el equipo 🙂 Les paso tu mensaje y te escriben por aquí.",
      ],
      [
        "negocio",
        `Hola ${first(c)}, sí: un 10 % para la segunda persona. ¿Os busco hora?`,
      ],
      ["cliente", "Perfecto, os escribo esta semana"],
    ],
  ];
  for (let offset = -HISTORY_DAYS + 2; offset < 0; offset += 3) {
    const date = nextDay(today, offset);
    if (!weekday(date)) continue;
    const client = state.clients[Math.floor(rnd() * REGULARS)];
    const escalation = rnd() < 0.25;
    const startedAt = atTime(
      date,
      pick(escalation ? insideSlots : [...outsideSlots, ...insideSlots]),
    );
    conversation(
      client,
      startedAt,
      escalation ? "resuelta" : "consulta",
      (escalation ? pick(escalations) : pick(questions))(client),
      undefined,
      escalation,
    );
  }
  // Hoy: dos reservas nocturnas, una consulta, la cancelación y una escalada.
  const find = (b: Booking) =>
    state.conversations.find((c) => c.bookingId === b.id);
  for (const b of [nightBooking, morningBooking]) {
    const c = find(b);
    if (c) c.startedAt = b.createdAt;
  }
  const cancelConversation = find(cancelled);
  if (cancelConversation) {
    cancelConversation.updatedAt = plusMinutes(now, -20);
    cancelConversation.messages
      .slice(4)
      .forEach((m, i) => (m.at = plusMinutes(now, -22 + i)));
  }
  const asker = state.clients[25];
  conversation(asker, atTime(today, "09:18"), "consulta", questions[1](asker));
  const waiting = state.clients[29];
  conversation(
    waiting,
    atTime(today, "09:46"),
    "escalada",
    [
      [
        "cliente",
        "Hola, quería pedir presupuesto para mí y para mi pareja juntos. ¿Podéis hacer algún precio?",
      ],
      [
        "agente",
        "Eso lo decide el equipo 🙂 Les paso tu mensaje y te escriben por aquí en cuanto puedan.",
      ],
      ["cliente", "Vale, gracias. Estoy pendiente"],
    ],
    undefined,
    true,
  );
  state.conversations.sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  // Lista de espera para el servicio del hueco liberado.
  state.waitlist = [
    {
      id: "wait-1",
      clientId: state.clients[31].id,
      serviceId: "fisio",
      createdAt: atTime(nextDay(today, -2), "18:20"),
    },
    {
      id: "wait-2",
      clientId: state.clients[34].id,
      serviceId: "fisio",
      createdAt: atTime(nextDay(today, -1), "22:05"),
    },
    {
      id: "wait-3",
      clientId: state.clients[38].id,
      serviceId: "podo",
      createdAt: atTime(nextDay(today, -5), "12:18"),
    },
  ];
  const pending = state.bookings.find(
    (b) => b.status === "pendiente" && dayKey(b.start) === today,
  );
  if (pending)
    state.messages.push({
      id: "waiting-demo",
      bookingId: pending.id,
      clientId: pending.clientId,
      at: plusMinutes(now, -180),
      kind: "Solicitud de confirmación",
      text: "Hola, ¿nos confirmas que podrás venir a tu cita?",
      status: "Simulado · sin respuesta",
    });
  return state;
}
