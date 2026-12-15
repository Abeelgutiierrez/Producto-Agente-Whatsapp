import type { Metadata } from "next";
import {
  Geist,
  Geist_Mono,
  Instrument_Sans,
  Unbounded,
} from "next/font/google";
import { getStore } from "@/server/db";
import "./globals.css";
import "./panel.css";
import "./brand.css";
import "./booking.css";

// Instrument Sans para leer y Unbounded para los titulares de la página pública.
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--font-sans" });
const display = Unbounded({ subsets: ["latin"], variable: "--font-display" });
// El panel del negocio usa Geist.
const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

// El nombre del negocio se lee de la base de datos en cada petición.
export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  const { business } = getStore().read();
  return {
    title: `${business.name} · Reserva tu cita`,
    description:
      business.tagline ||
      "Reserva, cambia o cancela tu cita online en un minuto.",
  };
}
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="es"
      className={`${sans.variable} ${display.variable} ${geist.variable} ${mono.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
