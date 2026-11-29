import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist" },
  // With VITE_API_URL=/ the console calls /v1 on this origin, so the browser needs no CORS; API_PROXY is where it goes.
  server: { port: 5173, strictPort: true, proxy: { "/v1": process.env.API_PROXY ?? "http://127.0.0.1:8080" } },
  test: { exclude: ["e2e/**", "node_modules/**"], environment: "jsdom", setupFiles: ["./src/setup.ts"], globals: true },
});
