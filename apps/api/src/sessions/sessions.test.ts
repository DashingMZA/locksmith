import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Global, Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUDIT_SINK, type AdminAuditEvent } from "../audit/audit-sink.js";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { OrgsModule } from "../orgs/orgs.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { SessionsModule } from "./sessions.module.js";

// T8 tasks 2.1 and 2.2: live sessions, revoke one or all, pause and resume, against a real Postgres as the app role
// (row-level security applies). The gateway's side (report and read) is the Rust control plane's, tested there.
const DIR = new URL("../../../../services/control-plane/migrations/", import.meta.url);
const DEV_ORG = "x-locksmith-dev-org";
const MISSING = "00000000-0000-4000-8000-000000000000";

let container: StartedTestContainer;
let db: Database;
let admin: pg.Client;
let events: AdminAuditEvent[] = [];
let failAudit = false;

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    {
      provide: AUDIT_SINK,
      useValue: {
        append: async () => {},
        appendAdmin: async (e: AdminAuditEvent) => {
          if (failAudit) throw new Error("audit down");
          events.push(e);
        },
      },
    },
  ],
  exports: [KYSELY, AUDIT_SINK],
})
class TestDbModule {}

async function app(): Promise<INestApplication> {
  process.env["LOCKSMITH_DEV_AUTH"] = "1";
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule, SessionsModule],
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
  admin = new pg.Client({ connectionString: `postgres://postgres:admin-test-only@${hostPort}/postgres` });
  await admin.connect();
  for (const name of readdirSync(DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort())
    await admin.query(readFileSync(fileURLToPath(new URL(name, DIR)), "utf8"));
  db = createKysely(`postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`, 4);
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await admin?.end();
  await container?.stop();
});

beforeEach(() => {
  events = [];
  failAudit = false;
});

/** An org with one agent, as the superuser (no RLS). */
async function orgWithAgent(http: ReturnType<typeof request>, name: string) {
  const org = (await http.post("/v1/orgs").send({ name }).expect(201)).body.id as string;
  const agent = (
    await admin.query<{ id: string }>(
      "INSERT INTO agents (org_id, name, enrollment_hash) VALUES ($1, $2, '$argon2id$stub') RETURNING id",
      [org, `${name}-agent`],
    )
  ).rows[0]!.id;
  return { org, agent };
}

/** A session as the gateway would report it, `ago` seconds after it was last seen. */
async function session(org: string, agent: string, jti: string, kind: string, ago = 0): Promise<string> {
  const r = await admin.query<{ id: string }>(
    `INSERT INTO agent_sessions (org_id, agent_id, token_jti, kind, slug, last_seen_at)
     VALUES ($1, $2, $3, $4, 'agent', now() - make_interval(secs => $5)) RETURNING id`,
    [org, agent, jti, kind, ago],
  );
  return r.rows[0]!.id;
}

const jti = () => crypto.randomUUID();

describe("agent sessions", () => {
  it("lists only live, unrevoked sessions of the bound org, without a token id", async () => {
    const a = await app();
    const http = request(a.getHttpServer());
    const x = await orgWithAgent(http, "list-x");
    const y = await orgWithAgent(http, "list-y");
    const live = await session(x.org, x.agent, jti(), "mcp");
    await session(x.org, x.agent, jti(), "http", 60); // idle for a minute: not live
    await session(y.org, y.agent, jti(), "pg");
    const r = await http.get("/v1/agent-sessions").set(DEV_ORG, x.org).expect(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ id: live, agent_id: x.agent, agent_name: "list-x-agent", kind: "mcp" });
    expect(Object.keys(r.body.items[0]).sort()).toEqual([
      "agent_id",
      "agent_name",
      "id",
      "kind",
      "last_seen_at",
      "slug",
      "started_at",
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/jti/);
    await http.get("/v1/agent-sessions").expect(401);
    await a.close();
  });

  it("revokes one session's token, audits it, and refuses an unknown or another org's session", async () => {
    const a = await app();
    const http = request(a.getHttpServer());
    const x = await orgWithAgent(http, "rev-x");
    const y = await orgWithAgent(http, "rev-y");
    const t = jti();
    const one = await session(x.org, x.agent, t, "mcp");
    await session(x.org, x.agent, t, "http"); // the same token, used for another kind
    const keep = await session(x.org, x.agent, jti(), "pg");
    const theirs = await session(y.org, y.agent, jti(), "mcp");

    await http.post(`/v1/agent-sessions/${theirs}/revoke`).set(DEV_ORG, x.org).expect(404);
    await http.post(`/v1/agent-sessions/${MISSING}/revoke`).set(DEV_ORG, x.org).expect(404);
    await http.post("/v1/agent-sessions/not-a-uuid/revoke").set(DEV_ORG, x.org).expect(404);
    await http.post(`/v1/agent-sessions/${one}/revoke`).set(DEV_ORG, x.org).expect(204);
    await http.post(`/v1/agent-sessions/${one}/revoke`).set(DEV_ORG, x.org).expect(404);

    const left = (await http.get("/v1/agent-sessions").set(DEV_ORG, x.org).expect(200)).body.items;
    expect(left.map((s: { id: string }) => s.id)).toEqual([keep]);
    expect(events).toEqual([
      {
        kind: "session.revoked",
        orgId: x.org,
        actor: { type: "service", code: "dev_auth" },
        target: { type: "agent", id: x.agent },
        attrs: { session_id: one },
      },
    ]);
    await a.close();
  });

  it("revokes every live session at once and records the count", async () => {
    const a = await app();
    const http = request(a.getHttpServer());
    const x = await orgWithAgent(http, "all-x");
    const y = await orgWithAgent(http, "all-y");
    await session(x.org, x.agent, jti(), "mcp");
    await session(x.org, x.agent, jti(), "http");
    await session(y.org, y.agent, jti(), "mcp");
    const r = await http.post("/v1/agent-sessions/revoke-all").set(DEV_ORG, x.org).expect(200);
    expect(r.body).toEqual({ revoked: 2 });
    expect((await http.get("/v1/agent-sessions").set(DEV_ORG, x.org)).body.items).toEqual([]);
    expect((await http.get("/v1/agent-sessions").set(DEV_ORG, y.org)).body.items).toHaveLength(1);
    expect(events).toEqual([expect.objectContaining({ kind: "session.revoked", attrs: { sessions_revoked: 2 } })]);
    await a.close();
  });

  it("rolls a revoke back when the ledger cannot record it", async () => {
    const a = await app();
    const http = request(a.getHttpServer());
    const x = await orgWithAgent(http, "fail-x");
    const s = await session(x.org, x.agent, jti(), "mcp");
    failAudit = true;
    const r = await http.post(`/v1/agent-sessions/${s}/revoke`).set(DEV_ORG, x.org);
    expect(r.status).toBeGreaterThanOrEqual(500);
    failAudit = false;
    expect((await http.get("/v1/agent-sessions").set(DEV_ORG, x.org)).body.items).toHaveLength(1);
    await a.close();
  });
});

describe("agent pause", () => {
  it("pauses and resumes every agent, recording each change once", async () => {
    const a = await app();
    const http = request(a.getHttpServer());
    const x = await orgWithAgent(http, "pause-x");
    const y = await orgWithAgent(http, "pause-y");
    expect((await http.get("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).expect(200)).body).toEqual({
      paused: false,
    });
    await http.put("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).send({ paused: true }).expect(200);
    await http.put("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).send({ paused: true }).expect(200);
    expect((await http.get("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org)).body).toEqual({ paused: true });
    expect((await http.get("/v1/orgs/current/agent-pause").set(DEV_ORG, y.org)).body).toEqual({ paused: false });
    const row = await admin.query("SELECT agents_paused FROM orgs WHERE id = $1", [x.org]);
    expect(row.rows[0].agents_paused).toBe(true);
    await http.put("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).send({ paused: false }).expect(200);
    expect(events.map((e) => e.kind)).toEqual(["agents.paused", "agents.resumed"]);
    expect(events[0]).toMatchObject({ target: { type: "org", id: x.org }, attrs: {} });

    await http.put("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).send({ paused: "yes" }).expect(400);
    await http.put("/v1/orgs/current/agent-pause").set(DEV_ORG, x.org).send({ paused: true, x: 1 }).expect(400);
    await http.put("/v1/orgs/current/agent-pause").send({ paused: true }).expect(401);
    await a.close();
  });
});
