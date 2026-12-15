"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  Clock3,
  HeartHandshake,
  ShieldCheck,
  UserRound,
  ChevronLeft,
  ChevronRight,
  Leaf,
  Footprints,
  Activity,
  Sparkles,
} from "lucide-react";
import type {
  AvailabilityDay,
  PublicConfig,
  Slot,
  State,
  Booking,
} from "@/domain/types";
import { dayKey, nextDay, dateLabel, timeLabel, money } from "@/domain/time";
import { api, uid } from "@/lib/http";
import { ErrorBox } from "./ui";
const icons = [Activity, Leaf, Sparkles, Footprints];
/** Cita que se está reprogramando desde el panel. */
export type Editing = {
  id: string;
  version: number;
  serviceId: string;
  professionalId: string;
  duration: number;
  price: number;
};
/**
 * Asistente del panel para dar de alta o reprogramar una cita (recepción:
 * llamadas, visitas en persona). Las reservas de los clientes llegan por
 * WhatsApp a través de n8n (API /api/v1).
 */
export function BookingFlow({
  config,
  adminState,
  editing,
  onExit,
  onComplete,
}: {
  config: PublicConfig;
  adminState: State;
  editing?: Editing;
  onExit: () => void;
  onComplete: (booking: Booking) => void;
}) {
  const [step, setStep] = useState(editing ? 1 : 0);
  const [serviceId, setServiceId] = useState(editing?.serviceId || "");
  const [professionalId, setProfessionalId] = useState(
    editing ? editing.professionalId : "",
  );
  const [from, setFrom] = useState(dayKey(config.meta.now));
  const [days, setDays] = useState<AvailabilityDay[]>([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    privacyConsent: false,
    communicationConsent: false,
    customerNote: "",
  });
  const [source, setSource] = useState("teléfono");
  const [status, setStatus] = useState("confirmada");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [operationKey, setOperationKey] = useState(uid);
  const service = config.services.find((s) => s.id === serviceId);
  const chosenDay = days.find((d) => d.date === selectedDate);
  const agreedDuration =
    editing && editing.serviceId === serviceId
      ? editing.duration
      : service?.duration;
  const agreedPrice =
    editing && editing.serviceId === serviceId ? editing.price : service?.price;
  useEffect(() => {
    if (!serviceId) return;
    let current = true;
    setLoading(true);
    const q = new URLSearchParams({
      serviceId,
      from,
      days: "7",
      ...(professionalId ? { professionalId } : {}),
    });
    if (editing) q.set("bookingId", editing.id);
    api<AvailabilityDay[]>(`business-availability?${q}`)
      .then((data) => {
        if (current) setDays(data);
      })
      .catch((e) => {
        if (current) setError(e.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [serviceId, from, professionalId, editing, refresh]);
  function back() {
    setError("");
    if (step === 0 || (editing && step === 1)) onExit();
    else setStep(step === 4 && editing ? 2 : step - 1);
  }
  async function nearest() {
    setBusy(true);
    setError("");
    try {
      const q = new URLSearchParams({
        serviceId,
        from: nextDay(from, 7),
        days: "61",
        ...(professionalId ? { professionalId } : {}),
      });
      if (editing) q.set("bookingId", editing.id);
      const data = await api<AvailabilityDay[]>(`business-availability?${q}`);
      const day = data.find((d) => d.slots.length);
      if (day) {
        setFrom(day.date);
        setSelectedDate(day.date);
        setStep(2);
      } else setError("No hay huecos dentro del plazo de reserva configurado.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!slot || !service) return;
    setBusy(true);
    setError("");
    try {
      let booking: Booking;
      if (editing) {
        const change = {
          id: editing.id,
          version: editing.version,
          serviceId,
          professionalId: slot.professionalId,
          start: slot.start,
        };
        booking = await api<Booking>("admin", {
          action: "change",
          data: change,
        });
      } else {
        const data = {
          serviceId,
          professionalId: slot.professionalId,
          start: slot.start,
          operationKey,
          client: { ...form },
          customerNote: form.customerNote,
          source,
          status,
        };
        booking = await api<Booking>("admin", { action: "book", data });
      }
      onComplete(booking);
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      if (/hueco|hora no está/.test(message)) {
        setStep(2);
        setSlot(null);
        setRefresh((n) => n + 1);
        setOperationKey(uid());
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="booking-flow booking-in-modal">
      <button className="back-link" onClick={back}>
        <ArrowLeft size={16} />
        {step === 0 ? "Cancelar" : "Atrás"}
      </button>
      <div className="booking-progress" aria-label={`Paso ${step + 1} de 5`}>
        {["Servicio", "Día", "Hora", "Cliente", "Confirmar"].map((label, i) => (
          <div key={label} className={i <= step ? "reached" : ""}>
            <span>{i < step ? <Check size={12} /> : i + 1}</span>
            <small>{label}</small>
          </div>
        ))}
      </div>
      <div className="booking-heading">
        <span className="eyebrow">
          {editing ? "Busquemos otro momento" : "Agenda una nueva visita"}
        </span>
        <h1>
          {
            [
              "¿Qué servicio necesita?",
              "¿Qué día le viene bien?",
              "Elige la hora",
              "¿Quién viene a la cita?",
              "Revisa la cita",
            ][step]
          }
        </h1>
        <p>
          {
            [
              "Elige el servicio para la cita.",
              "Solo se muestran días con huecos libres.",
              "Horas libres para la duración del servicio.",
              "Busca un cliente existente o da de alta uno nuevo.",
              "Comprueba los detalles antes de guardar.",
            ][step]
          }
        </p>
      </div>
      {service && step > 0 && (
        <div className="service-summary">
          <span className="summary-icon">
            <HeartHandshake size={20} />
          </span>
          <div>
            <strong>{service.name}</strong>
            <small>
              {agreedDuration} minutos · {money(agreedPrice || 0)}
            </small>
          </div>
          <button className="text-link" onClick={() => setStep(0)}>
            Cambiar
          </button>
        </div>
      )}
      <ErrorBox error={error} />
      {step === 0 && (
        <>
          <div className="service-options">
            {config.services
              .filter((s) => s.active)
              .map((s, i) => {
                const Icon = icons[i % icons.length];
                return (
                  <button
                    key={s.id}
                    className="service-option"
                    onClick={() => {
                      setServiceId(s.id);
                      setProfessionalId("");
                      setSlot(null);
                      setStep(1);
                      setError("");
                    }}
                  >
                    <span
                      className="service-icon"
                      style={{ color: s.color, background: `${s.color}14` }}
                    >
                      <Icon size={25} />
                    </span>
                    <div>
                      <h3>{s.name}</h3>
                      <p>{s.description}</p>
                      <span>
                        <Clock3 size={13} />
                        {s.duration} min <b>·</b> {money(s.price)}
                      </span>
                    </div>
                    <ArrowRight size={18} />
                  </button>
                );
              })}
          </div>
        </>
      )}
      {(step === 1 || step === 2) && (
        <>
          {
            <label className="field">
              Profesional
              <select
                value={professionalId}
                onChange={(e) => {
                  setProfessionalId(e.target.value);
                  setSlot(null);
                }}
              >
                <option value="">Cualquiera disponible</option>
                {config.professionals
                  .filter((p) =>
                    adminState.assignments.some(
                      (a) =>
                        a.serviceId === serviceId && a.professionalId === p.id,
                    ),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
          }
          <div className="calendar-card">
            <div className="calendar-nav">
              <button
                className="icon-button"
                aria-label="Semana anterior"
                disabled={from <= dayKey(config.meta.now)}
                onClick={() => {
                  setFrom(
                    nextDay(from, -7) < dayKey(config.meta.now)
                      ? dayKey(config.meta.now)
                      : nextDay(from, -7),
                  );
                  setSlot(null);
                }}
              >
                <ChevronLeft size={19} />
              </button>
              <strong>{dateLabel(from, "MMMM yyyy")}</strong>
              <button
                className="icon-button"
                aria-label="Semana siguiente"
                disabled={
                  nextDay(from, 7) >
                  nextDay(
                    dayKey(config.meta.now),
                    config.business.maxAdvanceDays,
                  )
                }
                onClick={() => {
                  setFrom(nextDay(from, 7));
                  setSlot(null);
                }}
              >
                <ChevronRight size={19} />
              </button>
            </div>
            <div className="calendar-week" aria-busy={loading}>
              {days.map((day) => (
                <button
                  key={day.date}
                  disabled={!day.slots.length || loading}
                  title={
                    day.reason || `${day.slots.length} opciones disponibles`
                  }
                  aria-label={`${dateLabel(day.date)}${day.slots.length ? ", disponible" : `, ${day.reason}`}`}
                  className={selectedDate === day.date ? "selected" : ""}
                  onClick={() => {
                    setSelectedDate(day.date);
                    setSlot(null);
                    setStep(2);
                    setError("");
                  }}
                >
                  <small>{dateLabel(day.date, "EEE")}</small>
                  <strong>{dateLabel(day.date, "d")}</strong>
                  <span>{day.slots.length ? "·" : "—"}</span>
                </button>
              ))}
            </div>
            <small className="calendar-legend">
              — Sin disponibilidad · Horas en Madrid
            </small>
            {loading && <p role="status">Consultando huecos…</p>}
          </div>
          {!loading && days.length > 0 && !days.some((d) => d.slots.length) && (
            <div className="empty">
              <h3>Esta semana no quedan huecos</h3>
              <p>Busquemos el siguiente día disponible.</p>
              <button
                className="button secondary"
                disabled={busy}
                onClick={nearest}
              >
                Buscar próxima disponibilidad
              </button>
            </div>
          )}
          {step === 2 && chosenDay && (
            <div className="time-picker">
              <h3>{dateLabel(selectedDate, "EEEE d 'de' MMMM")}</h3>
              {["Mañana", "Tarde"].map((period, i) => {
                const options = chosenDay.slots
                  .filter(
                    (s) =>
                      Number(timeLabel(s.start).slice(0, 2)) < 14 === (i === 0),
                  )
                  .filter(
                    (s, index, all) =>
                      all.findIndex((other) => other.start === s.start) ===
                      index,
                  );
                return (
                  options.length > 0 && (
                    <div key={period}>
                      <p className="time-period">{period}</p>
                      <div className="time-grid">
                        {options.map((s) => (
                          <button
                            key={s.start}
                            className={
                              slot?.start === s.start ? "selected" : ""
                            }
                            onClick={() => setSlot(s)}
                          >
                            {timeLabel(s.start)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                );
              })}
              {!chosenDay.slots.length && (
                <p>No quedan horas. Elige otro día.</p>
              )}
              <p className="quiet">
                <UserRound size={14} />
                {slot
                  ? `Le atenderá ${config.professionals.find((p) => p.id === slot.professionalId)?.name}.`
                  : "Se asignará un profesional disponible."}
              </p>
              <button
                className="button primary full"
                disabled={!slot || loading}
                onClick={() => setStep(editing ? 4 : 3)}
              >
                Continuar
                <ArrowRight size={17} />
              </button>
            </div>
          )}
        </>
      )}
      {step === 3 && (
        <form
          className="client-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!form.privacyConsent) {
              setError(
                "Confirma que el cliente acepta el uso de sus datos para la cita.",
              );
              return;
            }
            setError("");
            setStep(4);
          }}
        >
          {
            <label className="field">
              Usar un cliente existente
              <select
                defaultValue=""
                onChange={(e) => {
                  const c = adminState.clients.find(
                    (c) => c.id === e.target.value,
                  );
                  if (c)
                    setForm({
                      ...form,
                      name: c.name,
                      phone: c.phone,
                      email: c.email,
                      privacyConsent: c.privacyConsent,
                      communicationConsent: c.communicationConsent,
                    });
                }}
              >
                <option value="">Cliente nuevo</option>
                {adminState.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.phone}
                  </option>
                ))}
              </select>
            </label>
          }
          <label className="field">
            Nombre y apellidos
            <input
              autoComplete="name"
              required
              minLength={2}
              maxLength={100}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Nombre del cliente"
            />
          </label>
          <label className="field">
            Teléfono
            <input
              type="tel"
              aria-label="Teléfono"
              autoComplete="tel"
              required
              pattern="[+0-9 ()-]{9,22}"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="000 123 456"
            />
            <small>Por aquí le llegarán los avisos de WhatsApp.</small>
          </label>
          <label className="field">
            Correo electrónico <span>(opcional)</span>
            <input
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="nombre@example.invalid"
            />
          </label>
          <label className="field">
            Nota del cliente <span>(opcional)</span>
            <textarea
              rows={2}
              maxLength={500}
              value={form.customerNote}
              onChange={(e) =>
                setForm({ ...form, customerNote: e.target.value })
              }
              placeholder="Por ejemplo, prefiere que le llamen por la tarde."
            />
            <small>No incluyas información médica.</small>
          </label>
          {
            <div className="form-row">
              <label className="field">
                Procedencia
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                >
                  {["teléfono", "presencial", "WhatsApp", "web"].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Estado inicial
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="confirmada">Confirmada</option>
                  <option value="pendiente">Pendiente</option>
                </select>
              </label>
            </div>
          }
          <label className="check-field">
            <input
              type="checkbox"
              required
              checked={form.privacyConsent}
              onChange={(e) =>
                setForm({ ...form, privacyConsent: e.target.checked })
              }
            />
            <span>
              El cliente acepta que {config.business.name} utilice estos datos
              para gestionar la cita.
            </span>
          </label>
          <label className="check-field">
            <input
              type="checkbox"
              checked={form.communicationConsent}
              onChange={(e) =>
                setForm({ ...form, communicationConsent: e.target.checked })
              }
            />
            <span>
              Acepta recibir comunicaciones de {config.business.name}{" "}
              (opcional).
            </span>
          </label>
          <button className="button primary full" type="submit">
            Revisar la cita
            <ArrowRight size={17} />
          </button>
        </form>
      )}
      {step === 4 && slot && service && (
        <>
          <div className="review-card">
            <div>
              <CalendarDays size={20} />
              <span>
                <strong>{dateLabel(slot.start)}</strong>
                <small>
                  {timeLabel(slot.start)} · {agreedDuration} minutos
                </small>
              </span>
            </div>
            <div>
              <UserRound size={20} />
              <span>
                <strong>
                  {
                    config.professionals.find(
                      (p) => p.id === slot.professionalId,
                    )?.name
                  }
                </strong>
                <small>Profesional</small>
              </span>
            </div>
            {!editing && (
              <div>
                <HeartHandshake size={20} />
                <span>
                  <strong>{form.name}</strong>
                  <small>{form.phone}</small>
                </span>
              </div>
            )}
            <div className="review-price">
              <span>Precio de la sesión</span>
              <strong>{money(agreedPrice || 0)}</strong>
            </div>
          </div>
          <p className="quiet">
            <ShieldCheck size={16} />
            {adminState.meta.whatsapp
              ? "El cliente recibirá la confirmación por WhatsApp."
              : "Se paga en el centro. Sin pagos online."}
          </p>
          <button
            className="button primary full"
            disabled={busy}
            onClick={submit}
          >
            {busy
              ? "Guardando…"
              : editing
                ? "Guardar nueva fecha"
                : "Guardar cita"}
            <Check size={18} />
          </button>
        </>
      )}
    </div>
  );
}
