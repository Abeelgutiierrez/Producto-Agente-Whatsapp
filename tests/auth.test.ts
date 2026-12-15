import { afterEach, describe, expect, it } from "vitest";
import { checkPassword, createSession, isSignedIn } from "@/server/auth";
import { rateLimit } from "@/server/rate-limit";

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

describe("acceso al panel", () => {
  it("sin PANEL_PASSWORD nadie puede entrar", () => {
    delete process.env.PANEL_PASSWORD;
    expect(checkPassword("")).toBe(false);
    expect(checkPassword("cualquiera")).toBe(false);
    expect(isSignedIn(createSession())).toBe(false);
  });
  it("comprueba la contraseña", () => {
    process.env.PANEL_PASSWORD = "clave-segura";
    expect(checkPassword("clave-segura")).toBe(true);
    expect(checkPassword("clave-segur")).toBe(false);
    expect(checkPassword("")).toBe(false);
  });
  it("la sesión caduca, no se puede falsificar y muere al cambiar la contraseña", () => {
    process.env.PANEL_PASSWORD = "clave-segura";
    const now = Date.now();
    const token = createSession(now);
    expect(isSignedIn(token, now)).toBe(true);
    expect(isSignedIn(token, now + 31 * 86400_000)).toBe(false);
    const [expires] = token.split(".");
    expect(
      isSignedIn(`${Number(expires) + 1}.${token.split(".")[1]}`, now),
    ).toBe(false);
    expect(isSignedIn("basura", now)).toBe(false);
    process.env.PANEL_PASSWORD = "otra-clave";
    expect(isSignedIn(token, now)).toBe(false);
  });
  it("SESSION_SECRET también invalida las sesiones al cambiar", () => {
    process.env.PANEL_PASSWORD = "clave-segura";
    process.env.SESSION_SECRET = "a";
    const token = createSession();
    process.env.SESSION_SECRET = "b";
    expect(isSignedIn(token)).toBe(false);
  });
});

describe("límite de peticiones", () => {
  it("bloquea al superar el máximo dentro de la ventana", () => {
    const key = `prueba-${Math.random()}`;
    expect(rateLimit(key, 2, 1000)).toBe(true);
    expect(rateLimit(key, 2, 1000)).toBe(true);
    expect(rateLimit(key, 2, 1000)).toBe(false);
  });
});
