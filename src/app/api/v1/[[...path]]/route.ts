import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getStore } from "@/server/db";
import { checkApiKey, integrationKey } from "@/server/integration";
import { DomainError, messageText } from "@/domain/operations";
import type { OutboxItem } from "@/domain/types";
import {
  availabilityView,
  bookingView,
  businessInfo,
  cancelWhatsAppBooking,
  clientView,
  createWhatsAppBooking,
  findBooking,
  logMessages,
  outboxView,
  rescheduleWhatsAppBooking,
} from "@/domain/integration";
import {
  acknowledge,
  deliveryStatus,
  pendingOutbox,
  pruneOutbox,
  queueReminders,
} from "@/domain/outbox";
import { applyRetention, retentionMonths } from "@/domain/privacy";

/**
 * API de integración para n8n (WhatsApp). Documentación: docs/API-N8N.md.
 * Autenticación: `Authorization: Bearer <INTEGRATION_API_KEY>`.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, codigo: string, mensaje: string) =>
  json({ error: { codigo, mensaje } }, status);

const ENDPOINTS = [
  "GET  /api/v1/negocio",
  "GET  /api/v1/disponibilidad?servicio=&desde=&dias=&profesional=",
  "GET  /api/v1/clientes/{telefono}",
  "GET  /api/v1/citas/{codigo}?telefono=",
  "POST /api/v1/citas",
  "POST /api/v1/citas/{codigo}/cambiar",
  "POST /api/v1/citas/{codigo}/cancelar",
  "POST /api/v1/mensajes",
  "GET  /api/v1/salida?limite=",
  "POST /api/v1/salida/{id}",
  "POST /api/v1/salida/estado",
];

function failure(error: unknown) {
  if (error instanceof ZodError)
    return fail(
      400,
      "datos_no_validos",
      error.issues
        .map((i) => `${i.path.join(".") || "petición"}: ${i.message}`)
        .join(" "),
    );
  if (error instanceof DomainError) {
    const codes: Record<number, string> = {
      400: "no_permitido",
      403: "no_permitido",
      404: "no_encontrado",
      409: "conflicto",
      429: "demasiadas_peticiones",
    };
    return fail(error.status, codes[error.status] || "error", error.message);
  }
  console.error(
    "Error en la API de integración:",
    error instanceof Error ? error.message : error,
  );
  return fail(500, "error_interno", "Error interno. Reintenta la petición.");
}

function guard(request: NextRequest) {
  if (!integrationKey())
    return fail(
      503,
      "integracion_desactivada",
      "Define INTEGRATION_API_KEY para activar la API de integración.",
    );
  if (!checkApiKey(request.headers))
    return fail(401, "no_autorizado", "Clave de API ausente o incorrecta.");
  return null;
}

const deliveryView = (item: OutboxItem) => ({
  id: item.id,
  estado: item.status,
  intentos: item.attempts,
  whatsappId: item.waId ?? null,
  entregado: item.deliveredAt ?? null,
  leido: item.readAt ?? null,
});

type Context = { params: Promise<{ path?: string[] }> };
const reminderHours = () => {
  const value = Number(process.env.REMINDER_HOURS ?? 24);
  return Number.isFinite(value) ? value : 24;
};

export async function GET(request: NextRequest, context: Context) {
  const denied = guard(request);
  if (denied) return denied;
  try {
    const [resource, id] = (await context.params).path || [];
    const q = Object.fromEntries(request.nextUrl.searchParams);
    const store = getStore();
    if (resource === "negocio") return json(businessInfo(store.read()));
    if (resource === "disponibilidad")
      return json(availabilityView(store.read(), q));
    if (resource === "clientes" && id)
      return json(clientView(store.read(), decodeURIComponent(id)));
    if (resource === "citas" && id) {
      const state = store.read();
      return json(bookingView(state, findBooking(state, id, q.telefono || "")));
    }
    if (resource === "salida") {
      const limit = Math.min(Math.max(Number(q.limite) || 50, 1), 200);
      // Antes de entregar la bandeja se añaden los recordatorios que tocan.
      const items = store.mutate((state) => {
        queueReminders(state, reminderHours(), (b) =>
          messageText(state, b, "reminder"),
        );
        pruneOutbox(state);
        applyRetention(state, retentionMonths());
        return pendingOutbox(state, limit).map((m) => outboxView(state, m.id));
      });
      return json({ mensajes: items });
    }
    if (!resource)
      return json({
        api: "ANAX Reservas · integración",
        version: 1,
        documentacion: "docs/API-N8N.md",
        endpoints: ENDPOINTS,
      });
    return fail(404, "no_encontrado", "Ruta no encontrada.");
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  const denied = guard(request);
  if (denied) return denied;
  try {
    const [resource, id, action] = (await context.params).path || [];
    const body = await request.json().catch(() => {
      throw new DomainError("El cuerpo debe ser JSON.");
    });
    const store = getStore();
    if (resource === "citas" && !id)
      return json(
        store.mutate((s) => createWhatsAppBooking(s, body)),
        201,
      );
    if (resource === "citas" && id && action === "cancelar")
      return json(store.mutate((s) => cancelWhatsAppBooking(s, id, body)));
    if (resource === "citas" && id && action === "cambiar")
      return json(store.mutate((s) => rescheduleWhatsAppBooking(s, id, body)));
    if (resource === "mensajes")
      return json(
        store.mutate((s) => logMessages(s, body)),
        201,
      );
    if (resource === "salida" && id === "estado")
      return json(
        store.mutate((s) => {
          const item = deliveryStatus(s, body);
          return deliveryView(item);
        }),
      );
    if (resource === "salida" && id)
      return json(
        store.mutate((s) => {
          const item = acknowledge(s, id, body);
          return deliveryView(item);
        }),
      );
    return fail(404, "no_encontrado", "Ruta no encontrada.");
  } catch (error) {
    return failure(error);
  }
}
