"use client";
import { useEffect, useState } from "react";
import {
  CloudCheck,
  CloudOff,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/http";
import type { BackupOverview } from "@/server/backup/panel";

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const TONE: Record<BackupOverview["health"]["state"], "good" | "warn" | "bad"> =
  {
    ok: "good",
    "solo-local": "warn",
    desactivada: "warn",
    "sin-copias": "warn",
    atrasada: "bad",
    error: "bad",
  };

/** Copias de seguridad automáticas: estado y «Hacer copia ahora». */
export function Backups() {
  const [data, setData] = useState<BackupOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<BackupOverview>("backups")
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, []);
  async function run() {
    setBusy(true);
    setError("");
    try {
      setData(await api<BackupOverview>("backups", { action: "run" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const tone = data ? TONE[data.health.state] : "warn";
  const Icon =
    tone === "good" ? ShieldCheck : tone === "bad" ? ShieldAlert : CloudOff;
  return (
    <section
      className={`data-panel backups ${tone}`}
      aria-labelledby="backups-title"
      aria-busy={!data || busy}
    >
      <div>
        <h2 id="backups-title">
          <Icon size={17} aria-hidden /> Copias de seguridad automáticas
        </h2>
        {!data ? (
          <p>{error || "Consultando el estado de las copias…"}</p>
        ) : (
          <>
            <p
              className="backup-state"
              role={tone === "bad" ? "alert" : undefined}
            >
              {data.health.message}
            </p>
            <dl className="backup-facts">
              <div>
                <dt>Última copia</dt>
                <dd>
                  {data.last
                    ? `${dateTime(data.last.at)} · ${size(data.last.bytes)} · ${data.last.bookings} citas, ${data.last.clients} clientes`
                    : "Ninguna todavía"}
                </dd>
              </div>
              <div>
                <dt>Cuándo</dt>
                <dd>
                  {data.scheduled && data.time
                    ? `Cada día a las ${data.time}`
                    : "Copias automáticas desactivadas"}
                </dd>
              </div>
              <div>
                <dt>Dónde</dt>
                <dd>
                  En este servidor
                  {data.localCount ? ` (${data.localCount})` : ""}
                  {data.remote ? (
                    <>
                      {" "}
                      y en la nube
                      {data.remoteCount !== null
                        ? ` (${data.remoteCount})`
                        : ""}
                      {data.last?.uploadedAt ? (
                        <CloudCheck
                          size={14}
                          aria-label="última copia subida y comprobada"
                          className="backup-cloud-ok"
                        />
                      ) : null}
                    </>
                  ) : (
                    " · sin copia fuera del servidor"
                  )}
                </dd>
              </div>
              <div>
                <dt>Cifrado</dt>
                <dd>
                  {data.encrypted
                    ? "Sí (AES-256): sin la clave nadie puede leerlas"
                    : "No"}
                  {data.keyFingerprint ? (
                    <>
                      {" "}
                      · huella de la clave <code>{data.keyFingerprint}</code>
                    </>
                  ) : null}
                </dd>
              </div>
              {data.keyChanged ? (
                <div>
                  <dt>Clave cambiada</dt>
                  <dd className="backup-warning">
                    El {dateTime(data.keyChanged.at)}. Las copias anteriores
                    solo se abren con la clave antigua (huella{" "}
                    <code>{data.keyChanged.previous}</code>): consérvala.
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>Aviso si fallan</dt>
                <dd
                  className={
                    data.monitor?.ok === false ? "backup-warning" : undefined
                  }
                >
                  {!data.monitor
                    ? "Solo en este panel (configura BACKUP_PING_URL para recibir un email)"
                    : data.monitor.ok
                      ? "Por email, con el servicio de monitorización"
                      : `No se puede avisar al servicio de monitorización: ${data.monitor.error}`}
                </dd>
              </div>
              {data.retention ? (
                <div>
                  <dt>Se guardan</dt>
                  <dd>
                    {data.retention.daily} diarias, {data.retention.weekly}{" "}
                    semanales y {data.retention.monthly} mensuales
                  </dd>
                </div>
              ) : null}
            </dl>
            {error ? <p className="backup-error">{error}</p> : null}
          </>
        )}
      </div>
      <div className="button-row">
        <button
          className="button secondary"
          disabled={!data || busy}
          onClick={run}
        >
          {busy ? (
            <>
              <LoaderCircle className="spin" size={16} aria-hidden /> Haciendo
              copia…
            </>
          ) : (
            "Hacer copia ahora"
          )}
        </button>
      </div>
    </section>
  );
}
