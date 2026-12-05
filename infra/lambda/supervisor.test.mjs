// `node --test infra/lambda/*.test.mjs` (no dependencies). Values below are fixtures, never real credentials.
import assert from "node:assert/strict";
import { createHash, createHmac, pbkdf2Sync } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  REQUIRED,
  REQUIRED_MIGRATE,
  childEnvs,
  migrateEnvs,
  migrateOnce,
  forwardHeaders,
  roleStatements,
  scramVerifier,
  sigv4,
} from "./supervisor.mjs";

test("the supervisor needs nothing but Node's standard library", () => {
  // The image holds no node_modules (dockerfile.test.mjs), so an import of anything else fails at start.
  const src = readFileSync(new URL("./supervisor.mjs", import.meta.url), "utf8");
  const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const from of imports) assert.match(from, /^node:/);
  assert.ok(!/\b(require|import)\(/.test(src));
});

test("sigv4 matches AWS's documented example", () => {
  // https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html (IAM ListUsers example).
  const h = sigv4({
    method: "GET",
    path: "/",
    query: "Action=ListUsers&Version=2010-05-08",
    headers: { host: "iam.amazonaws.com", "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
    body: "",
    region: "us-east-1",
    service: "iam",
    credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
    now: new Date("2015-08-30T12:36:00Z"),
  });
  assert.equal(
    h.authorization,
    "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
  );
  assert.equal(h["x-amz-date"], "20150830T123600Z");
});

test("sigv4 signs the session token", () => {
  const h = sigv4({
    method: "POST",
    path: "/",
    headers: { host: "ssm.us-east-1.api.aws" },
    body: "{}",
    region: "us-east-1",
    service: "ssm",
    credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "fixture", sessionToken: "fixture-token" },
  });
  assert.match(h.authorization, /SignedHeaders=host;x-amz-date;x-amz-security-token,/);
  assert.equal(h["x-amz-security-token"], "fixture-token");
});

test("scram verifier is what PostgreSQL computes", () => {
  const salt = Buffer.alloc(16, 7);
  const v = scramVerifier("fixture-password", salt);
  const [head, keys] = v.split("$").slice(1);
  assert.equal(head, `4096:${salt.toString("base64")}`);
  const salted = pbkdf2Sync("fixture-password", salt, 4096, 32, "sha256");
  const stored = createHash("sha256")
    .update(createHmac("sha256", salted).update("Client Key").digest())
    .digest("base64");
  const server = createHmac("sha256", salted).update("Server Key").digest("base64");
  assert.equal(keys, `${stored}:${server}`);
  assert.ok(!v.includes("fixture-password"));
});

test("role statements carry no plaintext password and close idle sessions", () => {
  const sql = roleStatements({
    ownerPassword: "owner-fixture",
    appPassword: "app-fixture",
    migrator: "locksmith_admin",
  }).join("\n");
  assert.ok(!sql.includes("owner-fixture") && !sql.includes("app-fixture"));
  assert.match(sql, /ALTER ROLE locksmith_app SET idle_session_timeout = '60s'/);
  assert.match(sql, /GRANT locksmith_owner TO locksmith_admin/);
  // The owner role gets no right on the database itself (the job queue that made its own schema is gone).
  assert.ok(!/ON DATABASE/.test(sql));
  assert.throws(() => roleStatements({ ownerPassword: "a", appPassword: "b", migrator: "x; DROP" }));
});

test("each server gets only what it reads", () => {
  const p = Object.fromEntries(REQUIRED.map((k) => [k, `${k}-fixture`]));
  const e = childEnvs(p, {
    PATH: "/bin",
    DB_HOST: "db.internal",
    LOCKSMITH_OIDC_ISSUER: "https://issuer",
    LOCKSMITH_OIDC_AUDIENCE: "aud",
  });
  assert.deepEqual(Object.keys(e), ["core", "api"]);
  assert.equal(e.core.LOCKSMITH_CORE_BIND, "127.0.0.1:8090");
  assert.equal(e.api.LOCKSMITH_BIND, "127.0.0.1:8080");
  // Serving never migrates and never holds the master or the owner login.
  for (const env of Object.values(e)) assert.equal(env.DATABASE_OWNER_URL, undefined);
  assert.equal(e.api.LOCKSMITH_MIGRATE_ON_START, "0");
  assert.ok(!REQUIRED.includes("db-master-password") && !REQUIRED.includes("db-owner-password"));
  const withMore = childEnvs(
    { ...p, "db-master-password": "master-fixture", "db-owner-password": "owner-fixture" },
    { DB_HOST: "db" },
  );
  assert.ok(!JSON.stringify(withMore).includes("master-fixture"));
  assert.ok(!JSON.stringify(withMore).includes("owner-fixture"));
  assert.equal(e.api.LOCKSMITH_CORE_URL, "http://127.0.0.1:8090");
  assert.equal(e.api.LOCKSMITH_CORE_SERVICE_TOKEN, e.core.LOCKSMITH_CORE_SERVICE_TOKEN);
  // No mail queue: the API holds no AWS credentials.
  assert.equal(e.api.AWS_ACCESS_KEY_ID, undefined);
  assert.equal(e.api.LOCKSMITH_MAIL_QUEUE_URL, undefined);
  assert.match(
    e.api.DATABASE_URL,
    /^postgres:\/\/locksmith_app:db-app-password-fixture@db\.internal:5432\/locksmith\?sslmode=verify-full&sslrootcert=\/etc\/ssl\/certs\/rds-global-bundle\.pem$/,
  );
  for (const env of Object.values(e)) assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
  assert.equal(e.api.LOCKSMITH_DEV_AUTH, undefined);
  assert.equal(e.api.LOCKSMITH_OIDC_AUDIENCE, "aud");
  // The seal-signing key is optional, and only the core gets it.
  assert.ok(!("LOCKSMITH_CORE_SEAL_SIGNING_KEY" in e.core));
  const sealed = childEnvs({ ...p, "seal-signing-key": "seal-fixture" }, { DB_HOST: "db" });
  assert.equal(sealed.core.LOCKSMITH_CORE_SEAL_SIGNING_KEY, "seal-fixture");
  assert.ok(!JSON.stringify(sealed.api).includes("seal-fixture"));
});

test("with a KMS key, both servers get it and the role's credentials", () => {
  const p = Object.fromEntries(REQUIRED.map((k) => [k, "fixture"]));
  const e = childEnvs(p, {
    DB_HOST: "db",
    LOCKSMITH_AWS_KMS_KEY_ARN: "arn:kms",
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "AKIDFIXTURE",
    AWS_SECRET_ACCESS_KEY: "secret-fixture",
    AWS_SESSION_TOKEN: "session-fixture",
  });
  assert.equal(e.core.LOCKSMITH_CORE_AWS_KMS_KEY_ARN, "arn:kms");
  assert.equal(e.api.LOCKSMITH_AWS_KMS_KEY_ARN, "arn:kms");
  for (const s of [e.core, e.api]) {
    assert.equal(s.AWS_REGION, "us-east-1");
    assert.equal(s.AWS_SECRET_ACCESS_KEY, "secret-fixture");
    assert.equal(s.AWS_SESSION_TOKEN, "session-fixture");
  }
  // Without a key, neither gets the role's credentials.
  const none = childEnvs(p, { DB_HOST: "db", AWS_ACCESS_KEY_ID: "AKIDFIXTURE", AWS_SECRET_ACCESS_KEY: "secret-fixture" });
  for (const s of [none.core, none.api]) assert.equal(s.AWS_SECRET_ACCESS_KEY, undefined);
});

test("the audience and JWKS URL may come from parameters", () => {
  const p = {
    ...Object.fromEntries(REQUIRED.map((k) => [k, "fixture"])),
    "oidc-audience": "client",
    "oidc-jwks-url": "https://cdn/jwks.json",
  };
  const e = childEnvs(p, { DB_HOST: "db", LOCKSMITH_OIDC_ISSUER: "https://issuer" });
  assert.equal(e.api.LOCKSMITH_OIDC_AUDIENCE, "client");
  assert.equal(e.api.LOCKSMITH_OIDC_JWKS_URL, "https://cdn/jwks.json");
});

test("the bearer token comes back from its own header; CloudFront's signature is dropped", () => {
  assert.deepEqual(
    forwardHeaders({ authorization: "AWS4-HMAC-SHA256 fixture", "x-locksmith-authorization": "Bearer t", accept: "a" }),
    {
      authorization: "Bearer t",
      accept: "a",
    },
  );
  assert.deepEqual(forwardHeaders({ authorization: "AWS4-HMAC-SHA256 fixture" }), {});
});

test("the API gets the mail queue and the credentials to reach it only when one is set", () => {
  const e = childEnvs(
    { "db-app-password": "a", "db-owner-password": "o", "db-master-password": "m" },
    {
      DB_HOST: "db.internal",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "AKIDFIXTURE",
      AWS_SECRET_ACCESS_KEY: "secret-fixture",
      LOCKSMITH_MAIL_QUEUE_URL: "https://sqs.us-east-1.amazonaws.com/1/mail",
      LOCKSMITH_CONSOLE_URL: "https://console.example.test",
    },
  );
  // The API serves notifications, so it alone gets the queue and the keys.
  assert.equal(e.api.LOCKSMITH_MAIL_QUEUE_URL, "https://sqs.us-east-1.amazonaws.com/1/mail");
  assert.equal(e.api.AWS_ACCESS_KEY_ID, "AKIDFIXTURE");
  assert.equal(e.api.AWS_SECRET_ACCESS_KEY, "secret-fixture");
  assert.equal(e.api.AWS_REGION, "us-east-1");
  assert.equal(e.core.LOCKSMITH_MAIL_QUEUE_URL, undefined);
  assert.equal(e.core.AWS_ACCESS_KEY_ID, undefined);
  assert.equal(e.api.LOCKSMITH_CONSOLE_URL, "https://console.example.test");
  // The console's address may come from a plain parameter instead.
  const p = childEnvs({ "console-url": "https://d1.cloudfront.net" }, { DB_HOST: "db.internal" });
  assert.equal(p.api.LOCKSMITH_CONSOLE_URL, "https://d1.cloudfront.net");
  assert.equal(p.api.LOCKSMITH_OAUTH_ISSUER, undefined);
  // The agent sign-in's issuer, when the gateway fronts it, comes from a parameter too.
  const o = childEnvs({ "oauth-issuer": "https://gw.example/v1/oauth" }, { DB_HOST: "db.internal" });
  assert.equal(o.api.LOCKSMITH_OAUTH_ISSUER, "https://gw.example/v1/oauth");
});

const migrateParams = Object.fromEntries(REQUIRED_MIGRATE.map((k) => [k, `${k}-fixture`]));

test("migrate mode: both steps use the master login, over verified TLS, and nothing else", () => {
  const e = migrateEnvs(migrateParams, { PATH: "/bin", DB_HOST: "db.internal" });
  assert.deepEqual(Object.keys(e), ["roles", "schema"]);
  assert.equal(
    e.schema.DATABASE_OWNER_URL,
    "postgres://locksmith_admin:db-master-password-fixture@db.internal:5432/locksmith?sslmode=verify-full&sslrootcert=/etc/ssl/certs/rds-global-bundle.pem",
  );
  assert.deepEqual(e.roles, {
    PATH: "/bin",
    HOME: "/tmp",
    PGHOST: "db.internal",
    PGPORT: "5432",
    PGDATABASE: "locksmith",
    PGUSER: "locksmith_admin",
    PGPASSWORD: "db-master-password-fixture",
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: "/etc/ssl/certs/rds-global-bundle.pem",
    PGCONNECT_TIMEOUT: "60",
  });
  // The owner and app passwords reach the database only as SCRAM verifiers in the role statements.
  assert.ok(!JSON.stringify(e).includes("owner-password"));
  assert.ok(!JSON.stringify(e).includes("app-password"));
});

test("migrate mode runs roles, then the schema, and stops at the first failure", async () => {
  const env = { PATH: "/bin", DB_HOST: "db" };
  const calls = [];
  const prepare = async (statements, stepEnv) => {
    calls.push("roles");
    assert.match(statements.at(-1), /^GRANT locksmith_owner TO locksmith_admin$/);
    assert.ok(!statements.join("\n").includes("-fixture"));
    assert.equal(stepEnv.PGUSER, "locksmith_admin");
  };
  const exec = (code) => async (cmd) => (calls.push(cmd), code);

  const ok = await migrateOnce(migrateParams, { root: "/app/", prepare, exec: exec(0), env });
  assert.deepEqual(ok, { ok: true, steps: ["roles", "schema"] });
  assert.deepEqual(calls, ["roles", "/usr/local/bin/locksmith-migrate"]);

  calls.length = 0;
  const failed = await migrateOnce(migrateParams, { root: "/app/", prepare, exec: exec(1), env });
  assert.deepEqual(failed, { ok: false, step: "schema", error: "exit code 1" });
  assert.deepEqual(calls, ["roles", "/usr/local/bin/locksmith-migrate"]);

  calls.length = 0;
  const noRoles = await migrateOnce(migrateParams, {
    root: "/app/",
    prepare: async () => {
      throw new Error("connect failed for postgres://locksmith_admin:secret@db");
    },
    exec: exec(0),
    env,
  });
  assert.deepEqual(noRoles, { ok: false, step: "roles", error: "could not prepare the database roles" });
  assert.deepEqual(calls, []);

  const missing = await migrateOnce({}, { root: "/app/", prepare, exec: exec(0), env });
  assert.equal(missing.ok, false);
  assert.equal(missing.step, "parameters");
});
