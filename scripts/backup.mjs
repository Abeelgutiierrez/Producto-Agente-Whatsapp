// Copia de seguridad de la base de datos, igual que la automática diaria:
// copia en caliente, comprobación, compresión, cifrado, subida a la nube y
// conservación de copias antiguas. Ver docs/COPIAS-DE-SEGURIDAD.md.
//
//   npm run backup                          (local)
//   docker exec <contenedor> node scripts/backup.mjs
//   node scripts/backup.mjs --estado        → muestra el estado sin copiar
//
// Configuración por variables de entorno (DATABASE_PATH, BACKUP_DIR,
// BACKUP_ENCRYPTION_KEY, BACKUP_S3_*…; ver .env.example).
import "./usuario-datos.mjs";
import { backupConfig } from "../src/server/backup/config.ts";
import {
  backupHealth,
  readStatus,
  runBackup,
} from "../src/server/backup/run.ts";

try {
  const config = backupConfig();
  if (process.argv.includes("--estado")) {
    const status = readStatus(config);
    const health = backupHealth(
      config,
      status,
      new Date(),
      Boolean(config.time),
    );
    console.log(`Estado: ${health.state} · ${health.message}`);
    console.log(JSON.stringify(status, null, 2));
  } else {
    await runBackup(config, { trigger: "manual", log: console.log });
    const status = readStatus(config);
    if (status.lastAttempt && !status.lastAttempt.ok) {
      console.error(status.lastAttempt.error);
      process.exitCode = 2;
    }
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
