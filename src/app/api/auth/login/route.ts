import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  checkPassword,
  createSession,
  isHttps,
} from "@/server/auth";
import { clientIp, rateLimit, resetRateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Redirección relativa: detrás de un proxy (Easypanel, Nginx…) request.url
// apunta a la dirección interna del contenedor.
const back = (query = "") =>
  new NextResponse(null, {
    status: 303,
    headers: { Location: `/panel${query}` },
  });

export async function POST(request: NextRequest) {
  const key = `login:${clientIp(request.headers)}`;
  // Como mucho 10 intentos fallidos cada 15 minutos por IP.
  if (!rateLimit(key, 10, 15 * 60 * 1000)) return back("?error=espera");
  const form = await request.formData().catch(() => null);
  if (!checkPassword(String(form?.get("password") || "")))
    return back("?error=1");
  resetRateLimit(key);
  const response = back();
  response.cookies.set({
    name: SESSION_COOKIE,
    value: createSession(),
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request.nextUrl, request.headers),
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  return response;
}
