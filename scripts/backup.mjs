// Copia de seguridad consistente de la base SQLite (se puede hacer en caliente).
//
//   npm run backup                 → backups/reservas-AAAA-MM-DD-HHMM.db
//   node scripts/backup.mjs /ruta  → copia en esa carpeta
//
// Usa DATABASE_PATH (por defecto data/reservas.db). Conserva las 30 copias más
// recientes de la carpeta de destino (BACKUP_KEEP para cambiarlo).
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const source =
  process.env.DATABASE_PATH || path.join(process.cwd(), "data", "reservas.db");
const folder = path.resolve(
  process.argv[2] ||
    process.env.BACKUP_DIR ||
    path.join(process.cwd(), "backups"),
);
const keep = Number(process.env.BACKUP_KEEP) || 30;

if (!fs.existsSync(source)) {
  console.error(`No existe la base de datos: ${source}`);
  process.exit(1);
}
fs.mkdirSync(folder, { recursive: true });
const stamp = new Date()
  .toISOString()
  .slice(0, 16)
  .replace("T", "-")
  .replace(":", "");
const target = path.join(folder, `reservas-${stamp}.db`);
const db = new Database(source, { readonly: true });
await db.backup(target);
db.close();
console.log(`Copia creada: ${target}`);

const old = fs
  .readdirSync(folder)
  .filter((f) => /^reservas-.*\.db$/.test(f))
  .sort()
  .reverse()
  .slice(keep);
for (const file of old) fs.rmSync(path.join(folder, file));
if (old.length) console.log(`Copias antiguas borradas: ${old.length}`);
