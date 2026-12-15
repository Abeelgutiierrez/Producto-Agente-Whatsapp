/**
 * Límite de peticiones en memoria por clave (normalmente la IP).
 * Suficiente para una instalación de un solo proceso; con varias réplicas
 * habría que moverlo a un almacén compartido.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 10_000)
    for (const [k, v] of buckets)
      if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  return true;
}
export function resetRateLimit(key: string) {
  buckets.delete(key);
}
export function clientIp(headers: Headers) {
  return (
    headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    headers.get("x-real-ip") ||
    "local"
  );
}
