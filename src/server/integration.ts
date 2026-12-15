import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Integración con n8n (WhatsApp).
 *
 * - n8n llama a `/api/v1/*` con `Authorization: Bearer <INTEGRATION_API_KEY>`.
 * - Cuando el panel deja mensajes en la bandeja de salida, la aplicación avisa
 *   a `N8N_WEBHOOK_URL` (si está definida) para que n8n los recoja al momento.
 *   El aviso no lleva datos personales: solo cuántos mensajes esperan.
 */
export const integrationKey = () => process.env.INTEGRATION_API_KEY || "";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Comprueba la cabecera Authorization (`Bearer <clave>`) o `X-API-Key`. */
export function checkApiKey(headers: Headers) {
  const key = integrationKey();
  if (!key) return false;
  const auth = headers.get("authorization") || "";
  const candidate = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : headers.get("x-api-key") || "";
  return Boolean(candidate) && timingSafeEqual(digest(candidate), digest(key));
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastPending = 0;

/**
 * Avisa a n8n de que hay mensajes pendientes. Agrupa los avisos de un mismo
 * segundo y nunca bloquea ni hace fallar la operación del panel.
 */
export function notifyOutbox(pending: number) {
  const url = process.env.N8N_WEBHOOK_URL;
  if (!url) return;
  lastPending = pending;
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (process.env.N8N_WEBHOOK_SECRET)
      headers["X-Webhook-Secret"] = process.env.N8N_WEBHOOK_SECRET;
    fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        evento: "salida_pendiente",
        pendientes: lastPending,
        fecha: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    }).catch((error) =>
      console.error(
        "No se ha podido avisar a n8n:",
        error instanceof Error ? error.message : error,
      ),
    );
  }, 1000);
}
