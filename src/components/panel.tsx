"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  ExternalLink,
  House,
  LogOut,
  MessagesSquare,
  Plus,
  Settings2,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import type { Booking, PublicConfig, State } from "@/domain/types";
import { dateLabel, timeLabel } from "@/domain/time";
import { BookingFlow } from "./booking-flow";
import { Business, type FlashKind } from "./business";
import { WhatsAppIcon } from "./whatsapp-icon";
import { AnaxMark } from "./brand";
import { ErrorBox, Loading, Modal } from "./ui";

export type Section =
  "today" | "agenda" | "conversations" | "clients" | "insights" | "settings";
const navigation = [
  { id: "today", label: "Hoy", icon: House },
  { id: "agenda", label: "Agenda", icon: CalendarDays },
  { id: "conversations", label: "Conversaciones", icon: MessagesSquare },
  { id: "clients", label: "Clientes", icon: UsersRound },
  { id: "insights", label: "Informes", icon: ChartNoAxesCombined },
] as const;
/** Cada cuánto se consulta si hay cambios (solo con la pestaña visible). */
const POLL_MS = 3000;
/** Cuánto dura el resaltado de lo nuevo. */
const FLASH_MS = 12000;
const PUSH_MS = 6000;
type Snapshot = {
  bookings: Map<string, string>;
  clients: Set<string>;
  conversations: Map<string, number>;
};
const signature = (b: Booking) =>
  `${b.version}|${b.status}|${b.start}|${b.professionalId}`;
const takeSnapshot = (s: State): Snapshot => ({
  bookings: new Map(s.bookings.map((b) => [b.id, signature(b)])),
  clients: new Set(s.clients.map((c) => c.id)),
  conversations: new Map(
    (s.conversations || []).map((c) => [c.id, c.messages.length]),
  ),
});
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const publicConfig = (s: State): PublicConfig => ({
  business: s.business,
  meta: s.meta,
  services: s.services.filter((x) => x.active),
  professionals: s.professionals.filter((x) => x.active),
});

/** Panel del negocio: agenda, clientes, conversaciones, informes y ajustes. */
export function Panel() {
  const [section, setSection] = useState<Section>("today");
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [newBooking, setNewBooking] = useState(false);
  const [toast, setToastState] = useState<{
    text: string;
    undo?: () => void;
  } | null>(null);
  const setToast = useCallback(
    (text: string, undo?: () => void) =>
      setToastState(text ? { text, undo } : null),
    [],
  );
  // Reservas online que han entrado mientras el panel está abierto.
  const [recentOnline, setRecentOnline] = useState<string[]>([]);
  // Elementos recién llegados o cambiados: se resaltan unos segundos.
  const [flash, setFlash] = useState<Record<string, FlashKind>>({});
  const [push, setPush] = useState<{ booking: Booking; client: string } | null>(
    null,
  );
  const revision = useRef(-1);
  const snapshot = useRef<Snapshot | null>(null);
  const refresh = useCallback(async (force = false) => {
    try {
      const response = await fetch(
        `/api/business?revision=${force ? -1 : revision.current}`,
        { cache: "no-store" },
      );
      // Sesión caducada o contraseña cambiada: volver a la pantalla de acceso.
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      const data = (await response.json()) as State & {
        unchanged?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Sin conexión.");
      if (data.unchanged) {
        setError("");
        return;
      }
      const before = snapshot.current;
      snapshot.current = takeSnapshot(data);
      const changed: Record<string, FlashKind> = {};
      // Cargar o vaciar datos de golpe no es «algo nuevo»: sin avisos.
      const bulk =
        before && Math.abs(data.bookings.length - before.bookings.size) > 20;
      if (before && !bulk) {
        for (const b of data.bookings) {
          const old = before.bookings.get(b.id);
          if (old === undefined) changed[b.id] = "new";
          else if (old !== signature(b)) changed[b.id] = "changed";
        }
        for (const c of data.clients)
          if (!before.clients.has(c.id)) changed[c.id] = "new";
        for (const c of data.conversations) {
          const old = before.conversations.get(c.id);
          if (old === undefined) changed[c.id] = "new";
          else if (old !== c.messages.length) changed[c.id] = "changed";
        }
      }
      const ids = Object.keys(changed);
      if (ids.length) {
        setFlash((f) => ({ ...f, ...changed }));
        setTimeout(
          () =>
            setFlash((f) =>
              Object.fromEntries(
                Object.entries(f).filter(([id]) => !ids.includes(id)),
              ),
            ),
          FLASH_MS,
        );
      }
      // Reserva nueva hecha por un cliente (chat o formulario): aviso.
      const fresh =
        before && !bulk
          ? data.bookings.filter(
              (b) =>
                !before.bookings.has(b.id) &&
                (b.source === "WhatsApp" || b.source === "web"),
            )
          : [];
      const last = fresh.at(-1);
      if (fresh.length)
        setRecentOnline((list) => [
          ...list,
          ...fresh.map((b) => b.id).filter((id) => !list.includes(id)),
        ]);
      if (last) {
        const person = data.clients.find((c) => c.id === last.clientId);
        setPush({ booking: last, client: person?.name || "Cliente" });
      }
      revision.current = data.meta.revision;
      setState(data);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    refresh(true);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    // El reloj del panel («Hoy», «ahora») avanza aunque no haya cambios.
    const clock = setInterval(() => {
      setState((s) =>
        s ? { ...s, meta: { ...s.meta, now: new Date().toISOString() } } : s,
      );
    }, 60000);
    const focus = () => refresh();
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
      window.removeEventListener("focus", focus);
    };
  }, [refresh]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToastState(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!push) return;
    const t = setTimeout(() => setPush(null), PUSH_MS);
    return () => clearTimeout(t);
  }, [push]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [section]);
  if (!state)
    return (
      <>
        <ErrorBox error={error} />
        <Loading />
      </>
    );
  const config = publicConfig(state);
  const business = state.business;
  const waiting = (state.conversations || []).filter(
    (c) => c.status === "escalada",
  ).length;
  return (
    <div
      className="app-shell view-business"
      style={{ "--brand": business.primaryColor } as React.CSSProperties}
    >
      <aside className="sidebar">
        <a
          className="brand"
          href="/panel"
          aria-label={`${business.name}, inicio`}
        >
          <AnaxMark size={38} />
          <div>
            <strong>{business.name}</strong>
            <small>PANEL DEL NEGOCIO</small>
          </div>
        </a>
        <nav aria-label="Navegación del negocio">
          {navigation.map((item) => (
            <button
              key={item.id}
              aria-label={item.label}
              className={section === item.id ? "active" : ""}
              onClick={() => setSection(item.id)}
            >
              <item.icon size={19} />
              <span>{item.label}</span>
              {item.id === "conversations" && waiting > 0 && (
                <span className="nav-badge">
                  {waiting}
                  <span className="sr-only"> esperan respuesta</span>
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button
            className={
              section === "settings"
                ? "active sidebar-setting"
                : "sidebar-setting"
            }
            onClick={() => setSection("settings")}
          >
            <Settings2 size={18} />
            Configuración
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <a
            className="topbar-logo"
            href="/panel"
            aria-label="Inicio del panel"
          >
            <AnaxMark size={34} />
          </a>
          <div className="breadcrumb">
            {business.name}
            <ChevronRight size={13} />
            <strong>
              {section === "settings"
                ? "Configuración"
                : navigation.find((n) => n.id === section)?.label}
            </strong>
          </div>
          <div className="topbar-right">
            <a
              className="button secondary small"
              href="/"
              target="_blank"
              rel="noopener"
            >
              <ExternalLink size={15} aria-hidden />
              <span className="want-label">Página de reservas</span>
            </a>
            <button
              className={`icon-button topbar-settings${section === "settings" ? " active" : ""}`}
              aria-label="Ajustes"
              onClick={() => setSection("settings")}
            >
              <Settings2 size={19} />
            </button>
            <form method="post" action="/api/auth/logout">
              <button className="icon-button" aria-label="Cerrar sesión">
                <LogOut size={18} />
              </button>
            </form>
          </div>
        </header>
        <main id="main-content" className="business-main">
          <ErrorBox error={error} />
          <Business
            state={state}
            config={config}
            section={section}
            onSection={setSection}
            refresh={refresh}
            notify={setToast}
            newBooking={() => setNewBooking(true)}
            recentWhatsApp={recentOnline}
            flash={flash}
          />
        </main>
      </div>
      <nav className="tabbar" aria-label="Secciones del panel">
        {(
          [
            ["today", "Hoy", House],
            ["agenda", "Agenda", CalendarDays],
            ["conversations", "Chats", MessagesSquare],
            ["clients", "Clientes", UsersRound],
            ["insights", "Informes", ChartNoAxesCombined],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            className={section === id ? "active" : ""}
            aria-current={section === id ? "page" : undefined}
            onClick={() => setSection(id)}
          >
            <Icon size={20} aria-hidden />
            <span>{label}</span>
            {id === "conversations" && waiting > 0 && (
              <span className="nav-badge">
                {waiting}
                <span className="sr-only"> esperan respuesta</span>
              </span>
            )}
          </button>
        ))}
      </nav>
      {section !== "settings" && section !== "conversations" && (
        <button
          className="fab"
          aria-label="Nueva cita"
          onClick={() => setNewBooking(true)}
        >
          <Plus size={22} aria-hidden />
        </button>
      )}
      <Modal
        open={newBooking}
        onClose={() => setNewBooking(false)}
        title="Nueva cita"
        description="Para una reserva por teléfono o en persona."
        wide
      >
        <BookingFlow
          config={config}
          adminState={state}
          onExit={() => setNewBooking(false)}
          onComplete={() => {
            setNewBooking(false);
            refresh(true);
            setToast("Cita guardada en la agenda.");
          }}
        />
      </Modal>
      {push && (
        <div className="push" role="status" aria-live="polite">
          <span className="push-icon">
            <WhatsAppIcon size={20} />
          </span>
          <div>
            <strong>Nueva reserva online</strong>
            <p>
              {push.client} · {push.booking.serviceName}
            </p>
            <small>
              {capitalize(dateLabel(push.booking.start, "EEEE d"))} a las{" "}
              {timeLabel(push.booking.start)}
            </small>
          </div>
          <button
            className="push-close"
            aria-label="Cerrar notificación"
            onClick={() => setPush(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <ShieldCheck size={18} />
          {toast.text}
          {toast.undo && (
            <button
              className="toast-undo"
              onClick={() => {
                const undo = toast.undo!;
                setToastState(null);
                undo();
              }}
            >
              Deshacer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
