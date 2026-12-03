// Browser end-to-end tests of the console against the local stack: Keycloak sign-in, the Rust control plane and the
// NestJS API, through the dev server's proxy. `just e2e-web` starts what they need; see e2e/README.md.
import { createPrivateKey, createPublicKey } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

/**
 * The public half of the compose core's dev-only seal-signing seed (bytes 0x20..0x3f, the default of
 * LOCKSMITH_CORE_SEAL_SIGNING_KEY in infra/compose/compose.yaml), which the console pins.
 */
function devSealVerifyingKey(): string {
  const seed = Buffer.from(Array.from({ length: 32 }, (_, i) => 0x20 + i));
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const jwk = createPublicKey(createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" })).export({ format: "jwk" });
  return Buffer.from(jwk.x!, "base64url").toString("base64");
}

const issuer = process.env.LOCKSMITH_OIDC_ISSUER ?? "http://localhost:5173/realms/locksmith";

export default defineConfig({
  testDir: "e2e",
  // Each worker signs in as its own seeded person (e2e/global-setup.ts), so tests share no workspace.
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS) || 4,
  globalSetup: "./e2e/global-setup.ts",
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
      VITE_SEAL_VERIFYING_KEY: process.env.VITE_SEAL_VERIFYING_KEY ?? devSealVerifyingKey(),
      API_PROXY: process.env.API_PROXY ?? "http://127.0.0.1:8080",
      API_NEST_PROXY: process.env.API_NEST_PROXY ?? "http://127.0.0.1:3100",
    },
  },
});
