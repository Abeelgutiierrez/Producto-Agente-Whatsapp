// Capturas para la documentación (docs/screenshots).
//
//   1. Arranca la app con datos de ejemplo, p. ej.:
//        SAMPLE_DATA=true PANEL_PASSWORD=demo DATABASE_PATH=./data/capturas.db npm run dev
//   2. BASE_URL=http://localhost:3000 PANEL_PASSWORD=demo npm run screenshots
import { chromium } from "@playwright/test";
import fs from "node:fs";

const base = process.env.BASE_URL || "http://localhost:3000";
const password = process.env.PANEL_PASSWORD;
if (!password) {
  console.error("Indica PANEL_PASSWORD para entrar en el panel.");
  process.exit(1);
}
const out = "docs/screenshots";
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const shot = (page, name) =>
  page
    .screenshot({ path: `${out}/${name}.png` })
    .then(() => console.log(`✓ ${name}`));

const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
let page = await desktop.newPage();
await page.goto(base);
await page.getByRole("button", { name: "Reservar cita" }).waitFor();
await shot(page, "reservas-escritorio");
await page.goto(`${base}/panel`);
await shot(page, "acceso-panel");
await page.getByLabel("Contraseña").fill(password);
await page.getByRole("button", { name: "Entrar" }).click();
await page.getByRole("heading", { name: "Hoy", exact: true }).waitFor();
await page.waitForTimeout(1500);
await shot(page, "panel-hoy");
for (const [section, name] of [
  ["Agenda", "panel-agenda"],
  ["Conversaciones", "panel-conversaciones"],
  ["Clientes", "panel-clientes"],
  ["Informes", "panel-informes"],
  ["Configuración", "panel-configuracion"],
]) {
  await page.getByRole("button", { name: section, exact: true }).click();
  await page.waitForTimeout(1200);
  await shot(page, name);
}
await desktop.close();

const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
});
page = await mobile.newPage();
await page.goto(base);
const replies = page.getByRole("group", { name: "Respuestas rápidas" });
await replies.getByRole("button", { name: "Reservar cita" }).click();
await page.getByText("¿Qué servicio necesitas?").waitFor();
await replies.getByRole("button").first().waitFor();
await page.waitForTimeout(800);
await shot(page, "reservas-movil");
await mobile.close();
await browser.close();
