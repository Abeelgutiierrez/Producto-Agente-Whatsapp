"use client";
import { useMemo } from "react";
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  TriangleAlert,
} from "lucide-react";
import {
  healthVerdict,
  waitLabel,
  whatsappHealth,
  whatsappNow,
  type HealthState,
} from "@/domain/whatsapp-health";
import { WhatsAppIcon } from "../whatsapp-icon";
import { usePanel } from "./shared";

const ICON: Record<HealthState, typeof CircleCheck> = {
  ok: CircleCheck,
  atencion: TriangleAlert,
  problema: CircleAlert,
  "sin-datos": CircleDashed,
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Informes → ¿Funciona bien WhatsApp? (KAN-9) */
export function WhatsappHealthSection({
  from,
  to,
}: {
  from: string;
  to: string;
}) {
  const { state, actions } = usePanel();
  const now = useMemo(() => whatsappNow(state), [state]);
  const verdict = healthVerdict(now);
  const data = useMemo(
    () => whatsappHealth(state, from, to),
    [state, from, to],
  );
  const { agent, conversations: conv, outbox } = data;
  const Icon = ICON[verdict.state];
  const headline =
    verdict.state === "ok"
      ? agent.medianSeconds === null
        ? "Todo funciona."
        : `Todo funciona: el agente responde en ${waitLabel(agent.medianSeconds)} de media.`
      : verdict.state === "sin-datos"
        ? "Aún no ha escrito ningún cliente por WhatsApp."
        : `${verdict.reasons[0]}.`;
  const first =
    verdict.focus === "unanswered"
      ? now.unanswered[0]
      : verdict.focus === "waiting"
        ? now.waitingPerson[0]
        : undefined;
  const clientName = (id: string) =>
    state.clients.find((c) => c.id === id)?.name || "Un cliente";
  const alone = conv.resolvedAlonePct ?? 0;
  return (
    <section className="wa-health" aria-labelledby="wa-health-title">
      <header className="wa-health-head">
        <h2 id="wa-health-title">
          <WhatsAppIcon size={18} /> ¿Funciona bien WhatsApp?
        </h2>
        {!now.live && (
          <span className="wa-health-mode">
            WhatsApp aún no está conectado: son datos de ejemplo
          </span>
        )}
      </header>
      <div className={`wa-health-verdict is-${verdict.state}`} role="status">
        <Icon size={20} aria-hidden />
        <div>
          <p>{headline}</p>
          {verdict.reasons.length > 1 && (
            <ul>
              {verdict.reasons.slice(1).map((r) => (
                <li key={r}>{r}.</li>
              ))}
            </ul>
          )}
        </div>
        {first && verdict.state !== "ok" && (
          <button
            className="button secondary small"
            onClick={() => actions.openConversation(first.conversationId)}
          >
            Ver la conversación de {clientName(first.clientId).split(" ")[0]}
          </button>
        )}
      </div>
      <div className="wa-health-columns">
        <div className="wa-health-col">
          <h3>El agente</h3>
          <p className="wa-health-figure">
            <strong>{waitLabel(agent.medianSeconds)}</strong>
            <span>tarda en responder, de media</span>
          </p>
          <ul className="wa-health-facts">
            {agent.p90Seconds !== null && (
              <li>
                9 de cada 10 respuestas llegan en menos de{" "}
                {waitLabel(agent.p90Seconds)}
              </li>
            )}
            <li>
              {agent.answeredPct === null
                ? "Sin mensajes de clientes en este periodo"
                : `Responde al ${agent.answeredPct} % de los mensajes`}
            </li>
            {agent.unanswered > 0 && (
              <li className="is-warn">
                {plural(
                  agent.unanswered,
                  "mensaje se quedó",
                  "mensajes se quedaron",
                )}{" "}
                sin respuesta
              </li>
            )}
          </ul>
        </div>
        <div className="wa-health-col">
          <h3>Las conversaciones</h3>
          <p className="wa-health-figure">
            <strong>
              {conv.resolvedAlonePct ?? "—"}
              {conv.total ? " %" : ""}
            </strong>
            <span>las resuelve el agente sin ayuda</span>
          </p>
          {conv.total > 0 && (
            <div
              className="wa-health-split"
              role="img"
              aria-label={`${conv.resolvedAlone} resueltas por el agente y ${conv.escalated} con una persona`}
            >
              <span
                className="is-alone"
                style={{ flexGrow: alone || 0.0001 }}
              />
              <span
                className="is-person"
                style={{ flexGrow: 100 - alone || 0.0001 }}
              />
            </div>
          )}
          <ul className="wa-health-facts">
            <li>
              {plural(conv.total, "conversación", "conversaciones")}
              {conv.escalated ? `, ${conv.escalated} con una persona` : ""}
            </li>
            {conv.withOutcomePct !== null && (
              <li>
                El {conv.withOutcomePct} % acaba en una reserva, un cambio o una
                cancelación
              </li>
            )}
            {conv.outsideHours > 0 && (
              <li>
                {plural(conv.outsideHours, "empezó", "empezaron")} fuera de
                horario
              </li>
            )}
          </ul>
        </div>
        <div className="wa-health-col">
          <h3>Los mensajes que envías</h3>
          {outbox.total === 0 ? (
            <p className="wa-health-empty">
              {now.live
                ? "No se ha enviado ningún mensaje por WhatsApp en este periodo."
                : "Cuando conectes WhatsApp, aquí verás si tus confirmaciones, recordatorios y respuestas llegan y se leen."}
            </p>
          ) : (
            <>
              <ol
                className="wa-health-funnel"
                aria-label="Recorrido de los mensajes"
              >
                <li>
                  <strong>{outbox.sent}</strong>
                  <span>enviados</span>
                </li>
                <li
                  style={{ ["--w" as string]: `${outbox.deliveredPct ?? 0}%` }}
                >
                  <strong>{outbox.deliveredPct ?? 0} %</strong>
                  <span>entregados</span>
                </li>
                <li style={{ ["--w" as string]: `${outbox.readPct ?? 0}%` }}>
                  <strong>{outbox.readPct ?? 0} %</strong>
                  <span>leídos</span>
                </li>
              </ol>
              <ul className="wa-health-facts">
                {outbox.sendMinutes !== null && (
                  <li>
                    Salen en {waitLabel(outbox.sendMinutes * 60)} de media
                  </li>
                )}
                {outbox.pending > 0 && (
                  <li>
                    {plural(outbox.pending, "pendiente", "pendientes")} de
                    enviar
                  </li>
                )}
                {outbox.errors > 0 ? (
                  <li className="is-bad">
                    {plural(
                      outbox.errors,
                      "no se pudo enviar",
                      "no se pudieron enviar",
                    )}
                    {outbox.topErrors[0] && (
                      <small>
                        Motivo más frecuente: {outbox.topErrors[0].reason}
                      </small>
                    )}
                  </li>
                ) : (
                  <li>Ningún error de envío</li>
                )}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
