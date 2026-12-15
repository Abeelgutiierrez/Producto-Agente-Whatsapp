import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: { baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure" },
  webServer: {
    command: "npm run dev -- --port 3100",
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: false,
    env: {
      DATABASE_PATH: "./data/e2e.db",
      NEXT_DIST_DIR: ".next-e2e",
      PANEL_PASSWORD: "clave-de-prueba",
      SESSION_SECRET: "secreto-de-pruebas",
      // Lunes a las 10:00 (Madrid): reloj fijo para que las pruebas sean repetibles.
      FIXED_NOW: "2026-09-07T08:00:00.000Z",
      SAMPLE_DATA: "true",
      BUSINESS_NAME: "Clínica Armonía",
      // Las pruebas hacen muchas reservas desde la misma IP.
      PUBLIC_WRITES_PER_IP_HOUR: "100000",
      // API de integración para n8n (e2e/api-n8n.spec.ts).
      INTEGRATION_API_KEY: "clave-n8n-pruebas",
      REMINDER_HOURS: "0",
    },
    timeout: 120000,
  },
});
