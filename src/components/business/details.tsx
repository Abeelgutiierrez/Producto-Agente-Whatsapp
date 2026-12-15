"use client";
import { useState } from "react";
import {
  ArrowDownToLine,
  CalendarDays,
  Check,
  Copy,
  History,
  MessageCircle,
  Phone,
  Search,
} from "lucide-react";
import type {
  AvailabilityDay,
  Booking,
  Filters,
  State,
  Status,
} from "@/domain/types";
import { statuses } from "@/domain/types";
import { atTime, dateLabel, dayKey, money, timeLabel } from "@/domain/time";
import { exportTable, csv, tsv } from "@/domain/export";
import { api, copy, download, uid } from "@/lib/http";
import { Badge, ErrorBox, Modal, TextLink } from "../ui";
import { WhatsAppIcon } from "../whatsapp-icon";
import { usePanel, type Prefill } from "./shared";

function FilterFields({
  state,
  filters,
  onChange,
  dates = true,
}: {
  state: State;
  filters: Filters;
  onChange: (f: Filters) => void;
  dates?: boolean;
}) {
  return (
    <div className="filter-fields">
      {dates && (
        <>
          <label>
            Desde
            <input
              type="date"
              value={filters.from}
              onChange={(e) => onChange({ ...filters, from: e.target.value })}
            />
          </label>
          <label>
            Hasta
            <input
              type="date"
              value={filters.to}
              onChange={(e) => onChange({ ...filters, to: e.target.value })}
            />
          </label>
        </>
      )}
      <label>
        Profesional
        <select
          aria-label="Profesional"
          value={filters.professionalId || ""}
          onChange={(e) =>
            onChange({ ...filters, professionalId: e.target.value })
          }
        >
          <option value="">Todo el equipo</option>
          {state.professionals.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Servicio
        <select
          aria-label="Servicio"
          value={filters.serviceId || ""}
          onChange={(e) => onChange({ ...filters, serviceId: e.target.value })}
        >
          <option value="">Todos los servicios</option>
          {state.services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Estado
        <select
          aria-label="Estado"
          value={filters.status || ""}
          onChange={(e) => onChange({ ...filters, status: e.target.value })}
        >
          <option value="">Todos los estados</option>
          {statuses.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
export function BookingDetails({
  state,
  booking: b,
  refresh,
  notify,
  onEdit,
  onClient,
  onMessage,
  onConversation,
  act,
}: {
  state: State;
  booking: Booking;
  refresh: (force?: boolean) => Promise<void>;
  notify: (s: string) => void;
  onEdit: () => void;
  onClient: () => void;
  onMessage: () => void;
  onConversation?: () => void;
  act: (b: Booking, status: Status) => Promise<void>;
}) {
  const c = state.clients.find((c) => c.id === b.clientId)!;
  const [note, setNote] = useState(b.internalNote);
  const [noteVersion, setNoteVersion] = useState(b.version);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState(false);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const saved = await api<Booking>("admin", {
        action: "change",
        data: { id: b.id, version: noteVersion, internalNote: note },
      });
      setNoteVersion(saved.version);
      await refresh(true);
      notify("Nota interna guardada.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="booking-detail-head">
        <span className="avatar large">
          {c.name
            .split(" ")
            .slice(0, 2)
            .map((n) => n[0])
            .join("")}
        </span>
        <div>
          <h2>{c.name}</h2>
          <TextLink onClick={onClient}>Abrir ficha del cliente</TextLink>
        </div>
        <Badge status={b.status} />
      </div>
      <div className="detail-facts">
        <div>
          <small>Servicio</small>
          <strong>{b.serviceName}</strong>
        </div>
        <div>
          <small>Profesional</small>
          <strong>
            {state.professionals.find((p) => p.id === b.professionalId)?.name}
          </strong>
        </div>
        <div>
          <small>Día y hora</small>
          <strong>
            {dateLabel(b.start, "dd MMM yyyy")} · {timeLabel(b.start)}
          </strong>
        </div>
        <div>
          <small>Duración y precio acordados</small>
          <strong>
            {b.duration} min · {money(b.price)}
          </strong>
        </div>
      </div>
      <div className="contact-line">
        <Phone size={15} />
        <span>{c.phone}</span>
        <button
          className="text-link"
          onClick={() =>
            copy(c.phone)
              .then(() => notify("Teléfono copiado."))
              .catch((e) => setError(e.message))
          }
        >
          <Copy size={13} />
          Copiar teléfono
        </button>
        <button className="text-link" onClick={onMessage}>
          <MessageCircle size={14} />
          WhatsApp
        </button>
        {onConversation && (
          <button className="text-link" onClick={onConversation}>
            <WhatsAppIcon size={14} />
            Ver conversación
          </button>
        )}
      </div>
      {b.customerNote && (
        <div className="info-box">
          <strong>Nota del cliente</strong>
          <p>{b.customerNote}</p>
        </div>
      )}
      <ErrorBox error={error} />
      <div className="booking-actions">
        {b.status === "pendiente" && (
          <button
            className="button primary"
            onClick={() => act(b, "confirmada")}
          >
            <Check size={16} />
            Confirmar
          </button>
        )}
        {["confirmada", "pendiente"].includes(b.status) && (
          <>
            <button className="button secondary" onClick={onEdit}>
              <CalendarDays size={16} />
              Reprogramar
            </button>
            <button
              className="button secondary"
              disabled={b.start > state.meta.now}
              title={
                b.start > state.meta.now
                  ? "Disponible cuando llegue la hora de la cita"
                  : undefined
              }
              onClick={() => act(b, "atendida")}
            >
              Marcar atendida
            </button>
            <button
              className="button secondary"
              disabled={b.start > state.meta.now}
              onClick={() => act(b, "no presentada")}
            >
              No presentada
            </button>
            <button className="button danger" onClick={() => setCancel(true)}>
              Cancelar
            </button>
          </>
        )}
        {["atendida", "no presentada"].includes(b.status) && (
          <button
            className="button secondary"
            onClick={() =>
              act(b, b.status === "atendida" ? "no presentada" : "atendida")
            }
          >
            Corregir asistencia:{" "}
            {b.status === "atendida" ? "no presentada" : "atendida"}
          </button>
        )}
      </div>
      <label className="field note-field">
        Nota interna
        <textarea
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(e) => {
            if (note === b.internalNote) setNoteVersion(b.version);
            setNote(e.target.value);
          }}
          placeholder="Preferencias y detalles de atención. Sin datos sensibles."
        />
      </label>
      <button
        className="button secondary small"
        onClick={save}
        disabled={busy || note === b.internalNote}
      >
        Guardar nota
      </button>
      <div className="history">
        <h3>
          <History size={16} />
          Historial de la cita
        </h3>
        {state.events
          .filter((e) => e.bookingId === b.id)
          .slice()
          .reverse()
          .map((e) => (
            <div className="history-item" key={e.id}>
              <span />
              <div>
                <strong>{e.action}</strong>
                <small>
                  {dateLabel(e.at, "dd MMM")} · {timeLabel(e.at)} · {e.actor}
                </small>
                {e.before && <p>Antes: {e.before}</p>}
                {e.after && <p>Después: {e.after}</p>}
              </div>
            </div>
          ))}
      </div>
      <Modal
        open={cancel}
        onClose={() => setCancel(false)}
        title="¿Cancelar esta cita?"
        description="El hueco quedará libre. La cita y su historial se conservarán."
      >
        <p>
          {c.name} · {dateLabel(b.start)} · {timeLabel(b.start)}
        </p>
        <div className="button-row">
          <button className="button secondary" onClick={() => setCancel(false)}>
            Conservar cita
          </button>
          <button
            className="button danger"
            onClick={async () => {
              await act(b, "cancelada");
              setCancel(false);
            }}
          >
            Sí, cancelar
          </button>
        </div>
      </Modal>
    </>
  );
}
export function ExportDialog({
  state,
  kind,
  initial,
  notify,
}: {
  state: State;
  kind: "bookings" | "clients";
  initial: Filters;
  notify: (s: string) => void;
}) {
  const [filters, setFilters] = useState(initial);
  const valid = Boolean(
    filters.from && filters.to && filters.from <= filters.to,
  );
  const table = exportTable(state, filters, kind);
  return (
    <>
      <FilterFields state={state} filters={filters} onChange={setFilters} />
      {!valid && (
        <ErrorBox error="La fecha inicial debe ser anterior o igual a la final." />
      )}
      <p className="export-count">
        {table.rows.length}{" "}
        {kind === "clients"
          ? "clientes únicos con citas que coinciden"
          : "citas que coinciden"}{" "}
        con los filtros.
      </p>
      <div className="export-columns">
        <strong>Columnas incluidas</strong>
        <p>{table.headers.join(" · ")}</p>
        <small>
          Sin notas internas, notas del cliente ni historial de cambios.
        </small>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {table.headers.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(0, 10).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="quiet">
        Vista previa de las primeras {Math.min(10, table.rows.length)} filas. La
        descarga incluye todas las coincidencias.
      </p>
      <div className="button-row">
        <button
          className="button primary"
          disabled={!valid || !table.rows.length}
          onClick={() => {
            download(
              `${kind === "clients" ? "clientes" : "citas"}-${filters.from}-${filters.to}.csv`,
              csv(table),
              "text/csv;charset=utf-8",
            );
            notify("CSV descargado para abrirlo en Excel.");
          }}
        >
          <ArrowDownToLine size={16} />
          Descargar CSV
        </button>
        <button
          className="button secondary"
          disabled={!valid || !table.rows.length}
          onClick={() =>
            copy(tsv({ ...table, rows: table.rows.slice(0, 10) }))
              .then(() => notify("Tabla visible copiada."))
              .catch((e) => notify(e.message))
          }
        >
          <Copy size={15} />
          Copiar tabla visible
        </button>
      </div>
    </>
  );
}
export function MessageComposer({
  value,
  onSave,
  notify,
}: {
  value: string;
  onSave: (text: string) => Promise<void>;
  notify: (s: string) => void;
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const live = usePanel().state.meta.whatsapp;
  return (
    <>
      <div className="simulation-label">
        <MessageCircle size={16} />
        {live ? "SE ENVIARÁ POR WHATSAPP" : "VISTA PREVIA · NO SE ENVIARÁ"}
      </div>
      <label className="field">
        Tu mensaje
        <textarea
          rows={6}
          value={text}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <ErrorBox error={error} />
      <div className="button-row">
        <button
          className="button primary"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave(text);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {live ? "Enviar por WhatsApp" : "Simular envío"}
        </button>
        <button
          className="button secondary"
          onClick={() =>
            copy(text)
              .then(() => notify("Mensaje copiado."))
              .catch((e) => setError(e.message))
          }
        >
          <Copy size={15} />
          Copiar mensaje
        </button>
      </div>
    </>
  );
}

/** Nueva cita con fecha, hora, profesional o cliente ya puestos. */
export function QuickBooking({
  prefill,
  onDone,
}: {
  prefill: Prefill;
  onDone: () => void;
}) {
  const { state, actions } = usePanel();
  const client = state.clients.find((c) => c.id === prefill.clientId);
  const today = dayKey(state.meta.now);
  const [professionalId, setProfessionalId] = useState(
    prefill.professionalId ||
      state.professionals.find((p) => p.active)?.id ||
      "",
  );
  const servicesFor = (pro: string) =>
    state.services.filter(
      (s) =>
        s.active &&
        state.assignments.some(
          (a) => a.professionalId === pro && a.serviceId === s.id,
        ),
    );
  const [serviceId, setServiceId] = useState(
    prefill.serviceId || servicesFor(professionalId)[0]?.id || "",
  );
  const [date, setDate] = useState(
    prefill.start ? dayKey(prefill.start) : today,
  );
  const [time, setTime] = useState(
    prefill.start ? timeLabel(prefill.start) : "",
  );
  const [name, setName] = useState(client?.name || "");
  const [phone, setPhone] = useState(client?.phone || "");
  const [privacy, setPrivacy] = useState(Boolean(client?.privacyConsent));
  const [source, setSource] = useState("teléfono");
  const [status, setStatus] = useState("confirmada");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const known = state.clients.find(
    (c) =>
      c.name.toLocaleLowerCase("es") === name.trim().toLocaleLowerCase("es"),
  );
  async function firstFree() {
    setError("");
    try {
      const q = new URLSearchParams({
        serviceId,
        professionalId,
        from: date < today ? today : date,
        days: "30",
      });
      const days = await api<AvailabilityDay[]>(`business-availability?${q}`);
      const slot = days.flatMap((d) => d.slots)[0];
      if (!slot) return setError("No hay huecos en los próximos 30 días.");
      setDate(dayKey(slot.start));
      setTime(timeLabel(slot.start));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!time) return setError("Elige una hora.");
    setBusy(true);
    setError("");
    try {
      await api("admin", {
        action: "book",
        data: {
          serviceId,
          professionalId,
          start: atTime(date, time),
          operationKey: uid(),
          client: {
            name,
            phone,
            email: "",
            privacyConsent: privacy,
            communicationConsent: false,
          },
          source,
          status,
        },
      });
      await actions.refresh();
      onDone();
      actions.notify("Cita guardada en la agenda.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="quick-booking" onSubmit={submit}>
      <div className="form-row">
        <label className="field">
          Profesional
          <select
            value={professionalId}
            onChange={(e) => {
              setProfessionalId(e.target.value);
              if (!servicesFor(e.target.value).some((s) => s.id === serviceId))
                setServiceId(servicesFor(e.target.value)[0]?.id || "");
            }}
          >
            {state.professionals
              .filter((p) => p.active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          Servicio
          <select
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
          >
            {servicesFor(professionalId).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.duration} min · {money(s.price)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-row">
        <label className="field">
          Día
          <input
            type="date"
            min={today}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label className="field">
          Hora
          <input
            type="time"
            step={900}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
      </div>
      <button type="button" className="text-link" onClick={firstFree}>
        <Search size={14} aria-hidden /> Buscar el primer hueco libre
      </button>
      <div className="form-row">
        <label className="field">
          Nombre del cliente
          <input
            list="known-clients"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              const match = state.clients.find(
                (c) =>
                  c.name.toLocaleLowerCase("es") ===
                  e.target.value.trim().toLocaleLowerCase("es"),
              );
              if (match) {
                setPhone(match.phone);
                setPrivacy(match.privacyConsent);
              }
            }}
            required
          />
          <datalist id="known-clients">
            {state.clients.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
        </label>
        <label className="field">
          Teléfono
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </label>
      </div>
      {!known?.privacyConsent && (
        <label className="check-field">
          <input
            type="checkbox"
            checked={privacy}
            onChange={(e) => setPrivacy(e.target.checked)}
          />
          El cliente acepta que guardemos sus datos para gestionar la cita.
        </label>
      )}
      <div className="form-row">
        <label className="field">
          Canal
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="teléfono">Teléfono</option>
            <option value="presencial">En persona</option>
            <option value="WhatsApp">WhatsApp</option>
            <option value="web">Web</option>
          </select>
        </label>
        <label className="field">
          Estado
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="confirmada">Confirmada</option>
            <option value="pendiente">Por confirmar</option>
          </select>
        </label>
      </div>
      <ErrorBox error={error} />
      <div className="button-row">
        <button className="button primary" disabled={busy}>
          Guardar cita
        </button>
        <button type="button" className="button secondary" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
