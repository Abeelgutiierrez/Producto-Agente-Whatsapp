import { test, expect, loadSample } from "./fixtures";
test.beforeEach(async ({ request }) => {
  await loadSample(request);
});
test("recepción crea, cambia servicio y profesional, y cancela una cita", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/panel");
  await page.getByRole("button", { name: "Nueva cita", exact: true }).click();
  await page.getByRole("button", { name: /Podología Cuida/ }).click();
  await page.locator(".calendar-week button:not([disabled])").first().click();
  await page.locator(".time-grid button").first().click();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByLabel("Nombre y apellidos").fill("Reserva Recepción Prueba");
  await page.getByLabel("Teléfono", { exact: true }).fill("000444555");
  await page.getByLabel(/El cliente acepta que .* utilice estos datos/).check();
  await page.getByRole("button", { name: "Revisar la cita" }).click();
  await page.getByRole("button", { name: "Guardar cita", exact: true }).click();
  await expect(page.getByText("Cita guardada en la agenda.")).toBeVisible();
  const state = await (await request.get("/api/business")).json();
  const c = state.clients.find(
    (c: { name: string }) => c.name === "Reserva Recepción Prueba",
  );
  const original = state.bookings.find(
    (b: { clientId: string }) => b.clientId === c.id,
  );
  // Desde la ficha del cliente (panel lateral) se abre su cita.
  await page.getByRole("button", { name: "Clientes", exact: true }).click();
  await page
    .getByRole("button", { name: /Reserva Recepción Prueba/ })
    .first()
    .click();
  await page.locator(".drawer .timeline-row").first().click();
  await page.getByRole("button", { name: "Reprogramar", exact: true }).click();
  await page.getByRole("button", { name: "Cambiar", exact: true }).click();
  await page.getByRole("button", { name: /Osteopatía Una atención/ }).click();
  // El calendario puede volver a pintarse al cambiar de servicio: se reintenta
  // el clic en el día hasta que aparecen las horas.
  await expect(async () => {
    await page.locator(".calendar-week button:not([disabled])").nth(1).click();
    await expect(page.locator(".time-grid button").first()).toBeVisible({
      timeout: 2000,
    });
  }).toPass({ timeout: 15000 });
  await page.locator(".time-grid button").first().click();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await page.getByRole("button", { name: "Guardar nueva fecha" }).click();
  await expect(
    page.getByText("Cita reprogramada. La hora anterior queda libre."),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByText("Osteopatía", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").getByText("Laura", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.getByRole("button", { name: "Sí, cancelar", exact: true }).click();
  await expect(
    page.getByRole("dialog").locator(".booking-detail-head .badge"),
  ).toContainText("Cancelada");
  const final = await (await request.get("/api/business")).json();
  const b = final.bookings.find((b: { id: string }) => b.id === original.id);
  expect(b.status).toBe("cancelada");
  expect(b.serviceId).toBe("osteo");
  expect(b.price).toBe(4800);
});
