#!/usr/bin/env bash
# Browser end-to-end tests of the web console (apps/web/e2e) against the local stack: Postgres, OpenBao, the core
# service and Keycloak from compose, plus the Rust control plane (:8080) and the NestJS API (:3100) started here.
# The dev server routes each /v1 call to its owner by apps/api/route-table.json. Dev-only values from .env.example.
# Usage: scripts/e2e-web.sh [playwright args...]   (`just e2e-web`)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
logs="$root/target/e2e-web"
mkdir -p "$logs"
compose=(docker compose -f infra/compose/compose.yaml --env-file infra/compose/.env.example --profile auth)
if [ -z "${CREW_EXTRA_CA:-}" ] && [ -r "${SSL_CERT_FILE:-}" ] && [ -f "${SSL_CERT_FILE:-}" ]; then export CREW_EXTRA_CA="$SSL_CERT_FILE"; fi
# The core image's build secret defaults to /dev/null, which compose's bake builder refuses to read without a
# privilege flag; an empty file of our own needs none.
if [ -z "${CREW_EXTRA_CA:-}" ]; then
  : >"$logs/no-extra-ca.pem"
  export CREW_EXTRA_CA="$logs/no-extra-ca.pem"
fi
# --build: a core image left from an older checkout would lack routes this tree serves.
"${compose[@]}" up -d --build --wait postgres openbao core keycloak mailpit

set -a
# shellcheck disable=SC1091
. infra/compose/.env.example
set +a
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT

wait_for() { # url name log
  for _ in $(seq 1 180); do
    curl -sf -o /dev/null "$1" && return 0
    sleep 1
  done
  echo "e2e-web: $2 did not come up; last lines of $3:" >&2
  tail -n 40 "$3" >&2
  return 1
}

cargo build -q -p ls-control-plane --bin locksmith-api
LOCKSMITH_BIND=127.0.0.1:8080 LOCKSMITH_MCP_RESOURCE_URL=http://127.0.0.1:8080/mcp \
  target/debug/locksmith-api >"$logs/control-plane.log" 2>&1 &
pids+=($!)
wait_for http://127.0.0.1:8080/readyz "the control plane" "$logs/control-plane.log"

(cd apps/api && JOBS_DATABASE_URL="$DATABASE_OWNER_URL" PORT=3100 LOCKSMITH_CORE_URL="http://127.0.0.1:${LOCKSMITH_CORE_PORT}" LOG_LEVEL=warn npm run -s start) \
  >"$logs/api.log" 2>&1 &
pids+=($!)
wait_for http://127.0.0.1:3100/healthz "the NestJS API" "$logs/api.log"

cd apps/web
npx playwright test "$@"
