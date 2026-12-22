import { test, expect, loadSample } from "./fixtures";

// Reloj fijo de las pruebas: lunes 7-9-2026 a las 10:00 (Madrid).
const CSV = [
  "Nombre;Teléfono;Correo;Fecha;Hora;Servicio;Profesional",
  "Paciente Importado;611222333;importado@ejemplo.es;27/10/2026;19:00;Fisioterapia;Marta",
  "Solo Ficha;611222444;;;;;",
  "Fila Mala;12;;;;;",
].join("\r\n");

test.beforeEach(async ({ request }) => {
  await loadSample(request);
});

test("la API enseña la vista previa sin guardar y luego importa", async ({
  request,
}) => {
  const preview = await request.post("/api/import", {
    data: { mode: "preview", fileName: "pacientes.csv", text: CSV },
  });
  expect(preview.ok()).toBe(true);
  const report = await preview.json();
  expect(report.clients.created).toBe(2);
  expect(report.bookings.created).toBe(1);
  expect(report.errors).toHaveLength(1);
  const before = await (await request.get("/api/business")).json();
  expect(
    before.clients.some((c: { name: string }) => c.name === "Solo Ficha"),
  ).toBe(false);

  const applied = await request.post("/api/import", {
    data: { mode: "apply", fileName: "pacientes.csv", text: CSV },
  });
  expect(applied.ok()).toBe(true);
  expect((await applied.json()).backup).toMatch(/^reservas-/);
  const after = await (await request.get("/api/business")).json();
  expect(
    after.clients.some((c: { name: string }) => c.name === "Solo Ficha"),
  ).toBe(true);

  // Segunda vez: nada nuevo.
  const again = await (
    await request.post("/api/import", {
      data: { mode: "apply", fileName: "pacientes.csv", text: CSV },
    })
  ).json();
  expect(again.clients.created).toBe(0);
  expect(again.bookings.created).toBe(0);
});

test("Configuración → Importar pacientes y citas", async ({ page }) => {
  await page.goto("/panel");
  await page
    .getByRole("button", { name: "Configuración", exact: true })
    .click();
  await page.getByLabel("Elegir archivo CSV").setInputFiles({
    name: "pacientes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(CSV, "utf-8"),
  });
  const dialog = page.getByRole("dialog", {
    name: "Importar pacientes y citas",
  });
  await expect(dialog.getByText("2 pacientes nuevos")).toBeVisible();
  await expect(dialog.getByText("1 cita futura")).toBeVisible();
  await expect(dialog.getByText("1 fila no se importará")).toBeVisible();
  await expect(dialog.getByText(/Teléfono no válido/)).toBeVisible();
  await page.screenshot({ path: "test-results/import-preview.png" });
  await dialog.getByRole("button", { name: "Importar", exact: true }).click();
  await expect(
    page.getByText(
      "Importados 2 pacientes nuevos y 1 cita. 1 fila no se ha importado.",
    ),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
});
