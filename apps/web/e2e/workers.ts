// The person each parallel worker signs in as. Dev-only password, not a secret.
export const WORKER_PASSWORD = "alice-dev-only";

/** Worker 0 is the realm's alice (infra/compose/keycloak/locksmith-realm.json); the others are alice-<n>. */
export function workerEmail(index: number): string {
  return index === 0 ? "alice@locksmith.test" : `alice-${index}@locksmith.test`;
}
