# Console end-to-end tests

Playwright tests that drive the web console in Chromium against the real local stack: Keycloak sign-in, the Rust
control plane and the NestJS API. Nothing is mocked.

```sh
just e2e-web                 # bring up compose, start both APIs, run every test
just e2e-web -g "machines"   # one test, by title
```

`scripts/e2e-web.sh` starts Postgres, OpenBao, the core service and Keycloak (`docker compose --profile auth`), the
Rust control plane on `:8080` and the NestJS API on `:3100`; Playwright starts the dev server on `localhost:5173`,
which sends each `/v1` call to the server that owns it in `apps/api/route-table.json`. Logs land in
`target/e2e-web/`, and a failed test keeps its trace and screenshot in `apps/web/test-results/`.

The tests sign in as the seeded realm users (`infra/compose/keycloak/locksmith-realm.json`, dev-only passwords) and
name everything they create with a run stamp, so they can run again on the same database.

Every test also checks that the browser never calls an `/internal` route or a secret's material.
