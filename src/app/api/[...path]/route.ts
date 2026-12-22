import { NextRequest, NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { cookies } from "next/headers";
import { getStore } from "@/server/db";
import { SESSION_COOKIE, isSignedIn } from "@/server/auth";
import { availability } from "@/domain/availability";
import {
  createBooking,
  changeBooking,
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
  notifyWaitlist,
} from "@/domain/conversations";
import { dayKey, nextDay } from "@/domain/time";
import { anonymizeClient, clientData } from "@/domain/privacy";
import {
  backupBeforeImport,
  backupNow,
  backupOverview,
} from "@/server/backup/panel";
import { IMPORT_MAX_BYTES, importData } from "@/domain/import";
const importInput = z.object({
  mode: z.enum(["preview", "apply"]),
  fileName: z.string().max(200).default("archivo.csv"),
  text: z
    .string()
    .min(1, "El archivo está vacío.")
    .max(IMPORT_MAX_BYTES, "El archivo es demasiado grande (máximo 2 MB)."),
});
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
/**
 * API interna del panel del negocio: todas las rutas requieren sesión.
 * La integración con n8n (WhatsApp) va aparte, en /api/v1 con clave de API.
 */
async function signedIn() {
  return isSignedIn((await cookies()).get(SESSION_COOKIE)?.value);
}
const unauthorized = () =>
  json({ error: "Tu sesión ha caducado. Vuelve a entrar en el panel." }, 401);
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
    if (!(await signedIn())) return unauthorized();
    // Estado de las copias de seguridad automáticas (Configuración → Datos).
    if (path === "backups") return json(backupOverview());
    const store = getStore();
    const q = request.nextUrl.searchParams;
    // Sondeo del panel: si no ha cambiado nada, no se lee todo el negocio.
    if (path === "business" && q.get("revision") === String(store.revision()))
      return json({ unchanged: true });
    const state = store.read();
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
    // Datos de un cliente (derecho de acceso, RGPD).
    if (path === "client-data") {
      const data = clientData(state, z.string().min(1).parse(q.get("id")));
      return new NextResponse(JSON.stringify(data, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="datos-cliente-${dayKey(state.meta.now)}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (path === "business-availability") {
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
      // Al reprogramar, la cita actual no bloquea su propio hueco.
      const existing = state.bookings.find((b) => b.id === q.get("bookingId"));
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
    if (!(await signedIn())) return unauthorized();
    if (path === "backups") {
      if (body.action !== "run")
        throw new DomainError("Esta acción no está disponible.");
      return json(await backupNow());
    }
    // Importación inicial de pacientes y citas (Configuración → Datos).
    if (path === "import") {
      const input = importInput.parse(body);
      const store = getStore();
      if (input.mode === "preview")
        return json(
          importData(structuredClone(store.read()), input.text, input.fileName),
        );
      // Se comprueba antes de copiar: si el archivo no vale, no se hace la copia.
      importData(structuredClone(store.read()), input.text, input.fileName);
      const backup = await backupBeforeImport();
      if (!backup.ok) throw new DomainError(backup.error, 503);
      const report = store.mutate((state) =>
        importData(state, input.text, input.fileName),
      );
      return json({ ...report, backup: backup.file });
    }
    const store = getStore();
    const mutate = <T>(action: Parameters<typeof store.mutate<T>>[0]) =>
      store.mutate(action);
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
          if (body.action === "anonymize")
            return anonymizeClient(state, body.data);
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
