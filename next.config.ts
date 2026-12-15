import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";
const localAddresses = Object.values(networkInterfaces()).flatMap((entries) =>
  (entries || [])
    .filter((entry) => entry.family === "IPv4")
    .map((entry) => entry.address),
);
const config: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  // Las migraciones SQL se leen en tiempo de ejecución.
  outputFileTracingIncludes: {
    "/**": ["./src/server/migrations/**/*"],
  },
  serverExternalPackages: ["better-sqlite3"],
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
  allowedDevOrigins: ["localhost", "127.0.0.1", ...localAddresses],
};
export default config;
