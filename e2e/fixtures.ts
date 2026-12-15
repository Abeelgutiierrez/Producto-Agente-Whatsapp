import {
  test as base,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

export const PASSWORD = "clave-de-prueba";

/** Inicia sesión en el panel: la cookie queda en el contexto del navegador. */
export async function login(request: APIRequestContext) {
  const r = await request.post("/api/auth/login", {
    form: { password: PASSWORD },
    maxRedirects: 0,
  });
  expect(r.status()).toBe(303);
}

/** Vuelve a los datos de ejemplo (con el reloj fijo de las pruebas). */
export async function loadSample(request: APIRequestContext) {
  await login(request);
  const r = await request.post("/api/admin", {
    data: { action: "sample", confirmation: "EJEMPLO" },
  });
  expect(r.ok()).toBe(true);
}

// `request` comparte las cookies con la página: tras `login`, la página
// también tiene la sesión del panel.
export const test = base.extend({
  request: async ({ context }, provide) => {
    await provide(context.request);
  },
});
export { expect };

/** Abre el formulario clásico desde el menú "⋯" del chat. */
export async function openBookingForm(page: Page) {
  await page.getByRole("button", { name: "Más opciones" }).click();
  await page
    .getByRole("menuitem", { name: "Reservar con el formulario" })
    .click();
}
