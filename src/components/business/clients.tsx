"use client";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpDown,
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageCircle,
  Search,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Client } from "@/domain/types";
import {
  SEGMENT_LABELS,
  SEGMENT_SINGULAR,
  clientSummary,
  reactivation,
  segmentIds,
  segments,
  type ClientRow,
  type Segment,
} from "@/domain/insights";
import { dateLabel, money, timeLabel } from "@/domain/time";
import { api, copy } from "@/lib/http";
import { Badge, Empty, ErrorBox, Modal, PageTitle } from "../ui";
import { WhatsAppIcon } from "../whatsapp-icon";
import {
  Avatar,
  ConversationChip,
  Simulated,
  outgoing,
  capitalize,
  firstName,
  flashClass,
  useFlash,
  usePanel,
} from "./shared";

const PAGE = 50;
const normalize = (s: string) =>
  s.toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "");
type SortKey = "name" | "last" | "upcoming" | "visits" | "spend";
const DEFAULT_TEMPLATE =
  "Hola {nombre} 👋 Hace tiempo que no te vemos por {negocio}. Esta semana tenemos huecos libres: ¿te reservo uno? Contesta a este mensaje y te lo dejo listo.";

export function SegmentChip({ segment }: { segment: Segment | null }) {
  if (!segment) return null;
  return (
    <span className={`seg-chip seg-${segment}`}>
      {SEGMENT_SINGULAR[segment]}
    </span>
  );
}

export function Clients({
  segment,
  setSegment,
  onExport,
}: {
  segment: Segment;
  setSegment: (s: Segment) => void;
  onExport: () => void;
}) {
  const { state, actions } = usePanel();
  const flash = useFlash();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({
    key: "name",
    dir: 1,
  });
  const [limit, setLimit] = useState(PAGE);
  const [campaign, setCampaign] = useState<ClientRow[] | null>(null);
  const data = useMemo(() => segments(state), [state]);
  const rows = useMemo(() => {
    const q = normalize(query);
    const digits = query.replace(/\D/g, "");
    const value = (r: ClientRow): string | number => {
      if (sort.key === "name") return normalize(r.client.name);
      if (sort.key === "last") return r.last?.start || "";
      if (sort.key === "upcoming") return r.upcoming?.start || "~";
      if (sort.key === "visits") return r.visits;
      return r.spend;
    };
    return data.rows
      .filter(
        (r) =>
          (segment === "todos" || r.segments.includes(segment)) &&
          (!q ||
            normalize(r.client.name).includes(q) ||
            (digits.length >= 3 && r.client.phone.includes(digits))),
      )
      .sort((a, b) => {
        // Los clientes que acaban de llegar, primero.
        const fresh =
          Number(flash.has(b.client.id)) - Number(flash.has(a.client.id));
        if (fresh) return fresh;
        const x = value(a);
        const y = value(b);
        return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
      });
  }, [data, segment, query, sort, flash]);
  const risk = reactivation(
    data.rows,
    segment === "riesgo" || segment === "perdidos" ? segment : undefined,
  );
  const showReactivation =
    segment === "riesgo" ||
    segment === "perdidos" ||
    (segment === "todos" && risk.rows.length > 5);
  const header = (key: SortKey, label: string) => (
    <th
      scope="col"
      aria-sort={
        sort.key === key
          ? sort.dir === 1
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      <button
        className="sort-button"
        onClick={() =>
          setSort({
            key,
            dir:
              sort.key === key
                ? (-sort.dir as 1 | -1)
                : key === "name"
                  ? 1
                  : -1,
          })
        }
      >
        {label}
        {sort.key === key ? (
          sort.dir === 1 ? (
            <ChevronUp size={13} aria-hidden />
          ) : (
            <ChevronDown size={13} aria-hidden />
          )
        ) : (
          <ArrowUpDown size={12} aria-hidden />
        )}
      </button>
    </th>
  );
  return (
    <div className="clients-page">
      <PageTitle
        title="Clientes"
        description={`${data.counts.todos} clientes · ${data.counts.nuevos} nuevos este mes`}
        action={
          <button className="button secondary" onClick={onExport}>
            <ArrowDownToLine size={16} aria-hidden />
            Exportar
          </button>
        }
      />
      <div className="chips segment-chips" role="group" aria-label="Segmentos">
        {segmentIds.map((id) => (
          <button
            key={id}
            className={`chip ${segment === id ? "selected" : ""}`}
            aria-pressed={segment === id}
            onClick={() => {
              setSegment(id);
              setLimit(PAGE);
            }}
          >
            {SEGMENT_LABELS[id]}
            <span className="chip-count">{data.counts[id]}</span>
          </button>
        ))}
      </div>
      {showReactivation && risk.rows.length > 0 && (
        <div className="reactivation">
          <span className="reactivation-icon" aria-hidden>
            <Send size={18} />
          </span>
          <p>
            <strong>
              {risk.rows.length} clientes llevan más de{" "}
              {segment === "perdidos" ? 90 : 60} días sin venir
            </strong>{" "}
            (≈ {money(risk.value)} en visitas habituales).
          </p>
          <button
            className="button primary"
            onClick={() => setCampaign(risk.rows)}
          >
            <WhatsAppIcon size={15} /> Enviarles un WhatsApp
          </button>
        </div>
      )}
      <label className="search-field client-search">
        <Search size={17} aria-hidden />
        <input
          aria-label="Buscar cliente"
          placeholder="Buscar por nombre o teléfono…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(PAGE);
          }}
        />
      </label>
      {rows.length ? (
        <div className="panel client-table-wrap">
          <table className="client-table">
            <thead>
              <tr>
                {header("name", "Nombre")}
                <th scope="col" className="col-phone">
                  Teléfono
                </th>
                {header("last", "Última visita")}
                {header("upcoming", "Próxima cita")}
                {header("visits", "Visitas")}
                {header("spend", "Gasto total")}
                <th scope="col" className="col-origin">
                  Origen
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((r) => (
                <tr
                  key={r.client.id}
                  className={`${flashClass(flash.get(r.client.id)).trim()}`}
                >
                  <th scope="row">
                    <button
                      className="client-name-button"
                      onClick={() => actions.openClient(r.client.id)}
                    >
                      <Avatar name={r.client.name} />
                      <span>
                        <strong>{r.client.name}</strong>
                        <SegmentChip segment={r.primary} />
                      </span>
                    </button>
                  </th>
                  <td className="col-phone">{r.client.phone}</td>
                  <td className="col-last" data-label="Última visita">
                    {r.last ? dateLabel(r.last.start, "d MMM yyyy") : "—"}
                  </td>
                  <td className="col-upcoming" data-label="Próxima cita">
                    {r.upcoming
                      ? dateLabel(r.upcoming.start, "EEE d MMM")
                      : "—"}
                  </td>
                  <td className="col-num col-visits" data-label="Visitas">
                    {r.visits}
                  </td>
                  <td className="col-num col-spend" data-label="Gasto">
                    {money(r.spend)}
                  </td>
                  <td className="col-origin">
                    {r.fromAgent ? (
                      <span
                        className="origin-agent"
                        title="Llegó por el agente de WhatsApp"
                      >
                        <WhatsAppIcon size={14} />
                        <span className="sr-only">Agente de WhatsApp</span>
                      </span>
                    ) : (
                      <span className="quiet">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <button
              className="button secondary small load-more"
              onClick={() => setLimit(limit + PAGE)}
            >
              Cargar más ({rows.length - limit})
            </button>
          )}
        </div>
      ) : (
        <Empty
          title="No encontramos coincidencias"
          text="Prueba con otro nombre o teléfono, o elige otro segmento."
        />
      )}
      <Modal
        open={Boolean(campaign)}
        onClose={() => setCampaign(null)}
        title="Enviar un WhatsApp"
        description={`${campaign?.length || 0} destinatarios · simulación, no se envía nada.`}
        wide
      >
        {campaign && (
          <Campaign recipients={campaign} onDone={() => setCampaign(null)} />
        )}
      </Modal>
    </div>
  );
}

function Campaign({
  recipients,
  onDone,
}: {
  recipients: ClientRow[];
  onDone: () => void;
}) {
  const { state, actions } = usePanel();
  const [text, setText] = useState(
    DEFAULT_TEMPLATE.replace("{negocio}", state.business.name),
  );
  const [busy, setBusy] = useState(false);
  const sample = recipients[0]?.client;
  return (
    <div className="campaign">
      <label className="field">
        Mensaje
        <textarea
          rows={4}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <small>{"{nombre}"} se cambia por el nombre de cada cliente.</small>
      </label>
      <div className="campaign-preview">
        <span className="campaign-label">Vista previa · {sample?.name}</span>
        <div className="wa-thread compact">
          <div className="wa-msg wa-out">
            <div className="wa-bubble">
              {sample
                ? text.replace(/\{nombre\}/g, firstName(sample.name))
                : text}
            </div>
          </div>
        </div>
      </div>
      <p className="campaign-to">
        Para:{" "}
        {recipients
          .slice(0, 6)
          .map((r) => firstName(r.client.name))
          .join(", ")}
        {recipients.length > 6 && ` y ${recipients.length - 6} más`}
      </p>
      <div className="button-row">
        <button
          className="button primary"
          disabled={busy || text.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            const r = await actions.admin<{ sent: number }>("broadcast", {
              clientIds: recipients.map((x) => x.client.id),
              kind: "Reactivación",
              text,
            });
            setBusy(false);
            if (r) {
              onDone();
              actions.notify(
                outgoing(
                  state,
                  `WhatsApp en cola para ${r.sent} clientes. Queda registrado en su ficha.`,
                  `WhatsApp enviado a ${r.sent} clientes (simulado). Queda registrado en su ficha.`,
                ),
              );
            }
          }}
        >
          <Send size={15} aria-hidden />{" "}
          {outgoing(state, "Enviar", "Enviar (simulado)")} a {recipients.length}
        </button>
        <Simulated />
      </div>
    </div>
  );
}

/** Ficha del cliente en un panel lateral (pantalla completa en móvil). */
export function ClientDrawer({
  client: c,
  onClose,
}: {
  client: Client;
  onClose: () => void;
}) {
  const { state, actions } = usePanel();
  const summary = clientSummary(state, c);
  const row = useMemo(
    () => segments(state).rows.find((r) => r.client.id === c.id),
    [state, c.id],
  );
  const [form, setForm] = useState({ ...c });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [erase, setErase] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const anonymized = Boolean(c.anonymizedAt);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  const count = (list: string[]) => {
    const m = new Map<string, number>();
    list.forEach((x) => m.set(x, (m.get(x) || 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const attended = summary.bookings.filter((b) => b.status === "atendida");
  const usualService = count(attended.map((b) => b.serviceName));
  const usualPro = count(attended.map((b) => b.professionalId));
  const timeline = [
    ...summary.bookings.map((b) => ({
      at: b.start,
      kind: "booking" as const,
      b,
    })),
    ...state.conversations
      .filter((x) => x.clientId === c.id)
      .map((x) => ({ at: x.startedAt, kind: "chat" as const, x })),
    ...state.messages
      .filter((m) => m.clientId === c.id && !m.bookingId)
      .map((m) => ({ at: m.at, kind: "message" as const, m })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  async function anonymize() {
    setBusy(true);
    setError("");
    try {
      await api("admin", {
        action: "anonymize",
        data: { id: c.id, confirmation },
      });
      setErase(false);
      setConfirmation("");
      await actions.refresh();
      actions.notify("Datos del cliente anonimizados.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("admin", { action: "client", data: form });
      await actions.refresh();
      actions.notify("Ficha de cliente guardada.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className="drawer" aria-labelledby="drawer-title">
      <div className="drawer-head">
        <Avatar name={c.name} large />
        <div>
          <h2 id="drawer-title">{c.name}</h2>
          <p>
            {c.phone}
            {c.phone && (
              <button
                className="icon-button small"
                aria-label="Copiar teléfono"
                onClick={() =>
                  copy(c.phone)
                    .then(() => actions.notify("Teléfono copiado."))
                    .catch((e) => setError(e.message))
                }
              >
                <Copy size={13} />
              </button>
            )}
          </p>
          <SegmentChip segment={row?.primary || null} />
        </div>
        <button
          className="icon-button drawer-close"
          aria-label="Cerrar"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="drawer-facts">
        <div>
          <small>Cliente desde</small>
          <strong>
            {capitalize(dateLabel(row?.firstVisit || c.createdAt, "MMM yyyy"))}
          </strong>
        </div>
        <div>
          <small>Gasto total</small>
          <strong>{money(row?.spend || 0)}</strong>
        </div>
        <div>
          <small>Ticket medio</small>
          <strong>{money(row?.avgTicket || 0)}</strong>
        </div>
        <div>
          <small>Visitas</small>
          <strong>{summary.visits}</strong>
        </div>
        <div>
          <small>Servicio habitual</small>
          <strong>{usualService || "Por conocer"}</strong>
        </div>
        <div>
          <small>Profesional habitual</small>
          <strong>
            {state.professionals.find((p) => p.id === usualPro)?.name || "—"}
          </strong>
        </div>
        <div>
          <small>Ausencias / cancelaciones</small>
          <strong>
            {summary.misses} / {summary.cancellations}
          </strong>
        </div>
      </div>
      {anonymized ? (
        <div className="drawer-notice" role="note">
          <ShieldCheck size={16} aria-hidden />
          <p>
            Datos personales anonimizados el{" "}
            {dateLabel(c.anonymizedAt!, "d MMM yyyy")}. Se conservan sus citas
            pasadas, sin nombre ni notas, para los informes.
          </p>
        </div>
      ) : (
        <>
          <div className="button-row drawer-actions">
            <button
              className="button primary small"
              onClick={() => actions.newBooking({ clientId: c.id })}
            >
              <CalendarPlus size={15} aria-hidden /> Nueva cita para este
              cliente
            </button>
            <button
              className="button secondary small"
              onClick={() => actions.message(undefined, c)}
            >
              <MessageCircle size={15} aria-hidden /> Enviar WhatsApp
            </button>
          </div>
          <ErrorBox error={error} />
          <label className="field">
            Notas internas
            <textarea
              rows={3}
              maxLength={2000}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
            <small>Preferencias de atención. Sin datos sensibles.</small>
          </label>
          <details className="drawer-edit">
            <summary>Editar datos de contacto</summary>
            <div className="form-row">
              <label className="field">
                Nombre
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="field">
                Teléfono
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </label>
            </div>
            <label className="field">
              Correo electrónico
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                checked={form.communicationConsent}
                onChange={(e) =>
                  setForm({ ...form, communicationConsent: e.target.checked })
                }
              />
              Consiente recibir comunicaciones del negocio.
            </label>
          </details>
          <button
            className="button secondary small"
            disabled={busy}
            onClick={save}
          >
            Guardar ficha
          </button>
          <details className="drawer-edit">
            <summary>Protección de datos (RGPD)</summary>
            <p className="drawer-help">
              Descarga todo lo que se guarda de este cliente o, si lo pide,
              anonimiza sus datos. Las citas pasadas se conservan sin datos
              personales.
            </p>
            <div className="button-row">
              <a
                className="button secondary small"
                href={`/api/client-data?id=${encodeURIComponent(c.id)}`}
                download
              >
                <ArrowDownToLine size={15} aria-hidden /> Descargar sus datos
              </a>
              <button
                className="button danger small"
                onClick={() => {
                  setError("");
                  setErase(true);
                }}
              >
                Anonimizar cliente
              </button>
            </div>
          </details>
        </>
      )}
      <Modal
        open={erase}
        onClose={() => setErase(false)}
        title="¿Anonimizar a este cliente?"
        description="Se borran su nombre, teléfono, correo, notas, conversaciones y mensajes. Sus citas pasadas se conservan sin datos personales. No se puede deshacer."
      >
        <label className="field">
          Escribe ANONIMIZAR para confirmar
          <input
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            autoComplete="off"
          />
        </label>
        <ErrorBox error={error} />
        <div className="button-row">
          <button className="button secondary" onClick={() => setErase(false)}>
            Cancelar
          </button>
          <button
            className="button danger"
            disabled={busy || confirmation !== "ANONIMIZAR"}
            onClick={anonymize}
          >
            Sí, anonimizar
          </button>
        </div>
      </Modal>
      <div className="history">
        <h3>Historial · {timeline.length}</h3>
        <ol className="client-timeline">
          {timeline.slice(0, all ? undefined : 12).map((item) =>
            item.kind === "booking" ? (
              <li key={item.b.id}>
                <button
                  className="timeline-row"
                  onClick={() => actions.openBooking(item.b.id)}
                >
                  <CalendarDays size={14} aria-hidden />
                  <span>
                    {dateLabel(item.b.start, "dd MMM yyyy")} ·{" "}
                    {timeLabel(item.b.start)}
                    <small>
                      {item.b.serviceName}
                      {item.b.source === "WhatsApp" && " · por el agente"}
                    </small>
                  </span>
                  <Badge status={item.b.status} />
                </button>
              </li>
            ) : item.kind === "chat" ? (
              <li key={item.x.id}>
                <button
                  className="timeline-row is-chat"
                  onClick={() => actions.openConversation(item.x.id)}
                >
                  <WhatsAppIcon size={14} />
                  <span>
                    {dateLabel(item.x.startedAt, "dd MMM yyyy")} ·{" "}
                    {timeLabel(item.x.startedAt)}
                    <small>Conversación · Ver chat</small>
                  </span>
                  <ConversationChip status={item.x.status} />
                </button>
              </li>
            ) : (
              <li key={item.m.id}>
                <div className="timeline-row is-message">
                  <Send size={14} aria-hidden />
                  <span>
                    {dateLabel(item.m.at, "dd MMM yyyy")} · {item.m.kind}
                    <small>{item.m.text}</small>
                  </span>
                  <span className="simulated">{item.m.status}</span>
                </div>
              </li>
            ),
          )}
        </ol>
        {timeline.length > 12 && (
          <button className="text-link" onClick={() => setAll(!all)}>
            {all ? "Ver menos" : `Ver todo (${timeline.length})`}
          </button>
        )}
      </div>
    </aside>
  );
}
