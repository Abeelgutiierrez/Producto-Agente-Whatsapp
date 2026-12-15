import { test, expect, PASSWORD } from "./fixtures";

test("el panel y su API piden contraseña", async ({ page, request }) => {
  expect((await request.get("/api/business")).status()).toBe(401);
  expect((await request.get("/api/backup")).status()).toBe(401);
  expect(
    (
      await request.post("/api/admin", {
        data: { action: "clear", confirmation: "VACIAR" },
      })
    ).status(),
  ).toBe(401);
  // No hay API pública: solo el estado de salud.
  expect((await request.get("/api/config")).status()).toBe(401);
  expect((await request.get("/api/health")).ok()).toBe(true);

  // La raíz lleva directamente al acceso del panel.
  await page.goto("/");
  await expect(page).toHaveURL(/\/panel$/);
  await page.getByLabel("Contraseña").fill("incorrecta");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toHaveText("Contraseña incorrecta.");
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(
    page.getByRole("heading", { name: "Hoy", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  expect((await request.get("/api/backup")).ok()).toBe(true);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  expect((await request.get("/api/business")).status()).toBe(401);
});
