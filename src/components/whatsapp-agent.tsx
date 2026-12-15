"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCheck, EllipsisVertical, SendHorizontal } from "lucide-react";
import type {
  AvailabilityDay,
  PublicBooking,
  PublicConfig,
  Service,
  Slot,
} from "@/domain/types";
import { dateLabel, dayKey, money, nextDay, timeLabel } from "@/domain/time";
import { api, uid } from "@/lib/http";
import { SectorIcon } from "./sector-icon";

// Asistente de reservas: conversación guiada y determinista (sin IA externa).
// Usa las mismas API públicas que el formulario de reserva, así que la cita
// aparece en el panel del negocio al momento, marcada como reservada por el agente.

type Step =
  | "menu"
  | "service"
  | "day"
  | "time"
  | "name"
  | "phone"
  | "review"
  | "handoff-name"
  | "handoff-phone"
  | "sending"
  | "done";
type Reply = { label: string; value: string };
type Msg = { id: number; from: "bot" | "user"; text: string; time: string };
type Draft = {
  service?: Service;
  day?: AvailabilityDay;
  slot?: Slot;
  name?: string;
  phone?: string;
};
/** Progreso de la guía: 0 = aún no ha empezado, 1 = reservando, 2 = reservada. */
export type AgentProgress = 0 | 1 | 2;

const norm = (s: string) =>
  s.toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const words = (s: string) =>
  norm(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const yes = (s: string) =>
  /^(si|vale|ok|okay|claro|acepto|de acuerdo|confirmo|confirmar|perfecto|correcto|adelante)\b/.test(
    norm(s),
  );
const weekdays = [
  "domingo",
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
];
const TYPING_MS = 650;

export function WhatsAppAgent({
  config,
  onManage,
  onContact,
  onForm,
  onBooked,
  onProgress,
}: {
  config: PublicConfig;
  onManage: () => void;
  onContact: () => void;
  onForm: () => void;
  onBooked: (booking: PublicBooking) => void;
  onProgress?: (progress: AgentProgress) => void;
}) {
  const business = config.business;
  const today = dayKey(config.meta.now);
  const clock = () =>
    new Intl.DateTimeFormat("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Madrid",
    }).format(new Date());
  const menu: Reply[] = [
    { label: "Reservar cita", value: "reservar" },
    { label: "Consultar o gestionar mi cita", value: "gestionar" },
    { label: "Hablar con una persona", value: "humano" },
  ];
  const [messages, setMessages] = useState<Msg[]>([
    {
      id: 0,
      from: "bot",
      time: clock(),
      text: `Hola 👋 Soy el asistente de ${business.name}.\n\nTe ayudo a reservar tu cita aquí mismo, en un minuto. ¿Qué necesitas?`,
    },
  ]);
  const [step, setStep] = useState<Step>("menu");
  const [replies, setReplies] = useState<Reply[]>(menu);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [days, setDays] = useState<AvailabilityDay[]>([]);
  const [dayPage, setDayPage] = useState(0);
  const [, setBooking] = useState<PublicBooking | null>(null);
  const [operationKey, setOperationKey] = useState(uid);
  const [menuOpen, setMenuOpen] = useState(false);
  const started = useRef(false);
  // Copia de la conversación para mandarla al servidor con la operación.
  const log = useRef<Msg[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const counter = useRef(1);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, replies]);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  function push(from: Msg["from"], body: string) {
    const msg = { id: counter.current++, from, text: body, time: clock() };
    log.current.push(msg);
    setMessages((m) => [...m, msg]);
  }
  const transcript = (extra: Msg[] = []) =>
    [...messages.slice(0, 1), ...log.current, ...extra]
      .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i)
      .map((m) => ({
        from: m.from === "user" ? ("cliente" as const) : ("agente" as const),
        text: m.text,
      }));
  // «Hablar con una persona»: el negocio recibe la conversación para responder.
  function escalate(text: string, who: { name: string; phone: string }) {
    api("conversations", {
      ...who,
      transcript: transcript([{ id: -1, from: "bot", text, time: "" }]),
    }).catch(() => {});
    log.current = [];
  }
  // El asistente "escribe" cada mensaje con una pequeña pausa.
  function say(lines: string[], next: Step, options: Reply[] = []) {
    setTyping(true);
    setReplies([]);
    lines.forEach((line, i) => {
      timers.current.push(
        setTimeout(
          () => {
            push("bot", line);
            if (i === lines.length - 1) {
              setTyping(false);
              setStep(next);
              setReplies(options);
            }
          },
          TYPING_MS * (i + 1),
        ),
      );
    });
  }

  const serviceReplies = (): Reply[] =>
    config.services
      .filter((s) => s.active)
      .map((s) => ({
        label: `${s.name} · ${money(s.price)}`,
        value: s.id,
      }));
  function dayName(date: string) {
    if (date === today) return `Hoy, ${dateLabel(date, "EEEE d")}`;
    if (date === nextDay(today, 1))
      return `Mañana, ${dateLabel(date, "EEEE d")}`;
    return dateLabel(date, "EEEE d 'de' MMMM");
  }
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  function dayReplies(all: AvailabilityDay[], page: number): Reply[] {
    const open = all.filter((d) => d.slots.length);
    const shown = open.slice(page * 4, page * 4 + 4).map((d) => ({
      label: capital(dayName(d.date)),
      value: d.date,
    }));
    return open.length > (page + 1) * 4
      ? [...shown, { label: "Ver otros días", value: "mas-dias" }]
      : shown;
  }
  function uniqueSlots(day: AvailabilityDay) {
    return day.slots.filter(
      (s, i, all) => all.findIndex((o) => o.start === s.start) === i,
    );
  }
  function timeReplies(day: AvailabilityDay, filter?: "am" | "pm"): Reply[] {
    const slots = uniqueSlots(day);
    const am = slots.filter((s) => Number(timeLabel(s.start).slice(0, 2)) < 14);
    const pm = slots.filter(
      (s) => Number(timeLabel(s.start).slice(0, 2)) >= 14,
    );
    const pick =
      filter === "am"
        ? am.slice(0, 10)
        : filter === "pm"
          ? pm.slice(0, 10)
          : [...am.slice(0, 5), ...pm.slice(0, 5)];
    return [
      ...pick.map((s) => ({ label: timeLabel(s.start), value: s.start })),
      { label: "Otro día", value: "otro-dia" },
    ];
  }
  function professional(id: string) {
    return config.professionals.find((p) => p.id === id)?.name || "el equipo";
  }

  async function chooseService(service: Service) {
    const next = { ...draft, service, day: undefined, slot: undefined };
    setDraft(next);
    setTyping(true);
    setReplies([]);
    try {
      const q = new URLSearchParams({
        serviceId: service.id,
        from: today,
        days: "21",
      });
      const data = await api<AvailabilityDay[]>(`availability?${q}`);
      setDays(data);
      setDayPage(0);
      const open = data.filter((d) => d.slots.length);
      if (!open.length) {
        say(
          [
            `Ahora mismo no me quedan huecos de ${service.name} en las próximas semanas 😕`,
            "¿Quieres probar con otro servicio o prefieres que te atienda alguien del equipo?",
          ],
          "service",
          [
            ...serviceReplies(),
            { label: "Hablar con una persona", value: "humano" },
          ],
        );
        return;
      }
      say(
        [
          `Genial, ${service.name} 🙌\nSon ${service.duration} minutos y cuesta ${money(service.price)} (se paga allí mismo).`,
          "¿Qué día te viene bien? Estos son los primeros con hueco:",
        ],
        "day",
        dayReplies(data, 0),
      );
    } catch (e) {
      say(
        [
          `Uy, no he podido consultar la agenda: ${(e as Error).message}`,
          "¿Lo intentamos otra vez?",
        ],
        "service",
        serviceReplies(),
      );
    }
  }
  function chooseDay(day: AvailabilityDay) {
    setDraft((d) => ({ ...d, day, slot: undefined }));
    say(
      [
        `${capital(dayName(day.date))}, perfecto. Tengo estas horas libres (hora de Madrid). ¿Cuál prefieres?`,
      ],
      "time",
      timeReplies(day),
    );
  }
  function chooseSlot(slot: Slot) {
    setDraft((d) => ({ ...d, slot }));
    say(
      [
        `Te reservo las ${timeLabel(slot.start)} con ${professional(slot.professionalId)} ✨`,
        "Para guardar la cita necesito un par de datos. ¿Cómo te llamas? (nombre y apellido)",
      ],
      "name",
    );
  }
  // «Hablar con una persona»: pedimos nombre y teléfono para que el equipo contacte.
  function askHandoff() {
    if (draft.name && draft.phone) {
      handoff({ name: draft.name, phone: draft.phone });
      return;
    }
    say(
      [
        `Te paso con el equipo de ${business.name} 🤝 Para que puedan contactarte, ¿cómo te llamas?`,
      ],
      "handoff-name",
    );
  }
  function handoff(who: { name: string; phone: string }) {
    const text = `Gracias, ${who.name.split(" ")[0]}. He avisado al equipo de ${business.name}: te contactarán al ${who.phone} en cuanto puedan. Mientras, aquí tienes nuestros datos.`;
    escalate(text, who);
    say([text], "menu", menu);
    timers.current.push(setTimeout(onContact, TYPING_MS + 300));
  }
  function review(d: Draft) {
    if (!d.service || !d.slot || !d.day) return;
    say(
      [
        `Repasamos tu cita 📋\n\n• ${d.service.name}\n• ${capital(dateLabel(d.slot.start))} a las ${timeLabel(d.slot.start)}\n• Con ${professional(d.slot.professionalId)}\n• ${d.service.duration} min · ${money(d.service.price)}\n• A nombre de ${d.name} (${d.phone})\n\nPuedes cambiarla o cancelarla hasta ${business.cancellationHours} h antes. Al confirmar aceptas que ${business.name} use tu nombre y teléfono solo para gestionar la cita. ¿La confirmo?`,
      ],
      "review",
      [
        { label: "Sí, confirmar", value: "confirmar" },
        { label: "Cambiar algo", value: "cambiar" },
      ],
    );
  }
  async function submit(d: Draft) {
    if (!d.service || !d.slot || !d.name || !d.phone) return;
    setStep("sending");
    setReplies([]);
    setTyping(true);
    try {
      const result = await api<PublicBooking>("bookings", {
        serviceId: d.service.id,
        professionalId: d.slot.professionalId,
        start: d.slot.start,
        operationKey,
        client: {
          name: d.name,
          phone: d.phone,
          email: "",
          privacyConsent: true,
          communicationConsent: false,
        },
        customerNote: "",
        source: "WhatsApp",
        transcript: transcript(),
      });
      log.current = [];
      setBooking(result);
      onProgress?.(2);
      onBooked(result);
      say(
        [
          `¡Hecho, ${d.name.split(" ")[0]}! ✅ Tu cita está confirmada.\n\nLocalizador: ${result.code}\n${capital(dateLabel(result.start))} · ${timeLabel(result.start)}\n${result.serviceName} con ${result.professionalName}`,
          `Te escribiremos un recordatorio 24 h antes. Para cambiarla, escríbeme "gestionar mi cita" con tu localizador.\n\n📍 ${business.address}`,
        ],
        "done",
        [
          { label: "Hacer otra reserva", value: "otra" },
          { label: "Consultar o gestionar mi cita", value: "gestionar" },
        ],
      );
    } catch (e) {
      const message = (e as Error).message;
      setOperationKey(uid());
      if (/hueco|hora no está/.test(message) && d.service) {
        push(
          "bot",
          "Vaya, esa hora se acaba de ocupar 😅 Te enseño lo que queda libre.",
        );
        chooseService(d.service);
      } else
        say(
          [
            `No he podido guardar la cita: ${message}`,
            "¿Lo intentamos de nuevo?",
          ],
          "review",
          [
            { label: "Sí, confirmar", value: "confirmar" },
            { label: "Cambiar algo", value: "cambiar" },
          ],
        );
    }
  }

  function markStarted() {
    if (started.current) return;
    started.current = true;
    onProgress?.(1);
  }
  function startBooking() {
    say(["¡Claro! ¿Qué servicio necesitas?"], "service", serviceReplies());
  }
  function matchService(input: string) {
    const typed = words(input).filter((w) => w.length >= 4);
    return config.services
      .filter((s) => s.active)
      .find((s) =>
        words(s.name).some((w) =>
          typed.some((t) => w.startsWith(t) || t.startsWith(w.slice(0, 5))),
        ),
      );
  }
  function matchDay(input: string) {
    const t = norm(input);
    const open = days.filter((d) => d.slots.length);
    if (/\bhoy\b/.test(t)) return days.find((d) => d.date === today);
    if (/pasado manana/.test(t))
      return days.find((d) => d.date === nextDay(today, 2));
    if (/\bmanana\b/.test(t))
      return days.find((d) => d.date === nextDay(today, 1));
    const wd = weekdays.findIndex((w) => t.includes(w));
    if (wd >= 0)
      return open.find(
        (d) => new Date(`${d.date}T12:00:00Z`).getUTCDay() === wd,
      );
    const num = t.match(/\b(\d{1,2})\b/);
    if (num)
      return days.find((d) => Number(d.date.slice(8)) === Number(num[1]));
    if (/primer|cuanto antes|lo antes|cualquier/.test(t)) return open[0];
    return undefined;
  }
  function matchSlot(input: string, day: AvailabilityDay) {
    const t = norm(input);
    const slots = uniqueSlots(day);
    if (/primer|cuanto antes|cualquier|lo antes/.test(t)) return slots[0];
    const m = t.match(/(\d{1,2})(?:[:.h ]+(\d{2}))?/);
    if (!m) return undefined;
    let h = Number(m[1]);
    if (h < 8 && /tarde/.test(t)) h += 12;
    if (h >= 1 && h <= 7) h += 12;
    const min = m[2] ? Number(m[2]) : undefined;
    return slots.find((s) => {
      const [sh, sm] = timeLabel(s.start).split(":").map(Number);
      return sh === h && (min === undefined ? true : sm === min);
    });
  }

  // Interpreta una respuesta, venga de un botón (value) o escrita a mano (text).
  function handle(input: string, value?: string) {
    const t = norm(input);
    if (/^(menu|inicio|empezar|volver)$/.test(t) && step !== "sending") {
      say(["Volvemos al principio. ¿Qué necesitas?"], "menu", menu);
      return;
    }
    switch (step) {
      case "menu":
      case "done": {
        if (
          value === "gestionar" ||
          /gestion|consult|cancel|cambiar|localizador|mi cita/.test(t)
        ) {
          say(
            [
              "Te abro la gestión de citas. Necesitarás tu localizador y tu teléfono 🔎",
            ],
            step,
            step === "done" ? replies : menu,
          );
          timers.current.push(setTimeout(onManage, TYPING_MS + 300));
          return;
        }
        if (
          value === "humano" ||
          /humano|persona|alguien|hablar|llamar|equipo/.test(t)
        ) {
          askHandoff();
          return;
        }
        const service = matchService(input);
        if (service) {
          setDraft({});
          chooseService(service);
          return;
        }
        if (
          value === "reservar" ||
          value === "otra" ||
          /reserv|cita|hora|pedir|quiero/.test(t)
        ) {
          setDraft({});
          setBooking(null);
          setOperationKey(uid());
          startBooking();
          return;
        }
        if (/^(hola|buenas|buenos|hey|ey)/.test(t)) {
          say(["¡Hola! 😊 ¿En qué te puedo ayudar?"], step, menu);
          return;
        }
        if (/precio|cuanto|cuesta|servicio/.test(t)) {
          say(
            [
              config.services
                .filter((s) => s.active)
                .map(
                  (s) => `• ${s.name}: ${s.duration} min · ${money(s.price)}`,
                )
                .join("\n"),
              "¿Te reservo alguno?",
            ],
            "service",
            serviceReplies(),
          );
          return;
        }
        say(
          [
            "Puedo reservarte una cita, ayudarte con la que ya tienes o pasarte con el equipo. ¿Qué prefieres?",
          ],
          step,
          menu,
        );
        return;
      }
      case "service": {
        if (value === "humano") {
          askHandoff();
          return;
        }
        const service =
          config.services.find((s) => s.id === value) || matchService(input);
        if (service) chooseService(service);
        else
          say(
            ["No he encontrado ese servicio 🤔 Elige uno de estos:"],
            "service",
            serviceReplies(),
          );
        return;
      }
      case "day": {
        if (value === "mas-dias" || /otro|mas|siguiente/.test(t)) {
          const page = dayReplies(days, dayPage + 1).length ? dayPage + 1 : 0;
          setDayPage(page);
          say(
            ["Estos son los siguientes días con hueco:"],
            "day",
            dayReplies(days, page),
          );
          return;
        }
        const day = days.find((d) => d.date === value) || matchDay(input);
        if (day && day.slots.length) chooseDay(day);
        else
          say(
            [
              day
                ? `Ese día no me quedan huecos${day.reason ? ` (${day.reason.toLowerCase().replace(/\.$/, "")})` : ""}. ¿Te va bien alguno de estos?`
                : "No te he entendido el día. Puedes escribir «mañana», «el jueves» o elegir uno:",
            ],
            "day",
            dayReplies(days, dayPage),
          );
        return;
      }
      case "time": {
        const day = draft.day;
        if (!day) return;
        if (value === "otro-dia" || /otro dia|cambiar dia/.test(t)) {
          say(
            ["Sin problema. ¿Qué otro día te va bien?"],
            "day",
            dayReplies(days, dayPage),
          );
          return;
        }
        if (!value && /\b(por la )?(manana|tarde)\b/.test(t) && !/\d/.test(t)) {
          const pm = t.includes("tarde");
          const options = timeReplies(day, pm ? "pm" : "am");
          say(
            [
              options.length > 1
                ? `Por la ${pm ? "tarde" : "mañana"} tengo estas horas:`
                : `Por la ${pm ? "tarde" : "mañana"} ya no me queda nada ese día. ¿Miramos otro?`,
            ],
            "time",
            options.length > 1 ? options : timeReplies(day),
          );
          return;
        }
        const slot =
          day.slots.find((s) => s.start === value) || matchSlot(input, day);
        if (slot) chooseSlot(slot);
        else
          say(
            [
              "Esa hora no está libre. Elige una de estas o escribe por ejemplo «a las 17:00»:",
            ],
            "time",
            timeReplies(day),
          );
        return;
      }
      case "handoff-name":
      case "name": {
        const name = input.trim().replace(/\s+/g, " ");
        if (name.length < 2 || name.length > 60 || !/\p{L}/u.test(name)) {
          say(["¿Me dices tu nombre y apellido, por favor?"], step);
          return;
        }
        setDraft((d) => ({ ...d, name }));
        say(
          [
            step === "handoff-name"
              ? `Gracias, ${name.split(" ")[0]}. ¿A qué teléfono te pueden llamar o escribir?`
              : `Un placer, ${name.split(" ")[0]} 😊 ¿A qué teléfono te escribimos para la confirmación?`,
          ],
          step === "handoff-name" ? "handoff-phone" : "phone",
        );
        return;
      }
      case "handoff-phone":
      case "phone": {
        const phone = input.trim();
        if (
          !/^[+0-9 ()-]{9,22}$/.test(phone) ||
          phone.replace(/\D/g, "").length < 9
        ) {
          say(
            [
              "Ese teléfono no parece válido. Escríbelo con 9 cifras, por ejemplo 600 000 000.",
            ],
            step,
          );
          return;
        }
        if (step === "handoff-phone") {
          setDraft((d) => ({ ...d, phone }));
          handoff({ name: draft.name || "", phone });
          return;
        }
        const next = { ...draft, phone };
        setDraft(next);
        review(next);
        return;
      }
      case "review": {
        if (value === "confirmar" || (!value && yes(input))) {
          submit(draft);
        } else if (value === "cambiar" || /cambiar|no|otro/.test(t)) {
          say(
            ["Sin problema, empecemos de nuevo. ¿Qué servicio necesitas?"],
            "service",
            serviceReplies(),
          );
        } else
          say(["¿Confirmo la cita?"], "review", [
            { label: "Sí, confirmar", value: "confirmar" },
            { label: "Cambiar algo", value: "cambiar" },
          ]);
        return;
      }
      default:
        return;
    }
  }

  function answer(reply: Reply) {
    if (typing || step === "sending") return;
    markStarted();
    push("user", reply.label);
    handle(reply.label, reply.value);
  }
  function send(e: React.FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || typing || step === "sending") return;
    markStarted();
    push("user", value);
    setText("");
    handle(value);
  }

  const placeholder: Partial<Record<Step, string>> = {
    name: "Escribe tu nombre y apellido",
    phone: "Escribe tu teléfono",
    "handoff-name": "Escribe tu nombre y apellido",
    "handoff-phone": "Escribe tu teléfono",
    day: "Por ejemplo: mañana, el jueves…",
    time: "Por ejemplo: a las 17:00",
  };

  const status = typing ? "escribiendo…" : "en línea";
  return (
    <section className="wa-phone wa-web" aria-label="Asistente de reservas">
      <header className="wa-header">
        <span className="wa-avatar" aria-hidden>
          <SectorIcon sector={config.meta.sector} />
        </span>
        <div className="wa-contact">
          <strong>{business.name}</strong>
          <small>{status}</small>
        </div>
        <div className="wa-menu">
          <button
            type="button"
            className="wa-menu-button"
            aria-label="Más opciones"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <EllipsisVertical size={20} />
          </button>
          {menuOpen && (
            <div className="wa-menu-list" role="menu">
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onForm();
                }}
              >
                Reservar con el formulario
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onManage();
                }}
              >
                Gestionar mi cita
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onContact();
                }}
              >
                Datos del negocio
              </button>
            </div>
          )}
        </div>
      </header>
      <div
        className="wa-body"
        ref={list}
        role="log"
        aria-live="polite"
        aria-label="Conversación"
      >
        <span className="wa-date">HOY</span>
        <p className="wa-notice">
          🔒 Tus datos solo se usan para gestionar tu cita.
        </p>
        {messages.map((m) => (
          <div
            key={m.id}
            className={`wa-msg ${m.from === "user" ? "wa-out" : "wa-in"}`}
          >
            <div className="wa-bubble">
              {m.text}
              <span className="wa-time">
                {m.time}
                {m.from === "user" && (
                  <CheckCheck
                    size={15}
                    className="wa-ticks"
                    aria-label="Leído"
                  />
                )}
              </span>
            </div>
          </div>
        ))}
        {typing && (
          <div
            className="wa-msg wa-in"
            aria-label="El asistente está escribiendo"
          >
            <div className="wa-bubble wa-typing">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        {replies.length > 0 && (
          <div
            className="wa-replies"
            role="group"
            aria-label="Respuestas rápidas"
          >
            {replies.map((r) => (
              <button key={r.value + r.label} onClick={() => answer(r)}>
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <form className="wa-input" onSubmit={send}>
        <div className="wa-field">
          <input
            aria-label="Escribe un mensaje"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder[step] || "Mensaje"}
            maxLength={200}
            inputMode={
              step === "phone" || step === "handoff-phone" ? "tel" : undefined
            }
            disabled={step === "sending"}
          />
        </div>
        <button
          type="submit"
          className="wa-send"
          aria-label="Enviar mensaje"
          disabled={!text.trim() || typing || step === "sending"}
        >
          <SendHorizontal size={20} />
        </button>
      </form>
    </section>
  );
}
