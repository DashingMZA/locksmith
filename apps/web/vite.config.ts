import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The API is two servers while it moves to NestJS: apps/api/route-table.json names the owner of every route. With
// API_NEST_PROXY set, the routes NestJS owns go there and every other /v1 route goes to API_PROXY (the Rust control
// plane). No path is owned by both, so the path alone picks the server.
const nest = process.env.API_NEST_PROXY;
const table = JSON.parse(readFileSync(new URL("../api/route-table.json", import.meta.url), "utf8")) as {
  routes: { path: string; owner: string }[];
};
const nestPaths = [...new Set(table.routes.filter((r) => r.owner === "nest").map((r) => r.path))];
const pattern = (path: string) => `^${path.replace(/\{[^}]+\}/g, "[^/?]+")}(\\?.*)?$`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist" },
  // With VITE_API_URL=/ the console calls /v1 on this origin, so the browser needs no CORS; API_PROXY is where it goes.
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      ...(nest ? Object.fromEntries(nestPaths.map((p) => [pattern(p), nest])) : {}),
      "/v1": process.env.API_PROXY ?? "http://127.0.0.1:8080",
      // Keycloak's pages, so sign-in and sign-up stay on this origin (see the keycloak service in infra/compose). The
      // Host header is kept, so the endpoints Keycloak advertises from here are on this origin too.
      ...Object.fromEntries(
        ["/realms", "/resources"].map((p) => [
          p,
          { target: process.env.KEYCLOAK_PROXY ?? "http://127.0.0.1:8180", changeOrigin: false },
        ]),
      ),
    },
  },
  test: { exclude: ["e2e/**", "node_modules/**"], environment: "jsdom", setupFiles: ["./src/setup.ts"], globals: true },
});
