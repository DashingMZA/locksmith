// The API image holds the two Rust servers and the supervisor, and nothing from npm: no workspace package, no
// node_modules and no install step. The supervisor uses Node's standard library only (supervisor.test.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const dockerfile = readFileSync(new URL("./Dockerfile", import.meta.url), "utf8");
const lines = dockerfile.split("\n").filter((l) => !l.startsWith("#"));
// The runtime stage: what the image holds.
const runtime = lines.slice(lines.findLastIndex((l) => l.startsWith("FROM ")));

test("the image is built without npm and holds no node_modules", () => {
  for (const l of lines) assert.ok(!/\bnpm\b|node_modules|apps\/|packages\//.test(l), l);
});

test("the image holds the binaries and the one script the supervisor starts", () => {
  for (const bin of ["locksmith-api", "locksmith-core", "locksmith-migrate"]) {
    assert.ok(runtime.includes(`COPY --from=rust /src/target/release/${bin} /usr/local/bin/${bin}`), bin);
  }
  assert.ok(runtime.includes("COPY infra/lambda/supervisor.mjs infra/lambda/supervisor.mjs"));
  // The migrate mode sets the database roles' passwords with psql.
  assert.ok(runtime.some((l) => /apt-get install .*\bpostgresql-client\b/.test(l)));
  // Every COPY of a file comes from the Rust stage, the adapter or the supervisor itself.
  for (const l of runtime.filter((x) => x.startsWith("COPY "))) {
    assert.match(l, /^COPY (--from=(rust|lwa) |infra\/lambda\/supervisor\.mjs )/, l);
  }
});
