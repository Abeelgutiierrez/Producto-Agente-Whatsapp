import { NextResponse } from "next/server";
import { getStore } from "@/server/db";
import { healthVerdict, whatsappNow } from "@/domain/whatsapp-health";
import { backupOverview } from "@/server/backup/panel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Comprobación de salud para Docker / Easypanel / monitorización.
 * `whatsapp` resume si el agente responde y los mensajes salen (ok, atencion,
 * problema, sin-datos o desactivado). No cambia el código de respuesta: sirve
 * para que un monitor externo avise buscando `"whatsapp":"problema"`.
 *
 * `backups` dice cómo van las copias (ok, atrasada, error, solo-local…) sin
 * afectar al código de respuesta: sirve para que un monitor externo avise.
 */
export function GET() {
  try {
    const store = getStore();
    store.db.prepare("SELECT 1").get();
    const state = store.read();
    const whatsapp = state.meta.whatsapp
      ? healthVerdict(whatsappNow(state)).state
      : "desactivado";
    return NextResponse.json(
      {
        status: "ok",
        whatsapp,
        backups: backupOverview().health.state,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503 });
  }
}
