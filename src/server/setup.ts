import { createSeed } from "@/domain/seed";
import { emptyAgenda } from "@/domain/operations";
import { sectors, type Sector, type State } from "@/domain/types";

/**
 * Datos con los que nace la instalación la primera vez que arranca.
 *
 * - `BUSINESS_NAME`: nombre del negocio.
 * - `BUSINESS_SECTOR`: clinica | taller | peluqueria | otro (servicios y roles
 *   de partida; todo se cambia después en Configuración).
 * - `SAMPLE_DATA=true`: carga clientes, citas e historial de ejemplo (útil para
 *   enseñar el panel). Por defecto la agenda empieza vacía.
 */
export function initialState(now: Date): State {
  const raw = (process.env.BUSINESS_SECTOR || "clinica").toLowerCase();
  const sector: Sector = (sectors as readonly string[]).includes(raw)
    ? (raw as Sector)
    : "clinica";
  const state = createSeed(now, sector, process.env.BUSINESS_NAME || undefined);
  state.meta.id = "negocio";
  state.meta.onboarded = true;
  if (process.env.SAMPLE_DATA !== "true") emptyAgenda(state);
  return state;
}
