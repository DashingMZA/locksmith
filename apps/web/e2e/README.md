# Console end-to-end tests

Playwright tests that drive the web console in Chromium against the real local stack: Keycloak sign-in, the Rust
control plane and the NestJS API. Nothing is mocked.

```sh
just e2e-web-prepare         # once, online: build the images, fetch crates and Chromium
just e2e-web                 # bring up compose, start both APIs, run every test (works offline after the above)
just e2e-web -g "machines"   # one test, by title
E2E_WORKERS=2 just e2e-web   # fewer parallel workers (default 4)
```

**Offline.** Nothing the tests drive reaches the internet: the stack, the console and the sign-in pages are all local.
The compose images `locksmith-dev/core` and `locksmith-dev/keycloak` carry a hash of the files they are built from,
and the script rebuilds one only when that hash changes; their crate, npm and Maven downloads are BuildKit caches.
So after one prepare (or one run) online, runs need no network until a dependency is added or a base image changes.

**Parallel.** Tests run in parallel, 4 workers by default. Each worker signs in as its own person (worker 0 is the
realm's alice, the others are `alice-<n>@locksmith.test`, made by `global-setup.ts` through Keycloak's admin API), so
no two tests share a workspace. The compose stack stays up between runs.

`scripts/e2e-web.sh` starts Postgres, OpenBao, the core service and Keycloak (`docker compose --profile auth`), the
Rust control plane on `:8080` and the NestJS API on `:3100`; Playwright starts the dev server on `localhost:5173`,
which sends each `/v1` call to the server that owns it in `apps/api/route-table.json`. Logs land in
`target/e2e-web/`, and a failed test keeps its trace and screenshot in `apps/web/test-results/`.

The tests sign in as dev-only users (`infra/compose/keycloak/locksmith-realm.json` and `e2e/global-setup.ts`) and
name everything they create with a run stamp, so they can run again on the same database.

Every test also checks that the browser never calls an `/internal` route or a secret's material.
