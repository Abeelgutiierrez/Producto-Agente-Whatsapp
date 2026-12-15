import { NextRequest, NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { cookies } from "next/headers";
import { getStore } from "@/server/db";
import { SESSION_COOKIE, isSignedIn } from "@/server/auth";
import { clientIp, rateLimit } from "@/server/rate-limit";
import { availability } from "@/domain/availability";
import {
  createBooking,
  changeBooking,
  publicBooking,
  lookupBooking,
  updateClient,
  updateConfig,
  simulateMessage,
  emptyAgenda,
  loadSample,
  DomainError,
} from "@/domain/operations";
import {
  broadcast,
  conversationAction,
  escalate,
  manageTranscript,
  notifyWaitlist,
  recordConversation,
} from "@/domain/conversations";
import { dayKey, nextDay } from "@/domain/time";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
const HOUR = 60 * 60 * 1000;
/** Rutas que solo puede usar el panel del negocio (requieren sesión). */
const PANEL_ONLY = new Set([
  "business",
  "business-availability",
  "backup",
  "admin",
]);
async function signedIn() {
  return isSignedIn((await cookies()).get(SESSION_COOKIE)?.value);
}
const unauthorized = () =>
  json({ error: "Tu sesión ha caducado. Vuelve a entrar en el panel." }, 401);
/** Límite de escrituras públicas por IP (reservas, cambios, mensajes). */
function publicLimit(request: NextRequest) {
  const max = Number(process.env.PUBLIC_WRITES_PER_IP_HOUR) || 30;
  if (!rateLimit(`public:${clientIp(request.headers)}`, max, HOUR))
    throw new DomainError(
      "Hemos recibido demasiadas solicitudes desde tu conexión. Inténtalo dentro de un rato o llámanos.",
      429,
    );
}
function failure(error: unknown) {
  if (error instanceof ZodError)
    return json({ error: error.issues.map((i) => i.message).join(" ") }, 400);
  if (error instanceof DomainError)
    return json({ error: error.message }, error.status);
  console.error(
    "Error local de aplicación:",
    error instanceof Error ? error.message : "Error desconocido",
  );
  return json(
    {
      error:
        "No hemos podido guardar el cambio. Inténtalo de nuevo; tus datos no se han borrado.",
    },
    500,
  );
}
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const path = (await context.params).path.join("/");
    if (PANEL_ONLY.has(path) && !(await signedIn())) return unauthorized();
    const state = getStore().read();
    const q = request.nextUrl.searchParams;
    if (path === "config")
      return json({
        business: state.business,
        meta: state.meta,
        services: state.services.filter((s) => s.active),
        professionals: state.professionals.filter((p) => p.active),
      });
    if (path === "business")
      return json(
        q.get("revision") === String(state.meta.revision)
          ? { unchanged: true }
          : { ...state, operations: [] },
      );
    // Copia de seguridad completa en JSON (Configuración → Datos).
    if (path === "backup")
      return new NextResponse(JSON.stringify(state, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="copia-reservas-${dayKey(state.meta.now)}.json"`,
          "Cache-Control": "no-store",
        },
      });
    if (path === "availability" || path === "business-availability") {
      const serviceId = z.string().min(1).parse(q.get("serviceId"));
      const from = z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .parse(q.get("from") || dayKey(state.meta.now));
      const days = z.coerce
        .number()
        .int()
        .min(1)
        .max(61)
        .parse(q.get("days") || 7);
      // Exclusión de la cita en gestión solo después de verificar localizador y teléfono.
      const existing =
        path === "business-availability"
          ? state.bookings.find((b) => b.id === q.get("bookingId"))
          : q.get("code")
            ? lookupBooking(state, q.get("code")!, q.get("phone") || "")
            : undefined;
      return json(
        Array.from({ length: days }, (_, i) =>
          availability(
            state,
            serviceId,
            nextDay(from, i),
            q.get("professionalId") || undefined,
            existing?.id,
            existing,
          ),
        ),
      );
    }
    return json({ error: "No encontramos esa página." }, 404);
  } catch (error) {
    return failure(error);
  }
}
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== request.headers.get("host"))
      return json({ error: "Abre esta acción desde la aplicación." }, 403);
    const path = (await context.params).path.join("/");
    const body = await request.json();
    const panel = PANEL_ONLY.has(path);
    if (panel && !(await signedIn())) return unauthorized();
    if (!panel && path !== "manage") publicLimit(request);
    const store = getStore();
    const mutate = <T>(action: Parameters<typeof store.mutate<T>>[0]) =>
      store.mutate(action);
    if (path === "bookings")
      return json(
        mutate((state) => publicBooking(state, createBooking(state, body))),
        201,
      );
    // «Hablar con una persona» desde el chat: conversación escalada.
    if (path === "conversations")
      return json(
        mutate((state) => ({ id: escalate(state, body).id })),
        201,
      );
    if (path === "manage") {
      const credentials = z
        .object({
          code: z.string(),
          phone: z.string(),
          action: z.enum(["lookup", "change", "cancel"]).default("lookup"),
        })
        .parse(body);
      // Consultar con localizador y teléfono: limitado para evitar que se adivinen.
      if (!rateLimit(`manage:${clientIp(request.headers)}`, 30, HOUR))
        throw new DomainError(
          "Demasiados intentos. Espera un rato o llámanos para gestionar tu cita.",
          429,
        );
      if (credentials.action === "lookup") {
        const state = store.read();
        return json(
          publicBooking(
            state,
            lookupBooking(state, credentials.code, credentials.phone),
          ),
        );
      }
      return json(
        mutate((state) => {
          const original = lookupBooking(
            state,
            credentials.code,
            credentials.phone,
          );
          const changed = changeBooking(
            state,
            {
              ...body.change,
              id: original.id,
              ...(credentials.action === "cancel"
                ? { status: "cancelada" }
                : {}),
            },
            "Cliente",
          );
          const kind =
            credentials.action === "cancel" ? "cancelacion" : "cambio";
          recordConversation(state, {
            clientId: changed.clientId,
            bookingId: changed.id,
            status: kind,
            transcript: manageTranscript(kind, changed.code, changed.start),
          });
          return publicBooking(state, changed);
        }),
      );
    }
    if (path === "admin") {
      // Cambios de golpe, con confirmación escrita desde Configuración.
      if (body.action === "clear") {
        if (body.confirmation !== "VACIAR")
          throw new DomainError("Escribe VACIAR para borrar citas y clientes.");
        return json(store.replace((s) => emptyAgenda(s)).meta);
      }
      if (body.action === "sample") {
        if (body.confirmation !== "EJEMPLO")
          throw new DomainError(
            "Escribe EJEMPLO para cargar los datos de ejemplo.",
          );
        return json(store.replace((s) => loadSample(s)).meta);
      }
      return json(
        mutate((state) => {
          if (body.action === "book")
            return createBooking(state, body.data, "Negocio");
          if (body.action === "change") return changeBooking(state, body.data);
          if (body.action === "client") return updateClient(state, body.data);
          if (body.action === "config") return updateConfig(state, body.data);
          if (body.action === "message")
            return simulateMessage(state, body.data);
          if (body.action === "conversation")
            return conversationAction(state, body.data);
          if (body.action === "broadcast") return broadcast(state, body.data);
          if (body.action === "waitlist")
            return notifyWaitlist(state, body.data);
          throw new DomainError("Esta acción no está disponible.");
        }),
      );
    }
    return json({ error: "Acción no encontrada." }, 404);
  } catch (error) {
    return failure(error);
  }
}
