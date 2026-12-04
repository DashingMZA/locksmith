import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Global, Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { OrgsModule } from "../orgs/orgs.module.js";
import { CORE_CLIENT } from "../core/core.tokens.js";
import { AUDIT_SINK } from "./audit-sink.js";
import { AuditReadsModule } from "./audit.module.js";

// Task 6.5 slice: the audit read paths against a real Postgres as the app role (row-level security applies). Every
// migration, since the filters read secrets, agents and members.
const DIR = new URL("../../../../services/control-plane/migrations/", import.meta.url);
const MIGRATIONS = readdirSync(DIR)
  .filter((n) => n.endsWith(".sql"))
  .sort();
const DEV_ORG = "x-locksmith-dev-org";

let container: StartedTestContainer;
let db: Database;
let adminUrl: string;
let app: INestApplication;

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    { provide: CORE_CLIENT, useValue: {} },
    { provide: AUDIT_SINK, useValue: { append: async () => {}, appendAdmin: async () => {} } },
  ],
  exports: [KYSELY, AUDIT_SINK, CORE_CLIENT],
})
class TestDbModule {}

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
  for (const name of MIGRATIONS)
    await admin.query(
      readFileSync(
        fileURLToPath(new URL(`../../../../services/control-plane/migrations/${name}`, import.meta.url)),
        "utf8",
      ),
    );
  await admin.end();
  db = createKysely(`postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`, 4);
  process.env["LOCKSMITH_DEV_AUTH"] = "1";
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule, AuditReadsModule],
    providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
  })
  class M {}
  app = (await Test.createTestingModule({ imports: [M] }).compile()).createNestApplication({ logger: false });
  await app.init();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
  await container?.stop();
});

const hex = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

/** Seeds `n` chained events (and optionally a checkpoint and verify runs) for `org` as the admin role. */
async function seed(org: string, n: number, opts: { checkpoint?: boolean; verify?: boolean } = {}) {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    let prev = "00".repeat(32);
    for (let seq = 1; seq <= n; seq++) {
      const h = hex(seq);
      await admin.query(
        `insert into audit_events (org_id, seq, id, at, kind, actor, target, outcome, attrs, prev_hash, hash)
         values ($1, $2, gen_random_uuid(), now(), 'agent.created', 'user:u1', $3, 'ok', '{"k":"v"}', decode($4,'hex'), decode($5,'hex'))`,
        [org, seq, seq % 2 ? `agent:${seq}` : null, prev, h],
      );
      prev = h;
    }
    if (n > 0)
      await admin.query("insert into audit_heads (org_id, seq, hash) values ($1,$2,decode($3,'hex'))", [org, n, prev]);
    if (opts.checkpoint)
      await admin.query(
        "insert into audit_checkpoints (org_id, seq, hash, at, key_id, signature) values ($1,$2,decode($3,'hex'),now(),'audit-checkpoint:1',decode(repeat('00',64),'hex'))",
        [org, n, prev],
      );
    if (opts.verify) {
      await admin.query(
        "insert into audit_verify_runs (org_id, mode, started_at, finished_at, ok, events, checkpoints) values ($1,'db',now()-interval '2 min',now()-interval '1 min',true,1,0)",
        [org],
      );
      await admin.query(
        "insert into audit_verify_runs (org_id, mode, started_at, finished_at, ok, events, checkpoints, broken_seq, break_kind, truncated_at) values ($1,'dir',now()-interval '1 min',now(),false,5,1,3,'hash',4)",
        [org],
      );
    }
  } finally {
    await admin.end();
  }
}

async function newOrg(name: string): Promise<string> {
  return (await request(app.getHttpServer()).post("/v1/orgs").send({ name }).expect(201)).body.id;
}

describe("audit reads", () => {
  it("pages events newest first, shapes each row, and shows an org only its own ledger", async () => {
    const http = request(app.getHttpServer());
    const a = await newOrg("A");
    const b = await newOrg("B");
    await seed(a, 5);
    await seed(b, 2);

    const p1 = (await http.get("/v1/audit/events?limit=2").set(DEV_ORG, a).expect(200)).body;
    expect(p1.items.map((e: { seq: number }) => e.seq)).toEqual([5, 4]);
    expect(typeof p1.next).toBe("string");
    expect(Object.keys(p1.items[0]).sort()).toEqual(
      ["actor", "at", "attrs", "digest", "id", "kind", "outcome", "prev_digest", "seq", "target"].sort(),
    );
    expect(p1.items[0]).toMatchObject({
      seq: 5,
      target: "agent:5",
      attrs: { k: "v" },
      digest: hex(5),
      prev_digest: hex(4),
    });
    expect("target" in p1.items[1]).toBe(false); // seq 4 has no target: the key is absent, like Rust

    const p2 = (await http.get(`/v1/audit/events?limit=2&cursor=${p1.next}`).set(DEV_ORG, a).expect(200)).body;
    expect(p2.items.map((e: { seq: number }) => e.seq)).toEqual([3, 2]);
    const p3 = (await http.get(`/v1/audit/events?limit=2&cursor=${p2.next}`).set(DEV_ORG, a).expect(200)).body;
    expect(p3.items.map((e: { seq: number }) => e.seq)).toEqual([1]);
    expect(p3.next).toBeUndefined();
    expect(p1.items[0].prev_digest).not.toBe("0".repeat(64));
    expect(p3.items[0].prev_digest).toBe("0".repeat(64));

    const other = (await http.get("/v1/audit/events").set(DEV_ORG, b).expect(200)).body;
    expect(other.items.map((e: { seq: number }) => e.seq)).toEqual([2, 1]);
    const st = (await http.get("/v1/audit/status").set(DEV_ORG, b).expect(200)).body;
    expect(st.head_seq).toBe(2);
  });

  it("rejects a bad limit, cursor or query like the Rust API, and an unbound request", async () => {
    const http = request(app.getHttpServer());
    const a = await newOrg("C");
    for (const q of [
      "limit=0",
      "limit=101",
      "limit=x",
      "cursor=!!",
      "cursor=AAAAAAAAAAA",
      "cursor=AAAAAAAAAAA%3D",
      "extra=1",
    ])
      expect((await http.get(`/v1/audit/events?${q}`).set(DEV_ORG, a)).status, q).toBe(400);
    // seq 0 and negative cursors are not valid
    const zero = Buffer.alloc(8).toString("base64url");
    await http.get(`/v1/audit/events?cursor=${zero}`).set(DEV_ORG, a).expect(400);
    // i64::MAX is a valid cursor: a normal empty-or-full page, not an overflow
    const max = Buffer.from("7fffffffffffffff", "hex").toString("base64url");
    await http.get(`/v1/audit/events?cursor=${max}`).set(DEV_ORG, a).expect(200);
    await http.get("/v1/audit/events").expect(401);
    await http.get("/v1/audit/status").expect(401);
  });

  it("reports an empty ledger, then the newest checkpoint and verify run", async () => {
    const http = request(app.getHttpServer());
    const empty = await newOrg("D");
    expect((await http.get("/v1/audit/status").set(DEV_ORG, empty).expect(200)).body).toEqual({ head_seq: 0 });
    expect((await http.get("/v1/audit/events").set(DEV_ORG, empty).expect(200)).body).toEqual({ items: [] });

    const full = await newOrg("E");
    await seed(full, 3, { checkpoint: true, verify: true });
    const st = (await http.get("/v1/audit/status").set(DEV_ORG, full).expect(200)).body;
    expect(st.head_seq).toBe(3);
    expect(st.latest_checkpoint).toMatchObject({ seq: 3, digest: hex(3), key_id: "audit-checkpoint:1" });
    expect(st.latest_verify).toMatchObject({
      mode: "dir",
      ok: false,
      events: 5,
      checkpoints: 1,
      broken_seq: 3,
      break_kind: "hash",
      truncated_at: 4,
    });
  });

  it("filters server-side, combining every filter, and names only the field of a bad one", async () => {
    const http = request(app.getHttpServer());
    const org = await newOrg("F");
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const ids = { p: "", e: "", s: "", agent: "", user: "" };
    try {
      ids.p = (
        await admin.query("insert into projects (org_id, name) values ($1, 'pay') returning id", [org])
      ).rows[0].id;
      ids.e = (
        await admin.query("insert into environments (org_id, project_id, name) values ($1, $2, 'qa') returning id", [
          org,
          ids.p,
        ])
      ).rows[0].id;
      ids.s = (
        await admin.query(
          "insert into secrets (org_id, project_id, environment_id, name) values ($1, $2, $3, 'STRIPE_KEY') returning id",
          [org, ids.p, ids.e],
        )
      ).rows[0].id;
      ids.agent = (
        await admin.query(
          "insert into agents (org_id, name, enrollment_hash) values ($1, 'Claude Code', '$argon2id$test-only') returning id",
          [org],
        )
      ).rows[0].id;
      const rows: [string, string, string | null, string, object, string][] = [
        [
          "relay.attempt",
          `agent:${ids.agent}`,
          `secret:${ids.s}`,
          "pending",
          { host: { host: "api.example.com" } },
          "2026-12-01T10:00:00Z",
        ],
        [
          "relay.denied",
          `agent:${ids.agent}`,
          "secret:00000000-0000-0000-0000-000000000001",
          "no_grant",
          {},
          "2026-12-02T10:00:00Z",
        ],
        ["grant.created", "service:dev", "grant:g1", "ok", { secret_id: ids.s }, "2026-12-03T10:00:00Z"],
        ["auth.sign_in", "user:u1", null, "ok", {}, "2026-12-04T10:00:00Z"],
      ];
      let prev = "00".repeat(32);
      for (const [i, [kind, actor, target, outcome, attrs, at]] of rows.entries()) {
        const h = hex(0x10 + i);
        await admin.query(
          `insert into audit_events (org_id, seq, id, at, kind, actor, target, outcome, attrs, prev_hash, hash)
           values ($1, $2, gen_random_uuid(), $3, $4, $5, $6, $7, $8, decode($9,'hex'), decode($10,'hex'))`,
          [org, i + 1, at, kind, actor, target, outcome, JSON.stringify(attrs), prev, h],
        );
        prev = h;
      }
    } finally {
      await admin.end();
    }
    const kinds = async (q: string) =>
      (await http.get(`/v1/audit/events?${q}`).set(DEV_ORG, org).expect(200)).body.items.map(
        (e: { kind: string }) => e.kind,
      );
    expect(await kinds("kind=relay.*")).toEqual(["relay.denied", "relay.attempt"]);
    expect(await kinds("kind=relay.denied,auth.sign_in")).toEqual(["auth.sign_in", "relay.denied"]);
    expect(await kinds("actor_type=user,service")).toEqual(["auth.sign_in", "grant.created"]);
    expect(await kinds(`actor=agent:${ids.agent}&result=failed`)).toEqual(["relay.denied"]);
    expect(await kinds("result=pending")).toEqual(["relay.attempt"]);
    expect(await kinds("target=grant:g1")).toEqual(["grant.created"]);
    // A project or environment matches its secret as the target or named in the attributes.
    expect(await kinds(`project=${ids.p}`)).toEqual(["grant.created", "relay.attempt"]);
    expect(await kinds(`environment=${ids.e}&kind=relay.*`)).toEqual(["relay.attempt"]);
    expect(await kinds(`project=00000000-0000-4000-8000-000000000009,${ids.p}&kind=grant.*`)).toEqual([
      "grant.created",
    ]);
    expect(await kinds("from=2026-12-02T00:00:00Z&to=2026-12-04T00:00:00Z")).toEqual(["grant.created", "relay.denied"]);
    // Search: attributes, the agent's and the secret's names, case-insensitive.
    expect(await kinds("q=API.EXAMPLE")).toEqual(["relay.attempt"]);
    expect(await kinds("q=claude code")).toEqual(["relay.denied", "relay.attempt"]);
    expect(await kinds("q=stripe_key&kind=relay.*")).toEqual(["relay.attempt"]);
    expect(await kinds("q=%20%20")).toHaveLength(4);
    for (const q of [
      "kind=Relay",
      "kind=relay*",
      "actor=nobody",
      "actor_type=robot",
      "result=denied",
      "project=not-a-uuid",
      "from=yesterday",
      "kind=a&kind=b",
      `q=${"x".repeat(101)}`,
    ]) {
      const r = await http.get(`/v1/audit/events?${q}`).set(DEV_ORG, org);
      expect(r.status, q).toBe(400);
      expect(r.text, q).not.toContain("yesterday");
    }
  });
});
