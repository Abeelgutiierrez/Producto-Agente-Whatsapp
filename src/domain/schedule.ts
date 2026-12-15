import type { State } from "./types";
import { atTime, dayKey, zoned } from "./time";

/** true si a esa hora no hay nadie del equipo con horario de apertura. */
export function isOutsideHours(state: State, at: string) {
  const date = dayKey(at);
  const weekday = zoned(at).getDay();
  const t = Date.parse(at);
  return !state.schedules.some(
    (s) =>
      s.weekday === weekday &&
      state.professionals.some((p) => p.id === s.professionalId && p.active) &&
      t >= Date.parse(atTime(date, s.startTime)) &&
      t < Date.parse(atTime(date, s.endTime)),
  );
}
