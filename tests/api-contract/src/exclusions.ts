// Paths with no scenario yet, each with the reason it is excluded. A scenario file that covers a
// path must delete its row here: the coverage test fails on a row that is already covered.
const NEST_ONLY =
  "Nest-only read (T6): the Rust service has no such route to compare; covered by apps/api members.test.ts";
export const EXCLUDED: Record<string, string> = {
  "GET /v1/orgs": NEST_ONLY,
  "GET /v1/orgs/current/members": NEST_ONLY,
};
