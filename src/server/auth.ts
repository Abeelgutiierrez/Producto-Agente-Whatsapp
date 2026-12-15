import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Acceso al panel del negocio.
 *
 * - La contraseña está en `PANEL_PASSWORD`.
 * - La cookie guarda una caducidad firmada con HMAC. La clave de firma se
 *   deriva de `SESSION_SECRET` y de la contraseña: si cambia cualquiera de las
 *   dos, todas las sesiones abiertas dejan de valer.
 */
export const SESSION_COOKIE = "reservas_panel";
export const SESSION_DAYS = 30;

export const panelPassword = () => process.env.PANEL_PASSWORD || "";
const secret = () =>
  createHash("sha256")
    .update(`${process.env.SESSION_SECRET || ""}:${panelPassword()}`)
    .digest();
const sign = (payload: string) =>
  createHmac("sha256", secret()).update(payload).digest("base64url");

function same(a: string, b: string) {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y) && a.length === b.length;
}

export function checkPassword(candidate: string) {
  const password = panelPassword();
  return Boolean(password) && same(candidate, password);
}

export function createSession(now = Date.now()) {
  const expires = String(now + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return `${expires}.${sign(expires)}`;
}

export function isSignedIn(cookie: string | undefined, now = Date.now()) {
  if (!panelPassword() || !cookie) return false;
  const [expires, signature] = cookie.split(".");
  if (!expires || !signature || Number(expires) < now) return false;
  return same(signature, sign(expires));
}

/** Cookie segura solo cuando la petición llega por HTTPS (también tras un proxy). */
export function isHttps(url: URL, headers: Headers) {
  return (
    url.protocol === "https:" ||
    headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https"
  );
}
