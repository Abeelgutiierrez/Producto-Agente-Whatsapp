// Simulacro de desastre de las copias de seguridad, de principio a fin y con
// piezas reales: la imagen Docker de producción y un almacenamiento S3 real
// (Garage, servidor S3 de código abierto: imagen oficial dxflrs/garage, 12 MB).
//
//   node scripts/simulacro-desastre.mjs            (necesita Docker en marcha)
//   node scripts/simulacro-desastre.mjs --conservar-imagen
//
// 1. Construye la imagen de la app y arranca el almacenamiento S3.
// 2. Servidor A con datos de ejemplo: hace la copia (cifrada) y la sube.
// 3. Destruye el servidor A y su volumen (se pierde el servidor y sus copias locales).
// 4. Servidor B nuevo y vacío con las mismas variables: comprueba que pausa las
//    copias automáticas, restaura la última de la nube y reinicia.
// 5. Comprueba que el negocio, los clientes, las citas y las conversaciones son
//    los mismos, que las copias se reanudan y que con otra clave no se abre.
//
// Todo lo que crea (contenedores, volúmenes, red) se borra al terminar. Las
// claves son de usar y tirar, generadas para el simulacro.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const id = randomBytes(3).toString("hex");
const name = (what) => `anax-simulacro-${what}-${id}`;
const IMAGE = "anax-reservas:simulacro";
const NETWORK = name("red");
const GARAGE = name("s3");
const GARAGE_IMAGE = "dxflrs/garage:v2.1.0";
const GARAGE_CONFIG = path.join(os.tmpdir(), `${GARAGE}.toml`);
// Las claves de acceso las genera Garage al crear la clave (ver startStorage).
const S3 = {
  bucket: "copias-simulacro",
  region: "garage",
  user: "",
  password: "",
};
const KEY = randomBytes(32).toString("hex");
const BUSINESS = `Clínica Simulacro ${id}`;
const created = { containers: [], volumes: [] };

const sh = (args, options = {}) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: options.quiet
      ? ["ignore", "pipe", "pipe"]
      : ["ignore", "pipe", "inherit"],
    ...options,
  }).trim();
const step = (text) => console.log(`\n▶ ${text}`);
const ok = (text) => console.log(`  ✔ ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(condition, message) {
  if (!condition) throw new Error(`FALLO: ${message}`);
  ok(message);
}

async function waitFor(what, test, seconds = 90) {
  const until = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < until) {
    try {
      const value = await test();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(2000);
  }
  throw new Error(
    `Tiempo agotado esperando: ${what}${last ? ` (${last.message})` : ""}`,
  );
}

const health = async (port) =>
  (await fetch(`http://127.0.0.1:${port}/api/health`)).json();

/** Lo que hay en la base de datos de un servidor (consulta dentro del contenedor). */
function contents(container) {
  const script = `
    const D = require("better-sqlite3");
    const db = new D(process.env.DATABASE_PATH, { readonly: true });
    const n = (t) => db.prepare("SELECT COUNT(*) AS n FROM " + t).get().n;
    console.log(JSON.stringify({
      negocio: db.prepare("SELECT name FROM business").get().name,
      clientes: n("clients"), citas: n("bookings"), conversaciones: n("conversations"),
    }));`;
  return JSON.parse(
    sh(["exec", container, "node", "-e", script], { quiet: true }),
  );
}

function startApp(what, port) {
  const container = name(what);
  const volume = name(`datos-${what}`);
  created.containers.push(container);
  created.volumes.push(volume);
  sh(
    [
      "run",
      "-d",
      "--name",
      container,
      "--network",
      NETWORK,
      "-p",
      `127.0.0.1:${port}:3000`,
      "-v",
      `${volume}:/app/data`,
      "-e",
      `PANEL_PASSWORD=${randomBytes(12).toString("hex")}`,
      "-e",
      `SESSION_SECRET=${randomBytes(24).toString("hex")}`,
      // El nombre solo se usa al crear un negocio nuevo: el de B es otro a propósito.
      "-e",
      `BUSINESS_NAME=${what === "a" ? BUSINESS : "Negocio vacío"}`,
      "-e",
      `SAMPLE_DATA=${what === "a"}`,
      "-e",
      `BACKUP_ENCRYPTION_KEY=${KEY}`,
      "-e",
      `BACKUP_S3_ENDPOINT=http://${GARAGE}:3900`,
      "-e",
      `BACKUP_S3_REGION=${S3.region}`,
      "-e",
      `BACKUP_S3_BUCKET=${S3.bucket}`,
      "-e",
      `BACKUP_S3_ACCESS_KEY_ID=${S3.user}`,
      "-e",
      `BACKUP_S3_SECRET_ACCESS_KEY=${S3.password}`,
      IMAGE,
    ],
    { quiet: true },
  );
  return container;
}

/** Garage de un solo nodo: configuración, distribución, bucket y clave de acceso. */
async function startStorage() {
  fs.writeFileSync(
    GARAGE_CONFIG,
    [
      'metadata_dir = "/var/lib/garage/meta"',
      'data_dir = "/var/lib/garage/data"',
      'db_engine = "sqlite"',
      "replication_factor = 1",
      'rpc_bind_addr = "[::]:3901"',
      'rpc_public_addr = "127.0.0.1:3901"',
      `rpc_secret = "${randomBytes(32).toString("hex")}"`,
      "[s3_api]",
      `s3_region = "${S3.region}"`,
      'api_bind_addr = "[::]:3900"',
      'root_domain = ".s3.garage.localhost"',
      "",
    ].join("\n"),
  );
  created.containers.push(GARAGE);
  created.volumes.push(name("datos-s3"));
  sh(
    [
      "run",
      "-d",
      "--name",
      GARAGE,
      "--network",
      NETWORK,
      "-v",
      `${GARAGE_CONFIG}:/etc/garage.toml:ro`,
      "-v",
      `${name("datos-s3")}:/var/lib/garage`,
      GARAGE_IMAGE,
    ],
    { quiet: true },
  );
  const garage = (...args) =>
    sh(["exec", GARAGE, "/garage", ...args], { quiet: true });
  const node = await waitFor("Garage", () => garage("node", "id", "-q"), 60);
  garage("layout", "assign", "-z", "dc1", "-c", "1G", node.split("@")[0]);
  garage("layout", "apply", "--version", "1");
  await waitFor("bucket", () => garage("bucket", "create", S3.bucket), 30);
  const key = garage("key", "create", "anax-simulacro");
  S3.user = key.match(/Key ID:\s*(\S+)/)?.[1] || "";
  S3.password = key.match(/Secret key:\s*(\S+)/)?.[1] || "";
  if (!S3.user || !S3.password)
    throw new Error(`No se ha podido leer la clave de Garage:\n${key}`);
  garage(
    "bucket",
    "allow",
    "--read",
    "--write",
    "--owner",
    S3.bucket,
    "--key",
    "anax-simulacro",
  );
}

async function main() {
  step("Construir la imagen de producción (puede tardar unos minutos)");
  execFileSync("docker", ["build", "-t", IMAGE, "."], { stdio: "inherit" });
  ok("imagen construida");

  step("Arrancar el almacenamiento S3 (Garage) en una red privada");
  sh(["network", "create", NETWORK], { quiet: true });
  await startStorage();
  ok(`bucket «${S3.bucket}» y clave de acceso propia creados`);

  step("Servidor A: negocio con datos, copia automática y subida a la nube");
  const a = startApp("a", 3201);
  await waitFor(
    "servidor A en marcha",
    async () => (await health(3201)).status === "ok",
  );
  await waitFor(
    "primera copia automática de A",
    async () => (await health(3201)).backups === "ok",
    120,
  );
  ok("la copia automática se ha hecho sola al arrancar y está en la nube");
  const manual = sh(["exec", a, "node", "scripts/backup.mjs"], { quiet: true });
  console.log(`  ${manual.split("\n").join("\n  ")}`);
  check(
    /Subida y verificada en la nube/.test(manual),
    "copia manual subida y verificada",
  );
  const before = contents(a);
  console.log(`  Datos de A: ${JSON.stringify(before)}`);
  check(
    before.negocio === BUSINESS && before.citas > 0,
    "A tiene el negocio y sus citas",
  );
  const huellaA = sh(["exec", a, "node", "scripts/restore.mjs", "--huella"], {
    quiet: true,
  });

  step(
    "DESASTRE: se pierde el servidor A (contenedor, volumen y copias locales)",
  );
  sh(["rm", "-f", a], { quiet: true });
  sh(["volume", "rm", name("datos-a")], { quiet: true });
  ok("servidor A destruido");

  step("Servidor B nuevo, con las mismas variables de copias");
  const b = startApp("b", 3202);
  await waitFor(
    "servidor B en marcha",
    async () => (await health(3202)).status === "ok",
  );
  await sleep(20_000); // margen para la primera copia automática (que no debe hacerse)
  check(
    (await health(3202)).backups === "error",
    "B avisa y pausa las copias automáticas",
  );
  const list = sh(["exec", b, "node", "scripts/restore.mjs", "--lista"], {
    quiet: true,
  });
  console.log(`  ${list.split("\n").join("\n  ")}`);
  check(contents(b).negocio === "Negocio vacío", "B arranca vacío");
  check(
    sh(["exec", b, "node", "scripts/restore.mjs", "--huella"], {
      quiet: true,
    }) === huellaA,
    `la huella de la clave coincide (${huellaA.split(": ")[1]})`,
  );

  step("Restaurar la última copia de la nube y reiniciar");
  const prepared = sh(["exec", b, "node", "scripts/restore.mjs", "ultima"], {
    quiet: true,
  });
  console.log(`  ${prepared.split("\n").join("\n  ")}`);
  sh(["restart", b], { quiet: true });
  await waitFor(
    "servidor B reiniciado",
    async () => (await health(3202)).status === "ok",
  );
  const after = contents(b);
  console.log(`  Datos de B: ${JSON.stringify(after)}`);
  check(
    JSON.stringify(after) === JSON.stringify(before),
    "B tiene exactamente los datos de A",
  );
  const logs = sh(["logs", b], { quiet: true });
  check(
    /Base de datos restaurada/.test(logs),
    "el arranque aplicó la restauración",
  );
  await waitFor(
    "copias reanudadas en B",
    async () => (await health(3202)).backups === "ok",
    120,
  );
  ok("las copias automáticas se reanudan solas tras restaurar");

  step("Con una clave equivocada la copia no se abre");
  let rejected = "";
  try {
    sh(
      [
        "exec",
        "-e",
        "BACKUP_ENCRYPTION_KEY=una-clave-que-no-es-la-buena-0000",
        b,
        "node",
        "scripts/restore.mjs",
        "--comprobar",
        "ultima",
      ],
      { quiet: true },
    );
  } catch (error) {
    rejected = `${error.stdout}${error.stderr}`;
  }
  check(
    /clave no es la correcta/.test(rejected),
    "rechazada con un mensaje claro",
  );

  console.log(
    "\n✅ SIMULACRO SUPERADO: las copias se pueden restaurar tras perder el servidor.",
  );
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error(`\n❌ ${error.message}`);
  for (const c of created.containers.filter((c) => c !== GARAGE)) {
    try {
      console.error(
        `\n--- Últimas líneas del log de ${c} ---\n${sh(["logs", "--tail", "40", c], { quiet: true })}`,
      );
    } catch {}
  }
} finally {
  step("Limpieza");
  for (const c of created.containers)
    try {
      sh(["rm", "-f", c], { quiet: true });
    } catch {}
  for (const v of created.volumes)
    try {
      sh(["volume", "rm", "-f", v], { quiet: true });
    } catch {}
  fs.rmSync(GARAGE_CONFIG, { force: true });
  try {
    sh(["network", "rm", NETWORK], { quiet: true });
  } catch {}
  if (!process.argv.includes("--conservar-imagen"))
    try {
      sh(["image", "rm", IMAGE], { quiet: true });
    } catch {}
  ok("contenedores, volúmenes y red borrados");
}
process.exit(failed ? 1 : 0);
