// Browser end-to-end tests of the console against the local stack: Keycloak sign-in, the Rust control plane and the
// NestJS API, through the dev server's proxy. `just e2e-web` starts what they need; see e2e/README.md.
import { defineConfig, devices } from "@playwright/test";

const issuer = process.env.LOCKSMITH_OIDC_ISSUER ?? "http://localhost:5173/realms/locksmith";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    // The Keycloak client allows localhost:5173 only.
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npx vite --host localhost",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      VITE_API_URL: "/",
      VITE_OIDC_ISSUER: issuer,
      VITE_OIDC_CLIENT_ID: "locksmith-web",
      // The public half of the compose core's dev-only seal-signing seed (infra/compose/.env.example).
      VITE_SEAL_VERIFYING_KEY: process.env.VITE_SEAL_VERIFYING_KEY ?? "Kay64UG8yvCyLhqU000LxzYeUm0L/hLIl5S8kyKWbdc=",
      API_PROXY: process.env.API_PROXY ?? "http://127.0.0.1:8080",
      API_NEST_PROXY: process.env.API_NEST_PROXY ?? "http://127.0.0.1:3100",
    },
  },
});
