"use client";
import { useMemo, useState } from "react";
import {
  BellRing,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  MessageCircle,
  Moon,
  Phone,
  Send,
  UserRound,
} from "lucide-react";
import {
  agentImpact,
  businessReport,
  byProfessional,
  duration,
  heatmap,
  periodRange,
  recommendations,
  trend,
  type PeriodKind,
  type Recommendation,
  type TrendPoint,
} from "@/domain/insights";
import { dateLabel, dayKey, daysBetween, money } from "@/domain/time";
import { ErrorBox, Modal, PageTitle } from "../ui";
import { WhatsAppIcon } from "../whatsapp-icon";
import { WhatsappHealthSection } from "./whatsapp-health";
import { Delta, Simulated, capitalize, outgoing, usePanel } from "./shared";

type Kind = PeriodKind | "custom";
const KINDS: { id: Kind; label: string }[] = [
  { id: "week", label: "Semana" },
  { id: "month", label: "Mes" },
  { id: "quarter", label: "Trimestre" },
  { id: "custom", label: "Personalizado" },
];

const TABS = [
  ["trend", "Tendencia"],
  ["heat", "Ocupación"],
  ["team", "Equipo"],
  ["sources", "Servicios y canales"],
] as const;

export function Insights() {
  const { state } = usePanel();
  const today = dayKey(state.meta.now);
  const [kind, setKind] = useState<Kind>("month");
  const [offset, setOffset] = useState(0);
  const [custom, setCustom] = useState(periodRange("month", 0, today));
  const [report, setReport] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("trend");
  const range = kind === "custom" ? custom : periodRange(kind, offset, today);
  const valid =
    Boolean(range.from && range.to) &&
    range.from <= range.to &&
    daysBetween(range.from, range.to).length <= 366;
  const from = valid ? range.from : today;
  const to = valid ? range.to : today;
  const impact = useMemo(() => agentImpact(state, from, to), [state, from, to]);
  const biz = useMemo(() => businessReport(state, from, to), [state, from, to]);
  const series = useMemo(() => trend(state, from, to), [state, from, to]);
  const heat = useMemo(() => heatmap(state, from, to), [state, from, to]);
  const team = useMemo(
    () => byProfessional(state, from, to),
    [state, from, to],
  );
  const recs = useMemo(
    () => recommendations(state, from, to),
    [state, from, to],
  );
  const data = biz.current;
  const label = `${dateLabel(from, "d MMM")} – ${dateLabel(to, "d MMM yyyy")}`;
  return (
    <div className="insights-v2">
      <PageTitle
        title="Informes"
        description={label}
        action={
          <div className="insights-actions">
            <div className="period-bar">
              <div className="segmented" role="group" aria-label="Periodo">
                {KINDS.map((k) => (
                  <button
                    key={k.id}
                    className={kind === k.id ? "selected" : ""}
                    aria-pressed={kind === k.id}
                    onClick={() => {
                      setKind(k.id);
                      setOffset(0);
                      if (k.id === "custom") setCustom(range);
                    }}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
              {kind === "custom" ? (
                <div className="period-custom">
                  <label>
                    Desde
                    <input
                      type="date"
                      value={custom.from}
                      onChange={(e) =>
                        setCustom({ ...custom, from: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Hasta
                    <input
                      type="date"
                      value={custom.to}
                      onChange={(e) =>
                        setCustom({ ...custom, to: e.target.value })
                      }
                    />
                  </label>
                </div>
              ) : (
                <div className="date-navigation">
                  <button
                    className="icon-button"
                    aria-label="Periodo anterior"
                    onClick={() => setOffset(offset + 1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <strong>
                    {offset === 0 ? "Hasta hoy" : `${offset} atrás`}
                  </strong>
                  <button
                    className="icon-button"
                    aria-label="Periodo siguiente"
                    disabled={offset === 0}
                    onClick={() => setOffset(offset - 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              )}
            </div>
            <button
              className="button secondary small"
              onClick={() => setReport(true)}
            >
              <WhatsAppIcon size={16} /> Resumen por WhatsApp
            </button>
          </div>
        }
      />
      {!valid ? (
        <ErrorBox error="Elige un periodo válido de hasta un año." />
      ) : (
        <>
          <div className="insights-top">
            <section className="impact" aria-labelledby="impact-title">
              <h2 id="impact-title">
                <WhatsAppIcon size={18} /> El impacto del agente
              </h2>
              <div className="impact-grid">
                <div>
                  <span>Reservas del agente</span>
                  <strong>{impact.bookings}</strong>
                  <small>{impact.sharePct} % del total</small>
                  <Delta value={impact.change.bookings} />
                </div>
                <div>
                  <span>Fuera de horario</span>
                  <strong>{impact.outsideHoursPct} %</strong>
                  <small>
                    <Moon size={12} aria-hidden /> El {impact.outsideHoursPct} %
                    te habrían llegado con la persiana bajada.
                  </small>
                  <Delta value={impact.change.outsideHours} />
                </div>
                <div>
                  <span>Reservado por el agente</span>
                  <strong>{money(impact.revenue)}</strong>
                  <small>Suma de precios de sus reservas</small>
                  <Delta value={impact.change.revenue} />
                </div>
                <div>
                  <span>Tiempo de recepción ahorrado</span>
                  <strong>{duration(impact.minutesSaved)}</strong>
                  <small>
                    {impact.callsSaved} conversaciones sin pasar por nadie
                  </small>
                  <Delta value={impact.change.minutesSaved} />
                </div>
              </div>
            </section>
            <div className="kpi-grid">
              <Kpi
                label="Citas"
                value={data.count}
                delta={biz.change.count}
                help="Citas no canceladas del periodo frente al periodo anterior de igual duración."
              />
              <Kpi
                label="Ingresos previstos"
                value={money(data.revenue)}
                delta={biz.change.revenue}
                help="Suma de precios acordados de citas atendidas y confirmadas. No equivale a contabilidad ni a cobros reales."
              />
              <Kpi
                label="Ocupación"
                value={`${data.occupancy} %`}
                delta={biz.change.occupancy}
                help="Minutos de servicio de citas no canceladas / minutos de horario tras bloqueos. No mide asistencia."
              />
              <Kpi
                label="Clientes nuevos"
                value={data.fresh}
                delta={biz.change.fresh}
                help="Clientes sin visita atendida anterior a su primera cita del periodo."
              />
              <Kpi
                label="Tasa de repetición"
                value={`${data.repeatRate} %`}
                delta={biz.change.repeatRate}
                help="Clientes del periodo que ya habían venido antes."
              />
              <Kpi
                label="Ausencias"
                value={money(data.missesValue)}
                delta={biz.change.missesValue}
                invert
                help={`${data.misses} citas sin presentarse. Importe de esas citas.`}
              />
            </div>
          </div>
          <WhatsappHealthSection from={from} to={to} />
          <div className="insights-bottom">
            <div className="insights-tabbed">
              <div
                className="segmented tab-switch"
                role="group"
                aria-label="Detalle"
              >
                {TABS.map(([id, label]) => (
                  <button
                    key={id}
                    className={tab === id ? "selected" : ""}
                    aria-pressed={tab === id}
                    onClick={() => setTab(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {tab === "trend" && (
                <TrendChart
                  points={series.current}
                  previous={series.previous}
                  bucket={series.bucket}
                />
              )}
              {tab === "heat" && <Heatmap heat={heat} />}
              {tab === "team" && (
                <section className="panel" aria-labelledby="team-title">
                  <div className="panel-heading">
                    <h2 id="team-title">Por profesional</h2>
                  </div>
                  <div
                    className="table-scroll"
                    tabIndex={0}
                    role="region"
                    aria-label="Tabla por profesional"
                  >
                    <table className="team-table">
                      <thead>
                        <tr>
                          <th scope="col">Profesional</th>
                          <th scope="col">Citas</th>
                          <th scope="col">Horas</th>
                          <th scope="col">Ocupación</th>
                          <th scope="col">Ingresos</th>
                        </tr>
                      </thead>
                      <tbody>
                        {team.map((p) => (
                          <tr key={p.id}>
                            <th scope="row">
                              <i
                                className="chip-dot"
                                style={{ background: p.color }}
                              />
                              {p.name}
                            </th>
                            <td>{p.count}</td>
                            <td>{p.hours.toLocaleString("es-ES")}</td>
                            <td>
                              <span className="occupancy-bar">
                                <span
                                  style={{
                                    width: `${Math.min(p.occupancy, 100)}%`,
                                  }}
                                />
                              </span>
                              {p.occupancy} %
                            </td>
                            <td>{money(p.revenue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              {tab === "sources" && (
                <div className="insights-two">
                  <section className="panel" aria-labelledby="services-title">
                    <div className="panel-heading">
                      <h2 id="services-title">Servicios</h2>
                    </div>
                    <div className="bar-list">
                      {data.serviceCounts.map((s) => (
                        <div key={s.id}>
                          <div>
                            <span>{s.name}</span>
                            <strong>{s.count} citas</strong>
                          </div>
                          <div className="bar-track">
                            <span
                              style={{
                                width: `${data.count ? (s.count / data.count) * 100 : 0}%`,
                                background: s.color,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                  <section className="panel" aria-labelledby="sources-title">
                    <div className="panel-heading">
                      <h2 id="sources-title">Por dónde llegan</h2>
                    </div>
                    <div className="bar-list">
                      {data.sources.map((s) => (
                        <div key={s.name}>
                          <div>
                            <span className="source-name">
                              {s.name === "WhatsApp" ? (
                                <WhatsAppIcon size={15} />
                              ) : s.name === "teléfono" ? (
                                <Phone size={15} aria-hidden />
                              ) : s.name === "presencial" ? (
                                <UserRound size={15} aria-hidden />
                              ) : (
                                <CalendarDays size={15} aria-hidden />
                              )}
                              {s.name === "WhatsApp"
                                ? "WhatsApp · agente"
                                : capitalize(s.name)}
                            </span>
                            <strong>
                              {s.count} ·{" "}
                              {data.count
                                ? Math.round((s.count / data.count) * 100)
                                : 0}{" "}
                              %
                            </strong>
                          </div>
                          <div className="bar-track">
                            <span
                              className={
                                s.name === "WhatsApp" ? "is-agent" : ""
                              }
                              style={{
                                width: `${data.count ? (s.count / data.count) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
            <section className="recs-panel" aria-labelledby="recs-title">
              <h2 id="recs-title" className="section-heading">
                <Lightbulb size={18} aria-hidden /> Qué puedes hacer ahora
              </h2>
              <div className="recommendation-list">
                {recs.map((r) => (
                  <RecommendationCard key={r.id} r={r} />
                ))}
              </div>
            </section>
          </div>
        </>
      )}
      <Modal
        open={report}
        onClose={() => setReport(false)}
        title="Resumen mensual por WhatsApp"
        description="Así te llegaría cada mes al móvil."
      >
        <MonthlyReport />
      </Modal>
    </div>
  );
}

function RecommendationCard({ r }: { r: Recommendation }) {
  const { state, actions } = usePanel();
  const [done, setDone] = useState(false);
  async function run() {
    const a = r.action;
    if (a.kind === "segment") actions.goClients(a.segment);
    else if (a.kind === "agenda")
      actions.goAgenda({ date: a.date, serviceId: a.serviceId });
    else if (a.kind === "offer") {
      const sent = await actions.admin<{ sent: number }>("broadcast", {
        clientIds: a.clientIds,
        kind: "Oferta de huecos",
        text: a.text,
      });
      if (sent) {
        setDone(true);
        actions.notify(
          outgoing(
            state,
            `Oferta en cola de WhatsApp para ${sent.sent} clientes.`,
            `Oferta enviada a ${sent.sent} clientes (simulado, no se envía nada).`,
          ),
        );
      }
    } else {
      setDone(true);
      actions.notify(
        outgoing(
          state,
          "Los recordatorios se envían solos por WhatsApp antes de cada cita.",
          "Recordatorio 24 h antes activado (simulado, no se envía nada).",
        ),
      );
    }
  }
  return (
    <article className="recommendation">
      <strong className="recommendation-figure">{r.figure}</strong>
      <h3>{r.title}</h3>
      <p>{r.text}</p>
      <button
        className={`button ${done ? "secondary" : "primary"} small`}
        disabled={done}
        onClick={run}
      >
        {r.action.kind === "offer" ? (
          <Send size={14} aria-hidden />
        ) : r.action.kind === "reminder" ? (
          <BellRing size={14} aria-hidden />
        ) : null}
        {done ? "Hecho ✓" : r.action.label}
      </button>
    </article>
  );
}

function Kpi({
  label,
  value,
  delta,
  help,
  invert,
}: {
  label: string;
  value: string | number;
  delta: number | null;
  help: string;
  invert?: boolean;
}) {
  return (
    <div className="metric kpi-v2">
      <div className="metric-label">
        {label}
        <details className="help">
          <summary aria-label={`Cómo se calcula: ${label}`}>i</summary>
          <p>{help}</p>
        </details>
      </div>
      <strong>{value}</strong>
      <Delta value={delta} invert={invert} />
    </div>
  );
}

/** Citas o ingresos del periodo (línea), el anterior (punteada) y lo del agente (área). */
function TrendChart({
  points,
  previous,
  bucket,
}: {
  points: TrendPoint[];
  previous: TrendPoint[];
  bucket: "day" | "week";
}) {
  const [measure, setMeasure] = useState<"count" | "revenue">("count");
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 220;
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  const value = (p: TrendPoint) => (measure === "count" ? p.count : p.revenue);
  const agent = (p: TrendPoint) =>
    measure === "count" ? p.agentCount : p.agentRevenue;
  const max = Math.max(1, ...points.map(value), ...previous.map(value));
  const step = (W - pad.l - pad.r) / Math.max(1, points.length - 1);
  const x = (i: number) => pad.l + i * step;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const path = (list: TrendPoint[], get: (p: TrendPoint) => number) =>
    list.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(get(p))}`).join(" ");
  const area = `${path(points, agent)} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const fmt = (v: number) => (measure === "count" ? String(v) : money(v));
  const ticks = [0, 0.5, 1].map((k) => Math.round(max * k));
  const every = Math.ceil(points.length / 8);
  const name = measure === "count" ? "Citas" : "Ingresos";
  const h = hover === null ? null : points[hover];
  return (
    <section className="panel trend" aria-labelledby="trend-title">
      <div className="panel-heading">
        <h2 id="trend-title">
          {name} por {bucket === "day" ? "día" : "semana"}
        </h2>
        <div className="segmented small" role="group" aria-label="Medida">
          <button
            className={measure === "count" ? "selected" : ""}
            aria-pressed={measure === "count"}
            onClick={() => setMeasure("count")}
          >
            Citas
          </button>
          <button
            className={measure === "revenue" ? "selected" : ""}
            aria-pressed={measure === "revenue"}
            onClick={() => setMeasure("revenue")}
          >
            Ingresos
          </button>
        </div>
      </div>
      <div className="trend-legend" aria-hidden>
        <span>
          <i className="lg-current" /> Este periodo
        </span>
        <span>
          <i className="lg-previous" /> Periodo anterior
        </span>
        <span>
          <i className="lg-agent" /> Por el agente
        </span>
      </div>
      <div className="trend-wrap">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-labelledby="trend-svg-title"
          onMouseLeave={() => setHover(null)}
        >
          <title id="trend-svg-title">
            {name} por {bucket === "day" ? "día" : "semana"}: este periodo
            frente al anterior y la parte reservada por el agente. Tabla con los
            datos a continuación.
          </title>
          {ticks.map((t) => (
            <g key={t}>
              <line
                className="grid"
                x1={pad.l}
                x2={W - pad.r}
                y1={y(t)}
                y2={y(t)}
              />
              <text
                className="axis"
                x={pad.l - 6}
                y={y(t) + 4}
                textAnchor="end"
              >
                {measure === "count" ? t : `${Math.round(t / 100)} €`}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % every === 0 ? (
              <text
                key={p.from}
                className="axis"
                x={x(i)}
                y={H - 8}
                textAnchor="middle"
              >
                {p.label}
              </text>
            ) : null,
          )}
          <path className="trend-agent" d={area} />
          <path
            className="trend-previous"
            d={path(previous.slice(0, points.length), value)}
          />
          <path className="trend-current" d={path(points, value)} />
          {h && hover !== null && (
            <g>
              <line
                className="crosshair"
                x1={x(hover)}
                x2={x(hover)}
                y1={pad.t}
                y2={y(0)}
              />
              <circle
                className="trend-dot"
                cx={x(hover)}
                cy={y(value(h))}
                r={4.5}
              />
            </g>
          )}
          {points.map((p, i) => (
            <rect
              key={p.from}
              x={x(i) - step / 2}
              y={pad.t}
              width={Math.max(step, 6)}
              height={H - pad.t - pad.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {h && hover !== null && (
          <div
            className="chart-tooltip"
            style={{ left: `${(x(hover) / W) * 100}%` }}
            role="status"
          >
            <strong>{h.label}</strong>
            <span>
              {name}: {fmt(value(h))}
            </span>
            <span>Por el agente: {fmt(agent(h))}</span>
            {previous[hover] && (
              <span>Periodo anterior: {fmt(value(previous[hover]))}</span>
            )}
          </div>
        )}
      </div>
      <table className="sr-only">
        <caption>
          {name} por {bucket === "day" ? "día" : "semana"}
        </caption>
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">{name}</th>
            <th scope="col">Por el agente</th>
            <th scope="col">Periodo anterior</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.from}>
              <th scope="row">{p.label}</th>
              <td>{fmt(value(p))}</td>
              <td>{fmt(agent(p))}</td>
              <td>{previous[i] ? fmt(value(previous[i])) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Heatmap({ heat }: { heat: ReturnType<typeof heatmap> }) {
  const { actions } = usePanel();
  return (
    <section className="panel heat" aria-labelledby="heat-title">
      <div className="panel-heading">
        <h2 id="heat-title">Ocupación por día y hora</h2>
      </div>
      <div
        className="table-scroll"
        tabIndex={0}
        role="region"
        aria-label="Mapa de calor de ocupación"
      >
        <table className="heat-table">
          <thead>
            <tr>
              <td />
              {heat.hours.map((h) => (
                <th key={h} scope="col">
                  {h}h
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heat.rows.map((row) => (
              <tr key={row.weekday}>
                <th scope="row">{capitalize(row.label)}</th>
                {row.cells.map((c) => (
                  <td key={c.hour}>
                    {c.pct === null ? (
                      <span className="heat-cell is-closed">
                        <span className="sr-only">Cerrado</span>
                      </span>
                    ) : (
                      <button
                        className="heat-cell"
                        style={{ "--k": c.pct / 100 } as React.CSSProperties}
                        title={`${capitalize(row.label)} ${c.hour}:00 · ${c.pct} % ocupado`}
                        aria-label={`${capitalize(row.label)} a las ${c.hour}:00, ${c.pct} % ocupado. Ver en la agenda`}
                        onClick={() => actions.goAgenda({ date: row.date })}
                      >
                        {c.pct}
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="heat-scale" aria-hidden>
        <span>0 %</span>
        <i />
        <span>100 %</span>
      </div>
    </section>
  );
}

/** Vista previa del resumen que recibiría el dueño (simulado). */
function MonthlyReport() {
  const { state } = usePanel();
  const today = dayKey(state.meta.now);
  const { from, to } = periodRange("month", 0, today);
  const impact = agentImpact(state, from, to);
  const biz = businessReport(state, from, to);
  const top = recommendations(state, from, to)[0];
  const lines = [
    `📅 ${biz.current.count} citas en los últimos 30 días`,
    `💶 ${money(biz.current.revenue)} previstos`,
    `🤖 El agente hizo el ${impact.sharePct} % de las reservas (${impact.bookings})`,
    `🌙 ${impact.outsideHoursPct} % llegaron fuera de horario`,
    top ? `💡 ${top.title}` : "💡 Todo en orden este mes",
  ];
  return (
    <div className="report-preview">
      <div className="wa-thread compact">
        <div className="wa-msg wa-in">
          <div className="wa-bubble">
            <strong>Resumen de {state.business.name}</strong>
            {"\n"}
            {lines.join("\n")}
            <span className="wa-time">09:00</span>
          </div>
        </div>
      </div>
      <p className="report-note">
        <MessageCircle size={14} aria-hidden /> Te llegaría el día 1 de cada
        mes. <Simulated>Vista previa · aún no se envía</Simulated>
      </p>
    </div>
  );
}
