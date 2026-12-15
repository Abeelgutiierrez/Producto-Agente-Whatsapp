"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  Clock3,
  MapPin,
  Phone,
  RotateCcw,
} from "lucide-react";
import type { Booking, PublicBooking, PublicConfig } from "@/domain/types";
import { dateLabel, money, timeLabel } from "@/domain/time";
import { api } from "@/lib/http";
import { BookingFlow, Confirmation } from "./booking-flow";
import { WhatsAppAgent } from "./whatsapp-agent";
import { Badge, ErrorBox, Loading, Modal } from "./ui";

/**
 * Página pública de reservas del negocio (la que se comparte con los clientes):
 * asistente de chat, formulario clásico y gestión de una cita existente.
 */
export function BookingPage() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [error, setError] = useState("");
  const [wide, setWide] = useState(true);
  useEffect(() => {
    api<PublicConfig>("config")
      .then(setConfig)
      .catch((e) => setError((e as Error).message));
    const media = window.matchMedia("(min-width: 1100px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  if (!config)
    return (
      <>
        <ErrorBox error={error} />
        <Loading />
      </>
    );
  const business = config.business;
  return (
    <div
      className="app-shell view-client client-shell"
      style={{ "--brand": business.primaryColor } as React.CSSProperties}
    >
      <div className="main-shell">
        <header className="topbar">
          <Link
            className="demo-home"
            href="/"
            aria-label={`${business.name}, inicio`}
          >
            <span className="public-mark" aria-hidden>
              {business.name.charAt(0).toUpperCase()}
            </span>
            <span>
              <strong>{business.name}</strong>
              <small>Reserva tu cita online</small>
            </span>
          </Link>
          {business.phone && (
            <div className="topbar-right">
              <a
                className="button secondary small"
                href={`tel:${business.phone.replace(/\s/g, "")}`}
              >
                <Phone size={15} aria-hidden /> {business.phone}
              </a>
            </div>
          )}
        </header>
        <ClientExperience config={config} layout={wide ? "guide" : "mobile"} />
        <footer className="app-footer">
          {business.name} · {business.address}
        </footer>
      </div>
    </div>
  );
}

function ClientExperience({
  config,
  layout,
}: {
  config: PublicConfig;
  /** guide: presentación + chat (escritorio); mobile: chat a pantalla completa. */
  layout: "guide" | "mobile";
}) {
  const [mode, setMode] = useState<"welcome" | "book" | "done" | "edit">(
    "welcome",
  );
  const [booking, setBooking] = useState<PublicBooking | null>(null);
  const [manage, setManage] = useState(false);
  const [contact, setContact] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Cambiar la clave vuelve a montar el chat: conversación nueva desde cero.
  const [chat, setChat] = useState(0);
  const business = config.business;
  function complete(result: PublicBooking | Booking) {
    const b = result as PublicBooking;
    setBooking(b);
    setCode(b.code);
    setPhone(b.phone);
    setMode("done");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function openManage() {
    setManage(true);
    setError("");
  }
  async function lookup() {
    setBusy(true);
    setError("");
    try {
      setBooking(
        await api<PublicBooking>("manage", { code, phone, action: "lookup" }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function cancelBooking() {
    if (!booking) return;
    setBusy(true);
    setError("");
    try {
      const b = await api<PublicBooking>("manage", {
        code: booking.code,
        phone: booking.phone,
        action: "cancel",
        change: { version: booking.version },
      });
      setBooking(b);
      setCancel(false);
      setManage(false);
      setMode("done");
    } catch (e) {
      setError((e as Error).message);
      setCancel(false);
    } finally {
      setBusy(false);
    }
  }
  const services = config.services.slice(0, 6);
  return (
    <main
      id="main-content"
      className={`patient-main ${mode !== "welcome" ? "patient-narrow" : ""}`}
    >
      {mode === "welcome" && (
        <div className={`welcome-layout layout-${layout}`}>
          {layout === "guide" && (
            <section className="guide">
              <p className="guide-kicker">
                <CalendarCheck size={14} aria-hidden /> Reserva online 24 h
              </p>
              <h1>
                Pide tu cita en {business.name}
                {business.tagline && <span> {business.tagline}</span>}
              </h1>
              <p className="guide-lead">
                Escribe en el chat: el asistente te enseña los huecos libres y
                deja tu cita confirmada al momento. Si lo prefieres, usa el
                formulario.
              </p>
              <ol className="guide-steps">
                {services.map((s, i) => (
                  <li key={s.id}>
                    <span className="guide-dot" aria-hidden>
                      {i + 1}
                    </span>
                    <span>
                      {s.name}
                      <small>
                        {s.duration} min · {money(s.price)}
                      </small>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="guide-foot">
                <button
                  type="button"
                  className="guide-dual"
                  onClick={() => setMode("book")}
                >
                  <CalendarDays size={15} aria-hidden /> Reservar con el
                  formulario
                </button>
                <button
                  type="button"
                  className="guide-dual"
                  onClick={openManage}
                >
                  <Clock3 size={15} aria-hidden /> Gestionar mi cita
                </button>
              </div>
            </section>
          )}
          {layout === "mobile" && (
            <div className="guide-mobile">
              <p className="guide-kicker">Reserva online 24 h</p>
              <strong>Pide tu cita en {business.name}</strong>
            </div>
          )}
          <div className="chat-column">
            <WhatsAppAgent
              key={chat}
              config={config}
              onManage={openManage}
              onContact={() => setContact(true)}
              onForm={() => setMode("book")}
              onBooked={(b) => {
                setCode(b.code);
                setPhone(b.phone);
              }}
            />
            <button
              type="button"
              className="chat-restart"
              onClick={() => setChat((n) => n + 1)}
            >
              <RotateCcw size={15} aria-hidden /> Empezar de nuevo
            </button>
          </div>
        </div>
      )}
      {(mode === "book" || mode === "edit") && (
        <BookingFlow
          config={config}
          editing={mode === "edit" && booking ? booking : undefined}
          onExit={() => setMode(booking ? "done" : "welcome")}
          onComplete={complete}
        />
      )}
      {mode === "done" && booking && (
        <Confirmation
          booking={booking}
          config={config}
          onContact={() => setContact(true)}
          onManage={openManage}
          onHome={() => {
            setMode("welcome");
            setBooking(null);
          }}
        />
      )}
      <Modal
        open={manage}
        onClose={() => setManage(false)}
        title="Tu cita"
        description="Introduce el localizador y el teléfono que usaste al reservar."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookup();
          }}
        >
          <div className="form-row">
            <label className="field">
              Localizador
              <input
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setBooking(null);
                }}
                placeholder="RS-…"
                required
              />
            </label>
            <label className="field">
              Teléfono
              <input
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setBooking(null);
                }}
                required
              />
            </label>
          </div>
          <button className="button secondary" disabled={busy}>
            Consultar cita
          </button>
        </form>
        <ErrorBox error={error} />
        {booking && (
          <div className="manage-result">
            <h3>{booking.serviceName}</h3>
            <p>
              {dateLabel(booking.start)} · {timeLabel(booking.start)}
            </p>
            <p>
              Con {booking.professionalName} · {money(booking.price)}
            </p>
            <Badge status={booking.status} />
            {["confirmada", "pendiente"].includes(booking.status) && (
              <>
                <p className="policy">
                  Puedes cambiar o cancelar hasta {business.cancellationHours} h
                  antes. Después, habla con nosotros.
                </p>
                <div className="button-row">
                  <button
                    className="button secondary"
                    onClick={() => {
                      if (
                        (Date.parse(booking.start) -
                          Date.parse(config.meta.now)) /
                          3600000 <
                        business.cancellationHours
                      ) {
                        setError(
                          "Para cambiar una cita tan próxima, habla con nosotros.",
                        );
                        return;
                      }
                      setManage(false);
                      setMode("edit");
                    }}
                  >
                    Cambiar cita
                  </button>
                  <button
                    className="button danger"
                    onClick={() => setCancel(true)}
                  >
                    Cancelar cita
                  </button>
                </div>
              </>
            )}
            <button
              className="text-link"
              onClick={() => {
                setManage(false);
                setContact(true);
              }}
            >
              Hablar con el negocio
              <ArrowRight size={15} />
            </button>
          </div>
        )}
      </Modal>
      <Modal
        open={cancel}
        onClose={() => setCancel(false)}
        title="¿Cancelar esta cita?"
        description="El hueco quedará disponible para otra persona."
      >
        <p>
          {booking?.serviceName} · {booking && dateLabel(booking.start)} ·{" "}
          {booking && timeLabel(booking.start)}
        </p>
        <div className="button-row">
          <button className="button secondary" onClick={() => setCancel(false)}>
            Conservar mi cita
          </button>
          <button
            className="button danger"
            disabled={busy}
            onClick={cancelBooking}
          >
            Sí, cancelar cita
          </button>
        </div>
      </Modal>
      <Modal
        open={contact}
        onClose={() => setContact(false)}
        title="Hablemos"
        description={`Datos de contacto de ${business.name}.`}
      >
        <p>
          <MapPin size={15} aria-hidden /> {business.address}
        </p>
        {business.phone && (
          <p>
            <Phone size={15} aria-hidden />{" "}
            <a href={`tel:${business.phone.replace(/\s/g, "")}`}>
              {business.phone}
            </a>
          </p>
        )}
        <button
          className="button primary"
          onClick={() => {
            setContact(false);
            setMode("book");
          }}
        >
          Buscar una cita
          <ArrowRight size={16} />
        </button>
      </Modal>
    </main>
  );
}
