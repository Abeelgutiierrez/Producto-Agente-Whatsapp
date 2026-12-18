// Qué copias se conservan: todas las de las últimas 48 horas (así una copia
// manual hecha antes de un cambio no la sustituye la automática de esa noche),
// las últimas diarias, una por semana y una por mes (esquema «abuelo-padre-
// hijo»). Con los valores por defecto (14 / 8 / 12) hay ~34 copias que cubren
// un año. La más reciente no se borra nunca.
//
// Se ejecuta también fuera de Next.js (scripts/*.mjs): solo imports relativos .ts.

export type RetentionPolicy = {
  daily: number;
  weekly: number;
  monthly: number;
};
export const DEFAULT_RETENTION: RetentionPolicy = {
  daily: 14,
  weekly: 8,
  monthly: 12,
};

/** Horas en las que se guardan todas las copias, aunque haya varias el mismo día. */
export const RECENT_HOURS = 48;

/** Día, semana ISO y mes en la zona del negocio. */
function periods(date: Date, timeZone: string) {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(date)
    .split("-")
    .map(Number);
  const local = new Date(Date.UTC(y, m - 1, d));
  const weekday = local.getUTCDay() || 7;
  local.setUTCDate(local.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(local.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((local.getTime() - yearStart) / 86400000 + 1) / 7);
  return {
    day: `${y}-${m}-${d}`,
    week: `${local.getUTCFullYear()}-W${week}`,
    month: `${y}-${m}`,
  };
}

/**
 * Divide las copias en las que se conservan y las que sobran. Las que no tienen
 * fecha (archivos ajenos) no se tocan nunca.
 */
export function applyRetention<T extends { date: Date | null }>(
  backups: T[],
  policy: RetentionPolicy = DEFAULT_RETENTION,
  timeZone = "Europe/Madrid",
) {
  const dated = backups
    .filter((b): b is T & { date: Date } => b.date !== null)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const keep = new Set<T>();
  if (dated[0]) {
    const since = dated[0].date.getTime() - RECENT_HOURS * 3600_000;
    for (const backup of dated)
      if (backup.date.getTime() >= since) keep.add(backup);
  }
  for (const [unit, limit] of [
    ["day", policy.daily],
    ["week", policy.weekly],
    ["month", policy.monthly],
  ] as const) {
    const seen = new Set<string>();
    for (const backup of dated) {
      if (seen.size >= limit) break;
      const key = periods(backup.date, timeZone)[unit];
      if (seen.has(key)) continue;
      seen.add(key);
      // La copia más reciente de cada periodo.
      keep.add(backup);
    }
  }
  return {
    keep: dated.filter((b) => keep.has(b)),
    remove: dated.filter((b) => !keep.has(b)),
  };
}
