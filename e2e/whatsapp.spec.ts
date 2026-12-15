import { test, expect, loadSample } from "./fixtures";
test("conversación con el asistente → reserva → aviso en el panel", async ({
  browser,
}) => {
  // El cliente en el móvil y el negocio con el panel abierto.
  const context = await browser.newContext();
  const request = context.request;
  await loadSample(request);
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.goto("/panel");
  await expect(
    panel.getByRole("heading", { name: "Hoy", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page.goto("/");
  const chat = page.getByRole("log", { name: "Conversación" });
  const replies = page.getByRole("group", { name: "Respuestas rápidas" });
  const input = page.getByLabel("Escribe un mensaje");
  // Texto libre: el asistente reconoce el servicio.
  await input.fill("Hola, quiero fisio");
  await input.press("Enter");
  await expect(chat).toContainText("Genial, Fisioterapia");
  await replies.getByRole("button").first().click();
  await expect(chat).toContainText("Tengo estas horas libres");
  await replies.getByRole("button").first().click();
  await expect(chat).toContainText("¿Cómo te llamas?");
  await expect(chat).not.toContainText("usa uno ficticio");
  await input.fill("Bruno Prueba WhatsApp");
  await input.press("Enter");
  await expect(chat).toContainText("¿A qué teléfono");
  await input.fill("000 987 655");
  await input.press("Enter");
  await expect(chat).toContainText("Repasamos tu cita");
  await expect(chat).toContainText("Al confirmar aceptas");
  await replies.getByRole("button", { name: "Sí, confirmar" }).click();
  await expect(chat).toContainText("Tu cita está confirmada");
  await expect(chat).toContainText(/Localizador: RS-/);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  // El panel del negocio recibe la notificación.
  await expect(panel.locator(".push")).toContainText("Nueva reserva online", {
    timeout: 15000,
  });
  await expect(panel.locator(".push")).toContainText("Bruno Prueba WhatsApp");
  await expect(panel.locator(".just-in")).toContainText(
    "Bruno Prueba WhatsApp",
  );
  // La conversación completa llega a Conversaciones, la primera y enlazada a la cita.
  await panel
    .getByRole("button", { name: "Conversaciones", exact: true })
    .click();
  const first = panel.locator(".inbox-item").first();
  await expect(first).toContainText("Bruno Prueba WhatsApp");
  await expect(first).toContainText("Reservada");
  const thread = panel.getByRole("log", { name: "Transcripción" });
  await expect(thread).toContainText("Hola, quiero fisio");
  await expect(thread).toContainText("Repasamos tu cita");
  await expect(thread).toContainText("Tu cita de Fisioterapia está confirmada");
  await expect(panel.locator(".conv-booking")).toContainText("Fisioterapia");
  // «Hablar con una persona» pide nombre y teléfono y llega como escalada.
  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await replies.getByRole("button", { name: "Hablar con una persona" }).click();
  await expect(chat).toContainText("¿cómo te llamas?");
  await input.fill("Clara Escalada");
  await input.press("Enter");
  await expect(chat).toContainText("¿A qué teléfono te pueden llamar");
  await input.fill("600 123 456");
  await input.press("Enter");
  await expect(chat).toContainText("te contactarán al 600 123 456");
  await panel
    .getByRole("button", { name: "Conversaciones", exact: true })
    .click();
  await expect(panel.locator(".inbox-item").first()).toContainText(
    "Clara Escalada",
    { timeout: 15000 },
  );
  expect(errors).toEqual([]);
  await context.close();
});
