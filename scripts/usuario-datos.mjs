// La consola del contenedor (Easypanel, docker exec) entra como root. Para que
// los scripts de copias no dejen archivos que la aplicación no pueda tocar,
// siguen con el usuario dueño de la carpeta de datos.
import fs from "node:fs";
import path from "node:path";

if (process.getuid?.() === 0 && process.env.DATABASE_PATH) {
  const folder = path.dirname(path.resolve(process.env.DATABASE_PATH));
  const owner = fs.statSync(folder, { throwIfNoEntry: false });
  if (owner?.uid) {
    process.setgroups([owner.gid]);
    process.setgid(owner.gid);
    process.setuid(owner.uid);
    // La consola puede venir sin umask: son datos de clientes, nada para otros.
    process.umask(0o077);
  }
}
