import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { Store } from "@/server/db";
import { createBooking } from "@/domain/operations";
import { availability } from "@/domain/availability";
import { dayKey, nextDay } from "@/domain/time";
import {
  backupDate,
  backupName,
  inspectDatabase,
  isEncrypted,
  keyFingerprint,
  pack,
  snapshot,
  unpack,
} from "@/server/backup/archive";
import { applyRetention } from "@/server/backup/retention";
import { backupConfig, regionFor } from "@/server/backup/config";
import { signRequest } from "@/server/backup/s3";
import {
  backupHealth,
  localBackups,
  readStatus,
  remoteBackups,
  runBackup,
} from "@/server/backup/run";
import {
  applyPendingRestore,
  cancelRestore,
  pendingPath,
  prepareRestore,
  verifyBackup,
} from "@/server/backup/restore";
import {
  guardFreshInstall,
  isDue,
  markRestored,
  todaySlot,
} from "@/server/backup/scheduler";

const KEY = "frase-de-cifrado-para-las-pruebas";
const REFERENCE = new Date("2026-09-07T08:00:00.000Z");
let dir: string;

/** Base de datos de ejemplo con un cliente reconocible. */
function makeDatabase(file: string, name = "Copia Prueba") {
  const store = new Store(file, { clock: () => REFERENCE });
  const state = store.read();
  const slot = availability(
    state,
    "fisio",
    nextDay(dayKey(REFERENCE.toISOString()), 1),
  ).slots[0];
  store.mutate((s) =>
    createBooking(s, {
      ...slot,
      serviceId: "fisio",
      operationKey: `copia-${name}`,
      client: { name, phone: "600111222", privacyConsent: true },
    }),
  );
  return store;
}
const clientNames = (file: string) => {
  const db = new Database(file, { readonly: true });
  const rows = db.prepare("SELECT name FROM clients").all() as {
    name: string;
  }[];
  db.close();
  return rows.map((r) => r.name);
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "anax-copias-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("firma S3 (ejemplos de la documentación de AWS, Signature V4)", () => {
  const credentials = {
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    date: new Date("2013-05-24T00:00:00Z"),
  };
  const signature = (h: Record<string, string>) =>
    h.authorization.split("Signature=")[1];
  it("GET Object", () => {
    const h = signRequest({
      ...credentials,
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      payloadHash: createHash("sha256").update("").digest("hex"),
      headers: { Range: "bytes=0-9" },
    });
    expect(signature(h)).toBe(
      "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });
  it("PUT Object (con caracteres que se codifican)", () => {
    const h = signRequest({
      ...credentials,
      method: "PUT",
      url: new URL("https://examplebucket.s3.amazonaws.com/test$file.text"),
      payloadHash: createHash("sha256")
        .update("Welcome to Amazon S3.")
        .digest("hex"),
      headers: {
        Date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
    });
    expect(signature(h)).toBe(
      "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
  });
  it("GET Bucket (listado con parámetros)", () => {
    const h = signRequest({
      ...credentials,
      method: "GET",
      url: new URL(
        "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J",
      ),
      payloadHash: createHash("sha256").update("").digest("hex"),
    });
    expect(signature(h)).toBe(
      "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });
});

describe("empaquetado de una copia", () => {
  it("copia en caliente, cifra, abre y conserva los datos", async () => {
    const db = path.join(dir, "reservas.db");
    const store = makeDatabase(db);
    const copy = path.join(dir, "copia.db");
    await snapshot(db, copy); // con la base de datos abierta
    store.close();
    const archive = path.join(dir, backupName(REFERENCE, true));
    await pack(copy, archive, KEY);
    expect(isEncrypted(archive)).toBe(true);
    // Cifrada de verdad: el nombre del cliente no aparece en claro.
    expect(fs.readFileSync(archive).includes("Copia Prueba")).toBe(false);
    const restored = path.join(dir, "restaurada.db");
    await unpack(archive, restored, KEY);
    expect(clientNames(restored)).toContain("Copia Prueba");
    expect(inspectDatabase(restored)).toEqual(inspectDatabase(copy));
    expect(inspectDatabase(restored).schemaVersion).toBe(3);
    // La copia es un archivo único (sin -wal ni -shm aparte).
    expect(fs.existsSync(`${copy}-wal`)).toBe(false);
  });

  it("rechaza una clave equivocada, la falta de clave y cualquier modificación", async () => {
    const db = path.join(dir, "reservas.db");
    makeDatabase(db).close();
    const archive = path.join(dir, "copia.db.gz.enc");
    await pack(db, archive, KEY);
    const out = path.join(dir, "out.db");
    await expect(
      unpack(archive, out, "otra-frase-de-cifrado-distinta"),
    ).rejects.toThrow(/clave no es la correcta/);
    await expect(unpack(archive, out)).rejects.toThrow(/BACKUP_ENCRYPTION_KEY/);
    const bytes = fs.readFileSync(archive);
    bytes[Math.floor(bytes.length / 2)] ^= 1;
    fs.writeFileSync(archive, bytes);
    await expect(unpack(archive, out, KEY)).rejects.toThrow(
      /clave no es la correcta|dañado/,
    );
    expect(fs.existsSync(out)).toBe(false);
  });

  it("detecta una base de datos que no es del producto", () => {
    const other = path.join(dir, "otra.db");
    const db = new Database(other);
    db.exec("CREATE TABLE cosas (id INTEGER)");
    db.close();
    expect(() => inspectDatabase(other)).toThrow(/no es una base de datos/);
  });

  it("nombres de copia con fecha (también el formato antiguo)", () => {
    const name = backupName(new Date("2026-12-18T03:30:05Z"), true);
    expect(name).toBe("reservas-20261218-033005.db.gz.enc");
    expect(backupDate(name)?.toISOString()).toBe("2026-12-18T03:30:05.000Z");
    expect(backupDate("reservas-2026-11-02-0330.db")?.toISOString()).toBe(
      "2026-11-02T03:30:00.000Z",
    );
    expect(backupDate("estado.json")).toBeNull();
  });
});

describe("conservación de copias", () => {
  const daily = (days: number, from = "2026-12-31T02:30:00Z") =>
    Array.from({ length: days }, (_, i) => ({
      date: new Date(Date.parse(from) - i * 86400_000),
    }));
  it("guarda 14 diarias, 8 semanales y 12 mensuales de un año de copias", () => {
    const { keep, remove } = applyRetention(daily(400));
    const days = new Set(keep.map((b) => b.date.toISOString().slice(0, 10)));
    // Las 14 más recientes, todas.
    for (const b of daily(14))
      expect(days.has(b.date.toISOString().slice(0, 10))).toBe(true);
    // Una por mes durante 12 meses.
    const months = new Set(keep.map((b) => b.date.toISOString().slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(12);
    expect(keep.length).toBeLessThanOrEqual(14 + 8 + 12 + 2);
    expect(keep.length + remove.length).toBe(400);
  });
  it("guarda todas las de las últimas 48 h (una copia manual no la pisa la nocturna)", () => {
    const manual = { date: new Date("2026-12-18T10:00:00Z") };
    const nightly = { date: new Date("2026-12-19T02:30:00Z") };
    expect(applyRetention([manual, nightly]).keep).toEqual([nightly, manual]);
    expect(
      applyRetention([manual, nightly], { daily: 0, weekly: 0, monthly: 0 })
        .keep,
    ).toEqual([nightly, manual]);
  });
  it("de días anteriores deja la última de cada día; nunca borra la más reciente", () => {
    const sameDay = [0, 1, 2].map((h) => ({
      date: new Date(Date.UTC(2026, 11, 10, 9 + h)),
    }));
    const latest = { date: new Date("2026-12-18T02:30:00Z") };
    expect(applyRetention([...sameDay, latest]).keep).toEqual([
      latest,
      sameDay[2],
    ]);
    expect(
      applyRetention([...sameDay, latest], { daily: 0, weekly: 0, monthly: 0 })
        .keep,
    ).toEqual([latest]);
  });
  it("no toca archivos sin fecha", () => {
    const foreign = { date: null };
    const { keep, remove } = applyRetention([foreign, ...daily(3)]);
    expect([...keep, ...remove]).not.toContain(foreign);
  });
});

describe("configuración", () => {
  const s3 = {
    BACKUP_S3_ENDPOINT: "https://s3.eu-central-003.backblazeb2.com",
    BACKUP_S3_BUCKET: "copias-clinica",
    BACKUP_S3_ACCESS_KEY_ID: "id",
    BACKUP_S3_SECRET_ACCESS_KEY: "secreto",
  };
  it("valores por defecto: diaria a las 03:30, sin nube", () => {
    const config = backupConfig({}, dir);
    expect(config.time).toBe("03:30");
    expect(config.remote).toBeUndefined();
    expect(config.retention).toEqual({ daily: 14, weekly: 8, monthly: 12 });
  });
  it("exige cifrado para la nube y avisa de lo que falta", () => {
    expect(() => backupConfig(s3, dir)).toThrow(/cifradas/);
    expect(() =>
      backupConfig({ BACKUP_S3_BUCKET: "x", BACKUP_ENCRYPTION_KEY: KEY }, dir),
    ).toThrow(/BACKUP_S3_ENDPOINT/);
    expect(() => backupConfig({ BACKUP_ENCRYPTION_KEY: "corta" }, dir)).toThrow(
      /demasiado corta/,
    );
    expect(() => backupConfig({ BACKUP_TIME: "3.30" }, dir)).toThrow(/HH:mm/);
    expect(backupConfig({ BACKUP_TIME: "off" }, dir).time).toBeNull();
  });
  it("deduce la región de la firma por el proveedor", () => {
    const config = backupConfig({ ...s3, BACKUP_ENCRYPTION_KEY: KEY }, dir);
    expect(config.remote?.region).toBe("eu-central-003");
    expect(config.remote?.prefix).toBe("anax-reservas/");
    expect(regionFor("https://abc.r2.cloudflarestorage.com")).toBe("auto");
    expect(regionFor("https://s3.eu-west-3.amazonaws.com")).toBe("eu-west-3");
    expect(regionFor("http://127.0.0.1:9000")).toBe("us-east-1");
  });
});

describe("hora de la copia automática", () => {
  const ok = (at: string) => ({ lastAttempt: { at, ok: true, trigger: "x" } });
  it("todaySlot respeta la hora de Madrid en invierno y en verano", () => {
    expect(
      todaySlot(
        new Date("2026-12-18T12:00:00Z"),
        "03:30",
        "Europe/Madrid",
      ).toISOString(),
    ).toBe("2026-12-18T02:30:00.000Z");
    expect(
      todaySlot(
        new Date("2026-07-18T12:00:00Z"),
        "03:30",
        "Europe/Madrid",
      ).toISOString(),
    ).toBe("2026-07-18T01:30:00.000Z");
  });
  it("hace la primera al arrancar, una al día y recupera la de ayer", () => {
    const tz = "Europe/Madrid";
    const at = (iso: string) => new Date(iso);
    expect(isDue(at("2026-12-18T10:00:00Z"), "03:30", tz, {})).toBe(true);
    // Hecha hoy después de la hora: no toca.
    expect(
      isDue(
        at("2026-12-18T10:00:00Z"),
        "03:30",
        tz,
        ok("2026-12-18T02:31:00Z"),
      ),
    ).toBe(false);
    // Hecha ayer: toca al pasar la hora de hoy, no antes.
    expect(
      isDue(
        at("2026-12-18T02:00:00Z"),
        "03:30",
        tz,
        ok("2026-12-17T02:31:00Z"),
      ),
    ).toBe(false);
    expect(
      isDue(
        at("2026-12-18T02:31:00Z"),
        "03:30",
        tz,
        ok("2026-12-17T02:31:00Z"),
      ),
    ).toBe(true);
    // La aplicación estuvo parada ayer a la hora: la hace en cuanto puede.
    expect(
      isDue(
        at("2026-12-18T01:00:00Z"),
        "03:30",
        tz,
        ok("2026-12-16T02:31:00Z"),
      ),
    ).toBe(true);
    // Falló: reintenta a la hora.
    const failed = {
      lastAttempt: { at: "2026-12-18T02:30:00Z", ok: false, trigger: "x" },
    };
    expect(isDue(at("2026-12-18T03:00:00Z"), "03:30", tz, failed)).toBe(false);
    expect(isDue(at("2026-12-18T03:30:00Z"), "03:30", tz, failed)).toBe(true);
  });
});

/** Almacenamiento S3 en memoria que comprueba la firma de cada petición. */
function fakeS3(secret: string) {
  const objects = new Map<string, Buffer>();
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url!, `http://${req.headers.host}`);
      const auth = String(req.headers.authorization || "");
      const signed = auth.match(/SignedHeaders=([^,]+)/)?.[1].split(";") || [];
      const extra: Record<string, string> = {};
      for (const name of signed)
        if (!["host", "x-amz-date", "x-amz-content-sha256"].includes(name))
          extra[name] = String(req.headers[name]);
      const expected = signRequest({
        method: req.method!,
        url,
        region: "us-east-1",
        accessKeyId: "clave-local",
        secretAccessKey: secret,
        date: new Date(
          String(req.headers["x-amz-date"]).replace(
            /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/,
            "$1-$2-$3T$4:$5:$6Z",
          ),
        ),
        payloadHash: createHash("sha256").update(body).digest("hex"),
        headers: extra,
      }).authorization;
      requests.push(`${req.method} ${url.pathname}${url.search}`);
      if (expected !== auth) {
        res.writeHead(403);
        return res.end(
          "<Error><Code>SignatureDoesNotMatch</Code><Message>firma</Message></Error>",
        );
      }
      const [, bucket, ...rest] = url.pathname.split("/");
      const key = rest.map(decodeURIComponent).join("/");
      if (bucket !== "copias") {
        res.writeHead(404);
        return res.end(
          "<Error><Code>NoSuchBucket</Code><Message>no</Message></Error>",
        );
      }
      if (req.method === "PUT") {
        objects.set(key, body);
        res.writeHead(200);
        return res.end();
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        res.writeHead(204);
        return res.end();
      }
      if (req.method === "GET" && !key) {
        const prefix = url.searchParams.get("prefix") || "";
        const items = [...objects.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(
            ([k, v]) =>
              `<Contents><Key>${k}</Key><Size>${v.length}</Size><LastModified>2026-12-18T00:00:00Z</LastModified></Contents>`,
          );
        res.writeHead(200, { "content-type": "application/xml" });
        return res.end(
          `<ListBucketResult><IsTruncated>false</IsTruncated>${items.join("")}</ListBucketResult>`,
        );
      }
      if (req.method === "GET" && objects.has(key)) {
        res.writeHead(200);
        return res.end(objects.get(key));
      }
      res.writeHead(404);
      res.end("<Error><Code>NoSuchKey</Code><Message>no</Message></Error>");
    });
  });
  return { server, objects, requests };
}
const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as { port: number }).port),
    ),
  );

describe("copia completa con nube y restauración", () => {
  it("sube, verifica, conserva, restaura y deja la base anterior guardada", async () => {
    const s3 = fakeS3("secreto-local");
    const port = await listen(s3.server);
    try {
      const db = path.join(dir, "data", "reservas.db");
      fs.mkdirSync(path.dirname(db));
      const store = makeDatabase(db, "Antes de la copia");
      const config = backupConfig(
        {
          DATABASE_PATH: db,
          BACKUP_DIR: path.join(dir, "data", "copias"),
          BACKUP_ENCRYPTION_KEY: KEY,
          BACKUP_S3_ENDPOINT: `http://127.0.0.1:${port}`,
          BACKUP_S3_BUCKET: "copias",
          BACKUP_S3_ACCESS_KEY_ID: "clave-local",
          BACKUP_S3_SECRET_ACCESS_KEY: "secreto-local",
          BACKUP_S3_PREFIX: "clinica",
        },
        dir,
      );
      // Copias de 20 días seguidos: se conservan las que marca la política.
      for (let i = 19; i >= 0; i--)
        await runBackup(config, {
          now: new Date(Date.parse("2026-12-18T02:30:00Z") - i * 86400_000),
        });
      const status = readStatus(config);
      expect(status.lastAttempt?.ok).toBe(true);
      expect(status.lastSuccess?.encrypted).toBe(true);
      expect(status.lastSuccess?.summary.clients).toBeGreaterThan(0);
      expect(status.remote?.lastUpload?.key).toBe(
        "clinica/reservas-20261218-023000.db.gz.enc",
      );
      const remote = await remoteBackups(config);
      expect(remote.length).toBe(localBackups(config).length);
      expect(remote.length).toBeLessThan(20);
      expect(remote.length).toBeGreaterThanOrEqual(14);
      expect(
        backupHealth(config, status, new Date("2026-12-18T10:00:00Z")),
      ).toEqual({ state: "ok", message: expect.any(String) });
      // Cada subida se vuelve a descargar para comprobarla.
      expect(
        s3.requests.filter((r) => r.startsWith("GET /copias/clinica/")).length,
      ).toBe(20);

      // Cambios después de la copia que la restauración debe deshacer.
      const before = store.read().clients.length;
      store.mutate((s) => {
        s.clients[0].name = "Cambiado después";
      });
      store.close();
      // Se borra la copia local: la restauración sale de la nube.
      for (const b of localBackups(config)) fs.rmSync(b.file);
      const check = await verifyBackup(config, "ultima");
      expect(check.origin).toBe(
        "nube:clinica/reservas-20261218-023000.db.gz.enc",
      );
      expect(check.summary.clients).toBe(before);

      await prepareRestore(config, "ultima");
      expect(fs.existsSync(pendingPath(db))).toBe(true);
      expect(clientNames(db)).toContain("Cambiado después"); // aún no se aplica
      expect(cancelRestore(db)).toBe(true);
      await prepareRestore(config, "nube:reservas-20261218-023000.db.gz.enc");
      const previous = applyPendingRestore(db, () => {});
      expect(previous).toMatch(/\.antes-de-restaurar-/);
      expect(clientNames(db)).toContain("Antes de la copia");
      expect(clientNames(db)).not.toContain("Cambiado después");
      expect(clientNames(previous!)).toContain("Cambiado después");
      // La aplicación abre la base restaurada con normalidad.
      const reopened = new Store(db, { clock: () => REFERENCE });
      expect(reopened.read().clients.map((c) => c.name)).toContain(
        "Antes de la copia",
      );
      reopened.close();
    } finally {
      s3.server.close();
    }
  }, 120_000);

  it("servidor nuevo con copias en la nube: pausa las automáticas hasta restaurar o empezar de cero", async () => {
    const s3 = fakeS3("secreto-local");
    const port = await listen(s3.server);
    try {
      const env = (base: string) => ({
        DATABASE_PATH: path.join(dir, base, "reservas.db"),
        BACKUP_DIR: path.join(dir, base, "copias"),
        BACKUP_ENCRYPTION_KEY: KEY,
        BACKUP_S3_ENDPOINT: `http://127.0.0.1:${port}`,
        BACKUP_S3_BUCKET: "copias",
        BACKUP_S3_ACCESS_KEY_ID: "clave-local",
        BACKUP_S3_SECRET_ACCESS_KEY: "secreto-local",
      });
      // Servidor antiguo con su copia en la nube.
      const old = backupConfig(env("antiguo"), dir);
      fs.mkdirSync(path.dirname(old.databasePath));
      makeDatabase(old.databasePath).close();
      await runBackup(old);
      const log: string[] = [];
      // Servidor nuevo: con base de datos existente no se pausa nada…
      const fresh = backupConfig(env("nuevo"), dir);
      expect(await guardFreshInstall(fresh, false, (m) => log.push(m))).toBe(
        false,
      );
      // …pero si arranca sin base de datos, sí.
      expect(await guardFreshInstall(fresh, true, (m) => log.push(m))).toBe(
        true,
      );
      const health = backupHealth(fresh, readStatus(fresh));
      expect(health.state).toBe("error");
      expect(health.message).toMatch(/instalación es nueva/);
      expect(log[0]).toMatch(/en pausa/);
      // Tras restaurar, se reanudan.
      markRestored(fresh);
      expect(readStatus(fresh).awaitingRestore).toBeUndefined();
      expect(await guardFreshInstall(fresh, true, () => {})).toBe(false);
      // O empezando de cero con una copia manual.
      const other = backupConfig(env("otro"), dir);
      await guardFreshInstall(other, true, () => {});
      expect(readStatus(other).awaitingRestore?.count).toBe(1);
      fs.mkdirSync(path.dirname(other.databasePath), { recursive: true });
      makeDatabase(other.databasePath).close();
      await runBackup(other, { trigger: "panel" });
      expect(readStatus(other).awaitingRestore).toBeUndefined();
    } finally {
      s3.server.close();
    }
  }, 60_000);

  it("si la nube falla, la copia local se hace y el panel avisa", async () => {
    const db = path.join(dir, "reservas.db");
    makeDatabase(db).close();
    const config = backupConfig(
      {
        DATABASE_PATH: db,
        BACKUP_DIR: path.join(dir, "copias"),
        BACKUP_ENCRYPTION_KEY: KEY,
        BACKUP_S3_ENDPOINT: "http://127.0.0.1:9",
        BACKUP_S3_BUCKET: "copias",
        BACKUP_S3_ACCESS_KEY_ID: "x",
        BACKUP_S3_SECRET_ACCESS_KEY: "y",
      },
      dir,
    );
    const result = await runBackup(config);
    expect(fs.existsSync(result.file)).toBe(true);
    expect(result.remote?.error).toMatch(/No se puede conectar/);
    const health = backupHealth(config, readStatus(config));
    expect(health.state).toBe("error");
    expect(health.message).toMatch(/copia local está hecha/);
  });

  it("sin nube, avisa de que las copias solo están en el servidor", async () => {
    const db = path.join(dir, "reservas.db");
    makeDatabase(db).close();
    const config = backupConfig(
      { DATABASE_PATH: db, BACKUP_DIR: path.join(dir, "copias") },
      dir,
    );
    await runBackup(config);
    const status = readStatus(config);
    expect(status.lastSuccess?.encrypted).toBe(false);
    expect(backupHealth(config, status).state).toBe("solo-local");
    expect(
      backupHealth(config, status, new Date(Date.now() + 31 * 3600_000)).state,
    ).toBe("atrasada");
  });

  it("si falta la base de datos, queda registrado el error", async () => {
    const config = backupConfig(
      {
        DATABASE_PATH: path.join(dir, "no-existe.db"),
        BACKUP_DIR: path.join(dir, "copias"),
      },
      dir,
    );
    await expect(runBackup(config)).rejects.toThrow(/No existe/);
    expect(backupHealth(config, readStatus(config)).state).toBe("error");
  });

  it("avisa al servicio de monitorización: ping si va bien, /fail si falla", async () => {
    const pings: { url: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        pings.push({ url: req.url || "", body });
        res.end("OK");
      });
    });
    const port = await listen(server);
    try {
      const db = path.join(dir, "reservas.db");
      makeDatabase(db).close();
      const env = {
        DATABASE_PATH: db,
        BACKUP_DIR: path.join(dir, "copias"),
        BACKUP_PING_URL: `http://127.0.0.1:${port}/ping/abc/`,
      };
      const config = backupConfig(env, dir);
      await runBackup(config);
      expect(pings[0].url).toBe("/ping/abc");
      expect(pings[0].body).toMatch(/Copia correcta/);
      expect(readStatus(config).ping?.ok).toBe(true);
      // Falla la copia (no hay base de datos) → /fail con el motivo.
      const broken = backupConfig(
        { ...env, DATABASE_PATH: path.join(dir, "no-existe.db") },
        dir,
      );
      await expect(runBackup(broken)).rejects.toThrow();
      expect(pings[1].url).toBe("/ping/abc/fail");
      expect(pings[1].body).toMatch(/No existe/);
    } finally {
      server.close();
    }
    // Si el servicio no responde, la copia se hace igual y queda anotado.
    const db = path.join(dir, "reservas.db");
    const config = backupConfig(
      {
        DATABASE_PATH: db,
        BACKUP_DIR: path.join(dir, "copias"),
        BACKUP_PING_URL: "http://127.0.0.1:9",
      },
      dir,
    );
    const result = await runBackup(config, {
      now: new Date(Date.now() + 5000),
    });
    expect(fs.existsSync(result.file)).toBe(true);
    expect(readStatus(config).ping?.ok).toBe(false);
    expect(() =>
      backupConfig({ BACKUP_PING_URL: "hc-ping.com/abc" }, dir),
    ).toThrow(/https/);
  });

  it("huella de la clave estable y aviso si la clave cambia", async () => {
    expect(keyFingerprint(KEY)).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}$/);
    expect(keyFingerprint(KEY)).toBe(keyFingerprint(KEY));
    expect(keyFingerprint(KEY)).not.toBe(keyFingerprint(`${KEY}x`));
    expect(keyFingerprint(KEY)).not.toContain(KEY.slice(0, 4));
    const db = path.join(dir, "reservas.db");
    makeDatabase(db).close();
    const env = {
      DATABASE_PATH: db,
      BACKUP_DIR: path.join(dir, "copias"),
      BACKUP_ENCRYPTION_KEY: KEY,
    };
    await runBackup(backupConfig(env, dir), {
      now: new Date("2026-12-01T02:30:00Z"),
    });
    const config = backupConfig(
      { ...env, BACKUP_ENCRYPTION_KEY: "otra-frase-de-cifrado-distinta" },
      dir,
    );
    const log: string[] = [];
    await runBackup(config, {
      now: new Date("2026-12-02T02:30:00Z"),
      log: (m) => log.push(m),
    });
    const status = readStatus(config);
    expect(status.keyChanged?.previous).toBe(keyFingerprint(KEY));
    expect(status.lastSuccess?.keyFingerprint).toBe(
      keyFingerprint("otra-frase-de-cifrado-distinta"),
    );
    expect(log.join("\n")).toMatch(/clave de cifrado ha cambiado/);
  });

  it("una restauración preparada que no es válida no se aplica", async () => {
    const db = path.join(dir, "reservas.db");
    makeDatabase(db).close();
    fs.writeFileSync(pendingPath(db), "no es una base de datos");
    expect(applyPendingRestore(db, () => {})).toBeNull();
    expect(fs.existsSync(`${pendingPath(db)}.rechazada`)).toBe(true);
    expect(clientNames(db)).toContain("Copia Prueba");
  });
});
