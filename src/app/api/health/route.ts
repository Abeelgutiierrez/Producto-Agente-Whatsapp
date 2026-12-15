import { NextResponse } from "next/server";
import { getStore } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Comprobación de salud para Docker / Easypanel / monitorización. */
export function GET() {
  try {
    getStore().db.prepare("SELECT 1").get();
    return NextResponse.json(
      { status: "ok" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503 });
  }
}
