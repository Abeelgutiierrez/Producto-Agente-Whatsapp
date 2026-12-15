import { test, expect, loadSample, N8N } from "./fixtures";
test.beforeEach(async ({ request }) => {
  await loadSample(request);
});
test("acciones de agenda, cliente, mensajes, conclusiones y CSV", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/panel");
  await expect(
    page.getByRole("heading", { name: "Hoy", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Agenda", exact: true }),
  ).toBeVisible();
  const state = await (await request.get("/api/business")).json();
  const b = state.bookings.find(
    (b: { status: string; start: string }) =>
      b.status === "pendiente" &&
      b.start.slice(0, 10) === state.meta.now.slice(0, 10),
  );
  const c = state.clients.find((c: { id: string }) => c.id === b.clientId);
  await page
    .getByRole("button", { name: new RegExp(`^Abrir cita de ${c.name} a las`) })
    .click();
  await page.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(
    page.getByRole("dialog").locator(".booking-detail-head .badge"),
  ).toContainText("Confirmada");
  await page
    .getByLabel("Nota interna", { exact: true })
    .fill("Prefiere recibir la información al llegar.");
  await page.getByRole("button", { name: "Guardar nota", exact: true }).click();
  await expect(
    page.getByText("Nota interna guardada.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "WhatsApp", exact: true }).click();
  // Con la integración de n8n activa, el mensaje va a la bandeja de WhatsApp.
  await page
    .getByRole("button", { name: "Enviar por WhatsApp", exact: true })
    .click();
  await expect(
    page.getByText(
      "Mensaje en cola. Se enviará por WhatsApp en unos segundos.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Abrir ficha del cliente" }).click();
  await expect(
    page.getByRole("heading", { name: c.name, exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Notas internas", { exact: false })
    .fill("Cliente de ejemplo. Prefiere las tardes.");
  await page
    .getByRole("button", { name: "Guardar ficha", exact: true })
    .click();
  await expect(page.getByText("Ficha de cliente guardada.")).toBeVisible();
  await page.getByRole("button", { name: "Cerrar", exact: true }).click();
  await page.getByRole("button", { name: "Informes", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "El impacto del agente" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Qué puedes hacer ahora" }),
  ).toBeVisible();
  expect(await page.locator(".recommendation").count()).toBeGreaterThanOrEqual(
    3,
  );
  await page.screenshot({
    path: "test-results/insights-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Estado", { exact: true }).selectOption("confirmada");
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Descargar CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain(".csv");
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  await page.getByRole("button", { name: "Hoy", exact: true }).first().click();
  await page.screenshot({
    path: "test-results/business-desktop.png",
    fullPage: true,
  });
});
test("configuración persistente y vaciado protegido", async ({ page }) => {
  await page.goto("/panel");
  await page
    .getByRole("button", { name: "Configuración", exact: true })
    .click();
  await page
    .getByLabel("Nombre del negocio", { exact: true })
    .fill("Clínica Centro");
  await page
    .getByRole("button", { name: "Guardar configuración", exact: true })
    .click();
  await expect(
    page.getByText(
      "Configuración guardada. La disponibilidad ya está actualizada.",
    ),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator(".sidebar .brand strong")).toHaveText(
    "Clínica Centro",
  );
  await page
    .getByRole("button", { name: "Configuración", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Vaciar agenda", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Sí, vaciar", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Escribe VACIAR para confirmar").fill("VACIAR");
  await page.getByRole("button", { name: "Sí, vaciar", exact: true }).click();
  await expect(page.getByText("Agenda vaciada.")).toBeVisible();
  await page.getByRole("button", { name: "Hoy", exact: true }).click();
  await expect(page.getByText("Tu agenda está vacía")).toBeVisible();
  // El nombre del negocio se conserva al vaciar.
  await expect(page.locator(".sidebar .brand strong")).toHaveText(
    "Clínica Centro",
  );
});
test("dos reservas simultáneas solo consumen una plaza", async ({
  request,
}) => {
  const dias = await (
    await request.get("/api/v1/disponibilidad?servicio=fisio&dias=3", {
      headers: N8N,
    })
  ).json();
  const dia = dias.find((d: { horas: string[] }) => d.horas.length);
  const data = {
    servicio: "fisio",
    profesional: dia.huecos[0].profesionalId,
    inicio: dia.huecos[0].inicio,
    nombre: "Prueba simultánea",
    telefono: "000111999",
  };
  const responses = await Promise.all([
    request.post("/api/v1/citas", {
      headers: N8N,
      data: { ...data, operacion: "simultanea-uno" },
    }),
    request.post("/api/v1/citas", {
      headers: N8N,
      data: { ...data, operacion: "simultanea-dos" },
    }),
  ]);
  expect(responses.map((r) => r.status()).sort()).toEqual([201, 409]);
});
