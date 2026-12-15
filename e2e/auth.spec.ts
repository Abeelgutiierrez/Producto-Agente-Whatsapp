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
  // Lo público sigue abierto.
  expect((await request.get("/api/config")).ok()).toBe(true);
  expect((await request.get("/api/health")).ok()).toBe(true);

  await page.goto("/panel");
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
