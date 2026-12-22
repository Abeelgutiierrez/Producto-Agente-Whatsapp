"use client";
import { useRef, useState } from "react";
import { FileUp, LoaderCircle } from "lucide-react";
import type { ImportReport } from "@/domain/import";
import { csv } from "@/domain/export";
import { api, download } from "@/lib/http";
import { ErrorBox, Modal } from "./ui";

/**
 * Lee el archivo como texto. Excel en español suele guardar el CSV en
 * Windows-1252: si no es UTF-8 válido, se vuelve a leer con esa codificación.
 */
async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Importación inicial de pacientes y citas (Configuración → Datos). */
export function DataImport({
  refresh,
  notify,
}: {
  refresh: (force?: boolean) => Promise<void>;
  notify: (s: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    setFile(null);
    setReport(null);
    setError("");
    if (input.current) input.current.value = "";
  }
  async function choose(selected: File | undefined) {
    if (!selected) return;
    setError("");
    setReport(null);
    if (selected.size > 2_000_000) {
      setFile({ name: selected.name, text: "" });
      setError(
        "El archivo es demasiado grande (máximo 2 MB). Divídelo en varios.",
      );
      return;
    }
    const text = await readText(selected);
    setFile({ name: selected.name, text });
    setBusy(true);
    try {
      setReport(
        await api<ImportReport>("import", {
          mode: "preview",
          fileName: selected.name,
          text,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const done = await api<ImportReport>("import", {
        mode: "apply",
        fileName: file.name,
        text: file.text,
      });
      await refresh(true);
      close();
      notify(
        `Importados ${plural(done.clients.created, "paciente nuevo", "pacientes nuevos")} y ${plural(done.bookings.created, "cita", "citas")}.${done.errors.length ? ` ${plural(done.errors.length, "fila no se ha importado", "filas no se han importado")}.` : ""}`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function downloadErrors() {
    if (!report) return;
    download(
      `filas-no-importadas-${file?.name.replace(/\.[^.]+$/, "") || "archivo"}.csv`,
      csv({
        headers: ["Fila", "Motivo"],
        rows: report.errors.map((e) => [String(e.row), e.message]),
      }),
      "text/csv;charset=utf-8",
    );
  }

  const nothing =
    report &&
    report.clients.created +
      report.clients.updated +
      report.bookings.created ===
      0;
  return (
    <>
      <section className="data-panel" aria-labelledby="import-title">
        <div>
          <h2 id="import-title">Importar pacientes y citas</h2>
          <p>
            Para empezar con los pacientes y las citas futuras de tu programa
            anterior. Guarda la lista como CSV (en Excel: Archivo → Guardar como
            → CSV) con, al menos, las columnas Nombre y Teléfono; para las
            citas, también Fecha, Hora y Servicio. Antes de guardar verás qué
            entra, y no se envía ningún mensaje a los pacientes.
          </p>
        </div>
        <div className="button-row">
          <label className="button secondary">
            <FileUp size={16} aria-hidden /> Elegir archivo CSV
            <input
              ref={input}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              onChange={(e) => choose(e.target.files?.[0])}
            />
          </label>
        </div>
      </section>
      <Modal
        open={Boolean(file)}
        onClose={close}
        wide
        title="Importar pacientes y citas"
        description={file ? `Archivo: ${file.name}` : undefined}
      >
        {busy && !report ? (
          <p role="status">
            <LoaderCircle size={16} className="spin" aria-hidden /> Revisando el
            archivo…
          </p>
        ) : null}
        {report ? (
          <div className="import-report" role="status">
            <p>
              Hemos leído {plural(report.rows, "fila", "filas")}. Si importas,
              pasará esto:
            </p>
            <ul>
              <li>
                <strong>
                  {plural(
                    report.clients.created,
                    "paciente nuevo",
                    "pacientes nuevos",
                  )}
                </strong>
                {report.clients.updated
                  ? `, ${plural(report.clients.updated, "paciente que ya estaba se completa", "pacientes que ya estaban se completan")} (correo o permiso de comunicaciones)`
                  : ""}
                {report.clients.existing
                  ? `, ${plural(report.clients.existing, "ya estaba", "ya estaban")} y no cambian`
                  : ""}
                .
              </li>
              <li>
                <strong>
                  {plural(
                    report.bookings.created,
                    "cita futura",
                    "citas futuras",
                  )}
                </strong>
                {report.bookings.existing
                  ? `, ${plural(report.bookings.existing, "ya estaba", "ya estaban")} en la agenda`
                  : ""}
                {report.bookings.past
                  ? `, ${plural(report.bookings.past, "cita pasada no se importa", "citas pasadas no se importan")}`
                  : ""}
                {report.bookings.cancelled
                  ? `, ${plural(report.bookings.cancelled, "cancelada no se importa", "canceladas no se importan")}`
                  : ""}
                .
              </li>
            </ul>
            {report.errors.length ? (
              <div className="import-errors">
                <p>
                  <strong>
                    {plural(
                      report.errors.length,
                      "fila no se importará",
                      "filas no se importarán",
                    )}
                  </strong>
                  . Puedes corregir el archivo y volver a importarlo: lo que ya
                  esté dentro no se duplica.
                </p>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Fila</th>
                      <th scope="col">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.errors.slice(0, 8).map((e) => (
                      <tr key={e.row}>
                        <td>{e.row}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button
                  className="button secondary small"
                  onClick={downloadErrors}
                >
                  {report.errors.length === 1
                    ? "Descargar la fila con su motivo"
                    : `Descargar las ${report.errors.length} filas con su motivo`}
                </button>
              </div>
            ) : null}
            <p className="import-note">
              Antes de importar se hace una copia de seguridad. Las citas
              importadas no envían confirmación; sí recibirán el recordatorio
              habitual por WhatsApp.
            </p>
          </div>
        ) : null}
        <ErrorBox error={error} />
        <div className="button-row">
          <button className="button secondary" onClick={close}>
            Cancelar
          </button>
          <button
            className="button primary"
            disabled={busy || !report || Boolean(nothing)}
            onClick={apply}
          >
            {busy && report
              ? "Importando…"
              : nothing
                ? "No hay nada nuevo que importar"
                : "Importar"}
          </button>
        </div>
      </Modal>
    </>
  );
}
