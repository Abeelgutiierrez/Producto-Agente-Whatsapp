import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Panel } from "@/components/panel";
import { AnaxLogo } from "@/components/brand";
import { SESSION_COOKIE, isSignedIn, panelPassword } from "@/server/auth";
import "./login.css";

export const metadata: Metadata = {
  title: "Panel del negocio",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  "1": "Contraseña incorrecta.",
  espera: "Demasiados intentos. Espera 15 minutos y vuelve a probar.",
};

export default async function PanelPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (!panelPassword())
    return (
      <Shell>
        <h1>Falta configurar el acceso</h1>
        <p>
          Define la variable de entorno <code>PANEL_PASSWORD</code> con la
          contraseña del panel y vuelve a arrancar la aplicación. Consulta el
          README para más detalles.
        </p>
      </Shell>
    );
  const jar = await cookies();
  if (isSignedIn(jar.get(SESSION_COOKIE)?.value)) return <Panel />;
  const raw = (await searchParams).error;
  const error = ERRORS[String(Array.isArray(raw) ? raw[0] : raw || "")];
  return (
    <Shell>
      <h1>Panel del negocio</h1>
      <p>Introduce la contraseña para gestionar tu agenda.</p>
      <form method="post" action="/api/auth/login">
        <label className="field">
          Contraseña
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            autoFocus
          />
        </label>
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        <button className="button primary full">Entrar</button>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="login-page">
      <section className="login-card">
        {children}
        <footer>
          <AnaxLogo className="login-logo" />
        </footer>
      </section>
    </main>
  );
}
