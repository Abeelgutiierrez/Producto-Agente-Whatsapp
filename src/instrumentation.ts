/**
 * Se ejecuta una vez al arrancar el servidor (Next.js), antes de atender
 * peticiones: aplica una restauración preparada y arranca las copias
 * automáticas de la base de datos.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startBackups } = await import("./server/backup/scheduler");
  startBackups();
}
