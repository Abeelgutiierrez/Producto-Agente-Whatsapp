"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Hourglass,
  MessageCircleQuestion,
  Repeat2,
  TriangleAlert,
  X,
  XCircle,
  CalendarCheck2,
} from "lucide-react";
import type {
  Booking,
  Client,
  ConversationStatus,
  State,
  Status,
} from "@/domain/types";
import type { Segment } from "@/domain/insights";

// Ids (citas y clientes) recién llegados o cambiados: se pintan de otro color
// durante unos segundos para que se vea en directo qué ha cambiado.
export type FlashKind = "new" | "changed";
export const FlashContext = createContext<Map<string, FlashKind>>(new Map());
export const useFlash = () => useContext(FlashContext);
/** Animación de entrada (sin etiqueta "Nuevo" superpuesta). */
export const enterClass = (kind?: FlashKind | false) =>
  kind ? (kind === "new" ? " is-new" : " is-changed") : "";
export const flashClass = (kind?: FlashKind | false) =>
  kind ? (kind === "new" ? " flash" : " flash flash-changed") : "";

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const initials = (name: string) =>
  name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("");
export const firstName = (name: string) => name.split(" ")[0];

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return (
    <span className={`avatar${large ? " large" : ""}`} aria-hidden>
      {initials(name)}
    </span>
  );
}

/** Prefill de «Nueva cita» (clic en un hueco, desde la ficha de un cliente…). */
export type Prefill = {
  start?: string;
  professionalId?: string;
  serviceId?: string;
  clientId?: string;
};
export type AgendaTarget = {
  date?: string;
  serviceId?: string;
  status?: string;
  professionalId?: string;
};
/** Acciones del panel que comparten todas las secciones. */
export interface PanelActions {
  openBooking: (id: string) => void;
  openClient: (id: string) => void;
  openConversation: (id: string) => void;
  goAgenda: (target?: AgendaTarget) => void;
  goClients: (segment?: Segment) => void;
  goConversations: () => void;
  newBooking: (prefill?: Prefill) => void;
  act: (b: Booking, status: Status, undo?: boolean) => Promise<void>;
  /** Acción de negocio contra /api/admin: refresca y avisa. */
  admin: <T = unknown>(
    action: string,
    data: unknown,
    done?: string,
  ) => Promise<T | undefined>;
  notify: (text: string, undo?: () => void) => void;
  message: (b?: Booking, c?: Client) => void;
  refresh: () => Promise<void>;
  /** Abre la página pública de reservas en otra pestaña. */
  tryChat: () => void;
}
export const PanelContext = createContext<{
  state: State;
  actions: PanelActions;
} | null>(null);
export function usePanel() {
  const value = useContext(PanelContext);
  if (!value) throw new Error("Fuera del panel");
  return value;
}

/** Número que sube con animación (sin animación si se prefiere movimiento reducido). */
export function CountUp({
  value,
  format = String,
}: {
  value: number;
  format?: (n: number) => string;
}) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value) return;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let frame = 0;
    const began = performance.now();
    const tick = (now: number) => {
      const k = reduce ? 1 : Math.min(1, (now - began) / 900);
      setShown(Math.round(start + (value - start) * (1 - (1 - k) ** 3)));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span className="count-up">{format(shown)}</span>;
}

/** true cuando la ventana cumple la media query (p. ej. móvil). */
export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatch(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return match;
}
export const MOBILE = "(max-width: 760px)";

/** Variación frente al periodo anterior: ▲ verde / ▼ rojo. */
export function Delta({
  value,
  invert = false,
  suffix = " %",
}: {
  value: number | null;
  /** Para métricas donde bajar es bueno (ausencias). */
  invert?: boolean;
  suffix?: string;
}) {
  if (value === null)
    return <span className="delta is-flat">Sin base anterior</span>;
  const good = invert ? value < 0 : value > 0;
  return (
    <span
      className={`delta ${value === 0 ? "is-flat" : good ? "is-up" : "is-down"}`}
    >
      <span aria-hidden>{value > 0 ? "▲" : value < 0 ? "▼" : "="}</span>
      <span className="sr-only">{value >= 0 ? "Sube" : "Baja"}</span>{" "}
      {Math.abs(value)}
      {suffix}
      <span className="sr-only"> frente al periodo anterior</span>
    </span>
  );
}

/** Icono del estado de la cita (además del color). */
export function StatusIcon({ status }: { status: Status }) {
  const props = { size: 12, "aria-hidden": true, className: "status-icon" };
  if (status === "pendiente") return <Hourglass {...props} />;
  if (status === "atendida") return <Check {...props} />;
  if (status === "no presentada") return <TriangleAlert {...props} />;
  if (status === "cancelada") return <X {...props} />;
  return null;
}

export const CONVERSATION_STATUS: Record<
  ConversationStatus,
  { label: string; icon: typeof Check }
> = {
  reservada: { label: "Reservada", icon: CalendarCheck2 },
  cambio: { label: "Cambio", icon: Repeat2 },
  cancelacion: { label: "Cancelación", icon: XCircle },
  consulta: { label: "Consulta", icon: MessageCircleQuestion },
  escalada: { label: "Necesita a una persona", icon: AlertTriangle },
  resuelta: { label: "Resuelta", icon: CheckCircle2 },
};
export function ConversationChip({ status }: { status: ConversationStatus }) {
  const { label, icon: Icon } = CONVERSATION_STATUS[status];
  return (
    <span className={`conv-chip conv-${status}`}>
      <Icon size={12} aria-hidden />
      {label}
    </span>
  );
}

/**
 * Aviso discreto sobre el envío: con n8n conectado los mensajes salen por
 * WhatsApp; sin integración quedan registrados como simulados.
 */
export function Simulated({ children }: { children?: ReactNode }) {
  const panel = useContext(PanelContext);
  const live = panel?.state.meta.whatsapp;
  return (
    <span className="simulated">
      {children ||
        (live ? "Se envía por WhatsApp" : "Simulado · no se envía nada")}
    </span>
  );
}
/** Texto distinto según la integración de WhatsApp esté activa o no. */
export const outgoing = (state: State, live: string, simulated: string) =>
  state.meta.whatsapp ? live : simulated;

/** Ventana flotante anclada que se cierra al hacer clic fuera o con Escape. */
export function usePopover<T extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false);
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") setOpen(false);
      } else if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return [open, setOpen, ref] as const;
}

/** Hora relativa corta para listas: "10:02", "ayer", "lun 3". */
export function relativeTime(iso: string, now: string) {
  const day = (v: string) => v.slice(0, 10);
  const d = new Date(iso);
  const diff = (Date.parse(now) - Date.parse(iso)) / 60000;
  if (diff >= 0 && diff < 60)
    return diff < 1 ? "ahora" : `hace ${Math.round(diff)} min`;
  const time = d.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Madrid",
  });
  const sameDay =
    d.toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" }) ===
    new Date(now).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" });
  if (sameDay) return time;
  if (diff < 48 * 60 && day(iso) !== day(now)) {
    const yesterday = new Date(Date.parse(now) - 86400000).toLocaleDateString(
      "es-ES",
      { timeZone: "Europe/Madrid" },
    );
    if (
      d.toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" }) === yesterday
    )
      return "ayer";
  }
  return d.toLocaleDateString("es-ES", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/Madrid",
  });
}

/** Agenda vacía: invita a compartir la página de reservas o a crear la primera cita. */
export function EmptyStart() {
  const { state, actions } = usePanel();
  if (state.bookings.length) return null;
  return (
    <div className="empty-start" role="region" aria-label="Agenda vacía">
      <p>
        <strong>Tu agenda está vacía</strong>
        Comparte el enlace de tu página de reservas con tus clientes o apunta la
        primera cita a mano.
      </p>
      <div className="button-row">
        <button className="button primary small" onClick={actions.tryChat}>
          Abrir página de reservas
        </button>
        <button
          className="button secondary small"
          onClick={() => actions.newBooking()}
        >
          Nueva cita
        </button>
      </div>
    </div>
  );
}
