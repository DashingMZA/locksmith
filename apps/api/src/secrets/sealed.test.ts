import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Global, Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ServiceUnavailableException } from "@nestjs/common";
import { AUDIT_SINK, type AdminAuditEvent } from "../audit/audit-sink.js";
import { CORE_CLIENT } from "../core/core.tokens.js";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { OrgsModule } from "../orgs/orgs.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { SecretsModule } from "./secrets.module.js";

// t7: browser-sealed writes against a real Postgres as the app role (row-level security applies). The core is a
// stub that hands out a fresh key id per call; the blobs are shaped like A0-7 but sealed by nobody, which is all the
// API can check without a key.
const DIR = new URL("../../../../services/control-plane/migrations/", import.meta.url);
const DEV_ORG = "x-locksmith-dev-org";

let container: StartedTestContainer;
let db: Database;
let adminUrl: string;
let provisioned = 0;
const core = {
  provisionSealKey: vi.fn(async () => {
    provisioned += 1;
    return {
      key_id: `00000000-0000-4000-8000-${provisioned.toString(16).padStart(12, "0")}`,
      public_key: Buffer.alloc(32, 7).toString("base64"),
      wrapped_private_key: Buffer.alloc(100, 1).toString("base64"),
      wrap_key_id: "gateway:v1",
      signature: Buffer.alloc(64, 9).toString("base64"),
      signing_key_id: "seal-sign:0102030405060708",
    };
  }),
};

/** Records admin events; `fail` makes the next appends fail, as a core that is down would. */
const sink = {
  events: [] as AdminAuditEvent[],
  fail: false,
  append: async () => {},
  async appendAdmin(e: AdminAuditEvent) {
    if (this.fail) throw new ServiceUnavailableException();
    this.events.push(e);
  },
};

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    { provide: AUDIT_SINK, useValue: sink },
    { provide: CORE_CLIENT, useValue: core },
  ],
  exports: [KYSELY, AUDIT_SINK, CORE_CLIENT],
})
class TestDbModule {}

async function app(): Promise<INestApplication> {
  process.env["LOCKSMITH_DEV_AUTH"] = "1";
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule, ProjectsModule, SecretsModule],
    providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
  })
  class M {}
  const mod = await Test.createTestingModule({ imports: [M] }).compile();
  const a = mod.createNestApplication({ logger: false });
  await a.init();
  return a;
}

beforeAll(async () => {
  container = await new GenericContainer("postgres:18.7")
    .withEnvironment({ POSTGRES_PASSWORD: "admin-test-only" })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const hostPort = `${container.getHost()}:${container.getMappedPort(5432)}`;
  adminUrl = `postgres://postgres:admin-test-only@${hostPort}/postgres`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  for (const name of readdirSync(DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await admin.query(readFileSync(fileURLToPath(new URL(name, DIR)), "utf8"));
  await admin.end();
  db = createKysely(`postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`, 4);
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await container?.stop();
});

const MISSING = "00000000-0000-4000-8000-000000000000";

/** An A0-7 header: "LS", format 1, alg, key id. */
const header = (alg: number, keyId: Buffer) => Buffer.concat([Buffer.from([0x4c, 0x53, 1, alg]), keyId]);
const idBytes = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");
const payload = () => Buffer.concat([header(1, Buffer.alloc(16, 5)), Buffer.alloc(40, 3)]).toString("base64");
const hpke = (keyId: string, alg = 3, len = 100) =>
  Buffer.concat([header(alg, idBytes(keyId)), Buffer.alloc(len - 20, 4)]).toString("base64");

async function setup() {
  const a = await app();
  const http = request(a.getHttpServer());
  const org = async (n: string) => (await http.post("/v1/orgs").send({ name: n }).expect(201)).body.id as string;
  const o = await org("A");
  const other = await org("B");
  const p = (await http.post("/v1/projects").set(DEV_ORG, o).send({ name: "p" }).expect(201)).body.id as string;
  const e = (await http.post(`/v1/projects/${p}/environments`).set(DEV_ORG, o).send({ name: "dev" }).expect(201)).body
    .id as string;
  const env = `/v1/projects/${p}/environments/${e}`;
  const s = (await http.post(`${env}/secrets`).set(DEV_ORG, o).send({ name: "db" }).expect(201)).body.id as string;
  return { a, http, o, other, e, env, s, versions: `${env}/secrets/${s}/sealed-versions` };
}

describe("seal key", () => {
  it("is made by the core once per environment and returned without the private half", async () => {
    const { a, http, o, other, e, env } = await setup();
    const before = core.provisionSealKey.mock.calls.length;
    const k = (await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body;
    expect(Object.keys(k).sort()).toEqual([
      "environment_id",
      "key_id",
      "org_id",
      "public_key",
      "signature",
      "signing_key_id",
    ]);
    expect(k).toMatchObject({ org_id: o, environment_id: e, signing_key_id: "seal-sign:0102030405060708" });
    expect(Buffer.from(k.public_key, "base64")).toHaveLength(32);
    expect(Buffer.from(k.signature, "base64")).toHaveLength(64);
    expect((await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body).toEqual(k);
    expect(core.provisionSealKey.mock.calls.length).toBe(before + 1);
    expect(core.provisionSealKey).toHaveBeenLastCalledWith({ org_id: o, environment_id: e });
    await http.get(`${env}/seal-key`).set(DEV_ORG, other).expect(404);
    await http.get(`${env}/seal-key`).expect(401);
    await a.close();
  });

  it("answers 503 when the core cannot make one, and stores nothing", async () => {
    const { a, http, o, env } = await setup();
    core.provisionSealKey.mockRejectedValueOnce(new Error("core said: secret detail"));
    const r = await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(503);
    expect(JSON.stringify(r.body)).not.toContain("secret detail");
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM environment_seal_keys WHERE org_id = $1", [o]);
    await admin.end();
    expect(rows[0].n).toBe(0);
    await a.close();
  });
});

describe("sealed versions", () => {
  it("stores consecutive versions sealed to the active key and lists them", async () => {
    const { a, http, o, env, s, versions } = await setup();
    const k = (await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body;
    const body = (version: number) => ({
      version,
      key_id: k.key_id,
      ciphertext: payload(),
      wrapped_dek: hpke(k.key_id),
    });
    const r = await http.post(versions).set(DEV_ORG, o).send(body(1)).expect(201);
    expect(r.body).toMatchObject({ secret_id: s, version: 1, key_id: `seal:${k.key_id}` });
    expect(Object.keys(r.body).sort()).toEqual(["created_at", "key_id", "secret_id", "version"]);
    await http.post(versions).set(DEV_ORG, o).send(body(1)).expect(409);
    await http.post(versions).set(DEV_ORG, o).send(body(3)).expect(409);
    await http.post(versions).set(DEV_ORG, o).send(body(2)).expect(201);
    const list = (await http.get(`${env}/secrets/${s}/versions`).set(DEV_ORG, o).expect(200)).body.items;
    expect(list.map((v: { version: number }) => v.version)).toEqual([1, 2]);
    expect((await http.get(`${env}/secrets/${s}`).set(DEV_ORG, o).expect(200)).body.version_count).toBe(2);
    await a.close();
  });

  it("gives a detected known service its relay binding, replaces only a catalog one, and refuses an unknown service", async () => {
    const { a, http, o, env, s, versions } = await setup();
    const k = (await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body;
    const body = (version: number, service?: string) => ({
      version,
      key_id: k.key_id,
      ciphertext: payload(),
      wrapped_dek: hpke(k.key_id),
      ...(service ? { service } : {}),
    });
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const bindings = async (secret: string) =>
      (
        await admin.query(
          "SELECT kind, source, spec FROM gateway_binding_defs WHERE spec->>'secret_id' = $1 ORDER BY created_at",
          [secret],
        )
      ).rows;

    await http.post(versions).set(DEV_ORG, o).send(body(1, "nope")).expect(400);
    expect(await bindings(s)).toEqual([]);
    sink.events.length = 0;
    await http.post(versions).set(DEV_ORG, o).send(body(1, "github")).expect(201);
    expect(await bindings(s)).toEqual([
      {
        kind: "http",
        source: "catalog",
        spec: { secret_id: s, origin: "https://api.github.com", header: "Authorization", template: "Bearer {secret}" },
      },
    ]);
    expect(sink.events.map((e) => e.kind)).toEqual(["secret.version_created", "binding.created"]);
    // Another known service replaces a catalog binding.
    await http.post(versions).set(DEV_ORG, o).send(body(2, "anthropic")).expect(201);
    expect((await bindings(s))[0].spec).toMatchObject({ origin: "https://api.anthropic.com", header: "x-api-key" });
    // A person's binding is kept.
    await admin.query("UPDATE gateway_binding_defs SET source = 'manual' WHERE spec->>'secret_id' = $1", [s]);
    await http.post(versions).set(DEV_ORG, o).send(body(3, "stripe")).expect(201);
    expect(await bindings(s)).toMatchObject([{ source: "manual", spec: { origin: "https://api.anthropic.com" } }]);
    // No service, no binding change.
    await http.post(versions).set(DEV_ORG, o).send(body(4)).expect(201);
    expect(await bindings(s)).toHaveLength(1);
    await admin.end();
    await a.close();
  });

  it("records each saved version in the ledger, ids and the version only, and saves nothing it cannot record", async () => {
    const { a, http, o, env, s, versions } = await setup();
    const k = (await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body;
    const body = (version: number) => ({
      version,
      key_id: k.key_id,
      ciphertext: payload(),
      wrapped_dek: hpke(k.key_id),
    });
    sink.events.length = 0;
    await http.post(versions).set(DEV_ORG, o).send(body(1)).expect(201);
    expect(sink.events).toEqual([
      {
        kind: "secret.version_created",
        orgId: o,
        actor: { type: "service", code: "dev_auth" },
        target: { type: "secret", id: s },
        attrs: { version: 1 },
      },
    ]);
    expect(JSON.stringify(sink.events)).not.toContain(body(1).ciphertext);
    sink.fail = true;
    await http.post(versions).set(DEV_ORG, o).send(body(2)).expect(503);
    sink.fail = false;
    // The unrecorded version was rolled back, so 2 is still the next one.
    expect((await http.get(`${env}/secrets/${s}`).set(DEV_ORG, o).expect(200)).body.version_count).toBe(1);
    await http.post(versions).set(DEV_ORG, o).send(body(2)).expect(201);
    expect(sink.events.map((e) => e.attrs)).toEqual([{ version: 1 }, { version: 2 }]);
    await a.close();
  });

  it("refuses a plaintext value, malformed blobs and a key that is not the environment's", async () => {
    const { a, http, o, other, env, versions } = await setup();
    const k = (await http.get(`${env}/seal-key`).set(DEV_ORG, o).expect(200)).body;
    const good = { version: 1, key_id: k.key_id, ciphertext: payload(), wrapped_dek: hpke(k.key_id) };
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, value: "s3cret" })
      .expect(400);
    await http.post(versions).set(DEV_ORG, o).send({ value: "s3cret" }).expect(400);
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, ciphertext: "not base64!" })
      .expect(400);
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, ciphertext: Buffer.alloc(47).toString("base64") })
      .expect(400);
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, wrapped_dek: hpke(k.key_id, 2) })
      .expect(400);
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, wrapped_dek: hpke(k.key_id, 3, 80) })
      .expect(400);
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, wrapped_dek: hpke(MISSING) })
      .expect(400);
    // Sealed to a key that is well formed but not this environment's active key.
    await http
      .post(versions)
      .set(DEV_ORG, o)
      .send({ ...good, key_id: MISSING, wrapped_dek: hpke(MISSING) })
      .expect(409);
    await http.post(versions).set(DEV_ORG, other).send(good).expect(404);
    await http
      .post(versions.replace(/secrets\/[^/]+/, `secrets/${MISSING}`))
      .set(DEV_ORG, o)
      .send(good)
      .expect(404);
    await http.post(versions).send(good).expect(401);
    await http.post(versions).set(DEV_ORG, o).send(good).expect(201);
    await a.close();
  });
});
