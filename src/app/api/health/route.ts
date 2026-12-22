import { NextResponse } from "next/server";
import { getStore } from "@/server/db";
import { backupOverview } from "@/server/backup/panel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Comprobación de salud para Docker / Easypanel / monitorización.
 * `backups` dice cómo van las copias (ok, atrasada, error, solo-local…) sin
 * afectar al código de respuesta: sirve para que un monitor externo avise.
 */
export function GET() {
  try {
    getStore().db.prepare("SELECT 1").get();
    return NextResponse.json(
      { status: "ok", backups: backupOverview().health.state },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503 });
  }
}
