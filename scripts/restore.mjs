// Restaurar una copia de seguridad. Ver docs/COPIAS-DE-SEGURIDAD.md.
//
//   node scripts/restore.mjs --lista               copias locales y en la nube
//   node scripts/restore.mjs --huella              huella de BACKUP_ENCRYPTION_KEY
//                                                  (para compararla con la guardada)
//   node scripts/restore.mjs --comprobar <copia>   abre y comprueba una copia (no toca nada)
//   node scripts/restore.mjs <copia>               la deja preparada: se aplica al
//                                                  reiniciar la aplicación
//   node scripts/restore.mjs --cancelar            anula la restauración preparada
//   node scripts/restore.mjs <copia> --aplicar-ya  restaura ahora (SOLO con la
//                                                  aplicación parada; sin Docker)
//   node scripts/restore.mjs --exportar <copia> <archivo.db>
//                                                  descifra una copia a un .db
//
// <copia> es «ultima», el nombre de una copia local, «nube:<nombre>» o una ruta.
import "./usuario-datos.mjs";
import { keyFingerprint } from "../src/server/backup/archive.ts";
import { backupConfig } from "../src/server/backup/config.ts";
import { localBackups, remoteBackups } from "../src/server/backup/run.ts";
import {
  applyPendingRestore,
  cancelRestore,
  prepareRestore,
  verifyBackup,
} from "../src/server/backup/restore.ts";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const source = args.find((a) => !a.startsWith("--"));
const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;
const describe = (r) =>
  `${r.origin}${r.date ? ` (${r.date.toISOString()})` : ""}\n` +
  `  Esquema v${r.summary.schemaVersion} · ${r.summary.clients} clientes · ` +
  `${r.summary.bookings} citas · ${r.summary.conversations} conversaciones · ` +
  `revisión ${r.summary.revision}`;

try {
  const config = backupConfig();
  if (flag("--huella")) {
    console.log(
      config.encryptionKey
        ? `Huella de la clave de cifrado: ${keyFingerprint(config.encryptionKey)}`
        : "No hay BACKUP_ENCRYPTION_KEY definida.",
    );
  } else if (flag("--lista")) {
    console.log(`Copias locales (${config.dir}):`);
    for (const b of localBackups(config)) console.log(`  ${b.name}`);
    if (config.remote) {
      console.log(
        `Copias en la nube (${config.remote.bucket}/${config.remote.prefix}):`,
      );
      for (const b of await remoteBackups(config))
        console.log(
          `  nube:${b.key.slice(config.remote.prefix.length)}  ${kb(b.size)}`,
        );
    } else console.log("Sin almacenamiento en la nube configurado.");
  } else if (flag("--cancelar")) {
    console.log(
      cancelRestore(config.databasePath)
        ? "Restauración preparada anulada."
        : "No había ninguna restauración preparada.",
    );
  } else if (flag("--exportar")) {
    const output = args.filter((a) => !a.startsWith("--"))[1];
    if (!source || !output)
      throw new Error("Uso: --exportar <copia> <archivo.db>");
    console.log(
      `Exportada a ${output}:\n${describe(await verifyBackup(config, source, output))}`,
    );
  } else if (!source) {
    throw new Error(
      "Indica la copia: «ultima», un nombre de --lista o una ruta. Usa --lista para verlas.",
    );
  } else if (flag("--comprobar")) {
    console.log(
      `Copia correcta:\n${describe(await verifyBackup(config, source))}`,
    );
  } else {
    const result = await prepareRestore(config, source);
    console.log(
      `Copia comprobada y preparada para restaurar:\n${describe(result)}`,
    );
    if (flag("--aplicar-ya")) {
      applyPendingRestore(config.databasePath);
    } else {
      console.log(
        "\nReinicia la aplicación para aplicarla (Easypanel: Restart; Docker: docker restart <contenedor>).\n" +
          "La base de datos actual no se borra: queda guardada como «.antes-de-restaurar-<fecha>».\n" +
          "Para anularla antes de reiniciar: node scripts/restore.mjs --cancelar",
      );
    }
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
