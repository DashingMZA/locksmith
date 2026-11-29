// Paths with no scenario yet, each with the reason it is excluded. A scenario file that covers a
// path must delete its row here: the coverage test fails on a row that is already covered.
export const EXCLUDED: Record<string, string> = {
  "GET /v1/oauth/connections":
    "Nest-only route (no Rust twin to compare); covered by apps/api vitest on real Postgres (c1 6.4)",
  "GET /v1/oauth/providers":
    "Nest-only route (no Rust twin to compare); covered by apps/api vitest on real Postgres (c1 6.4)",
  "GET /v1/oauth/connection-grants":
    "Nest-only route (no Rust twin to compare); covered by apps/api vitest on real Postgres (c1 6.4)",
  "POST /v1/oauth/connection-grants":
    "Nest-only route (no Rust twin to compare); covered by apps/api vitest on real Postgres (c1 6.4)",
  "DELETE /v1/oauth/connection-grants/{id}":
    "Nest-only route (no Rust twin to compare); covered by apps/api vitest on real Postgres (c1 6.4)",
};
