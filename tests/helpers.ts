import { Store } from "@/server/db";
import { createSeed } from "@/domain/seed";

/** Lunes 7 de septiembre de 2026 a las 10:00 (Madrid): fecha fija de las pruebas. */
export const REFERENCE = new Date("2026-09-07T08:00:00Z");

/** Almacén con reloj fijo y datos de ejemplo (clientes, citas e historial). */
export function sampleStore(file = ":memory:", now = REFERENCE) {
  return new Store(file, {
    clock: () => now,
    initial: (date) => createSeed(date),
  });
}
