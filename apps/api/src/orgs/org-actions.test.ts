import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Global, Module, ServiceUnavailableException, type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUDIT_SINK, type AdminAuditEvent } from "../audit/audit-sink.js";
import { HUMAN_AUTH } from "../auth/auth.guard.js";
import type { HumanIdentity } from "../auth/human-auth.js";
import { CORE_CLIENT } from "../core/core.tokens.js";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { MembersModule } from "./members.module.js";
import { OrgsModule } from "./orgs.module.js";

// T6 task 4.2: a signed-in person creates, renames and deletes a team org, against a real Postgres with every
// migration applied, as the app role. The Rust core is replaced by `sink`, which appends the way the core does:
// on its own connection, creating the org's `audit_heads` row, whose foreign key needs the org to be committed
// and must not wait on a lock the request holds.
const DIR = fileURLToPath(new URL("../../../../services/control-plane/migrations/", import.meta.url));
const DEV_ORG = "x-locksmith-dev-org";
const ORG = "x-locksmith-org";

let container: StartedTestContainer;
let db: Database;
let admin: pg.Client;
let app: INestApplication;

const sink = {
  events: [] as AdminAuditEvent[],
  fail: false,
  append: async () => {},
  async appendAdmin(e: AdminAuditEvent) {
    if (this.fail) throw new ServiceUnavailableException();
    await db.transaction().execute(async (tx) => {
      await sql`select set_config('app.org_id', ${e.orgId}, true), set_config('lock_timeout', '3s', true)`.execute(tx);
      await sql`insert into audit_heads (org_id) values (${e.orgId}) on conflict (org_id) do nothing`.execute(tx);
    });
    this.events.push(e);
  },
};

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    { provide: AUDIT_SINK, useValue: sink },
    { provide: CORE_CLIENT, useValue: {} },
  ],
  exports: [KYSELY, AUDIT_SINK, CORE_CLIENT],
})
class TestDbModule {}

// The bearer token is the subject. A subject that starts with `x` has an unverified email.
const fakeAuth = {
  verify: async (token: string): Promise<HumanIdentity> => {
    if (!/^[a-z]+$/.test(token)) throw new Error("bad token");
    return {
      issuer: "https://id.example.test/realms/acme",
      subject: token,
      email: `${token}@acme.test`,
      emailVerified: !token.startsWith("x"),
    };
  },
};

type Verb = "get" | "post" | "put" | "patch" | "delete";
/** A request as `who`; `org` selects an org with `X-Locksmith-Org` (none: the personal org). */
const call = (verb: Verb, path: string, who: string, opts: { org?: string; body?: object } = {}) => {
  let r = request(app.getHttpServer())[verb](path).set("authorization", `Bearer ${who}`);
  if (opts.org) r = r.set(ORG, opts.org);
  return opts.body ? r.send(opts.body) : r;
};
const rows = async (text: string, values: unknown[] = []) => (await admin.query(text, values)).rows;
const one = async (text: string, values: unknown[] = []) => (await rows(text, values))[0];
const count = async (table: string, org: string) =>
  (await one(`select count(*)::int as n from ${table} where org_id = $1`, [org])).n as number;
const plant = (org: string, user: string, role: string) =>
  admin.query("insert into memberships (org_id, user_id, role) values ($1, $2, $3)", [org, user, role]);
const create = async (who: string, name: string) =>
  (await call("post", "/v1/orgs", who, { body: { name } }).expect(201)).body.id as string;
const mine = async (who: string) =>
  (await call("get", "/v1/orgs", who).expect(200)).body.items as { id: string; role: string; personal: boolean }[];
const nameOf = async (org: string) => (await one("select name from orgs where id = $1", [org])).name;
/** A project with an environment, an agent, an MCP client and an open invite: a used org, short of a secret. */
async function fill(org: string, inviter: string) {
  const project = (await one("insert into projects (org_id, name) values ($1, 'p') returning id", [org])).id;
  const env = (
    await one("insert into environments (org_id, project_id, name) values ($1, $2, 'e') returning id", [org, project])
  ).id;
  await admin.query("insert into agents (org_id, name, enrollment_hash) values ($1, 'a', '$argon2id$placeholder')", [
    org,
  ]);
  await admin.query(
    `insert into invites (org_id, email, role, token_hash, invited_by, expires_at)
     values ($1, 'new@acme.test', 'member', sha256(uuidv7()::text::bytea), $2, now() + interval '1 day')`,
    [org, inviter],
  );
  await admin.query("insert into mcp_clients (org_id, layer, client_id, principal) values ($1, 'hub', 'c', 'p')", [
    org,
  ]);
  return { project, env };
}

type Person = { id: string; org: string };
let alice: Person, bob: Person, carol: Person, dave: Person;

beforeAll(async () => {
  container = await new GenericContainer("postgres:18.7")
    .withEnvironment({ POSTGRES_PASSWORD: "admin-test-only" })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const hostPort = `${container.getHost()}:${container.getMappedPort(5432)}`;
  admin = new pg.Client({ connectionString: `postgres://postgres:admin-test-only@${hostPort}/postgres` });
  await admin.connect();
  for (const name of readdirSync(DIR).sort()) await admin.query(readFileSync(DIR + name, "utf8"));
  db = createKysely(`postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`, 4);

  process.env["LOCKSMITH_DEV_AUTH"] = "1";
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule, MembersModule],
    providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
  })
  class M {}
  const mod = await Test.createTestingModule({ imports: [M] })
    .overrideProvider(HUMAN_AUTH)
    .useValue(fakeAuth)
    .compile();
  app = mod.createNestApplication({ logger: false });
  await app.init();

  // First sign-ins create each person with a personal org they own.
  for (const who of ["alice", "bob", "carol", "dave"]) await call("get", "/v1/orgs/current", who).expect(200);
  const user = (subject: string) => one("select id, personal_org_id as org from users where subject = $1", [subject]);
  [alice, bob, carol, dave] = [await user("alice"), await user("bob"), await user("carol"), await user("dave")];
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
  await admin?.end();
  await container?.stop();
});

beforeEach(() => {
  sink.events.length = 0;
  sink.fail = false;
});

describe("create", () => {
  it("a signed-in person creates a team org, owns it, lists it and acts in it", async () => {
    // The org header plays no part in a create, even one that names no org of the caller.
    const res = await call("post", "/v1/orgs", "alice", { body: { name: "Acme" }, org: dave.org }).expect(201);
    const id = res.body.id as string;
    expect(res.headers["location"]).toBe(`/v1/orgs/${id}`);
    expect(Object.keys(res.body).sort()).toEqual(["created_at", "id", "name", "region", "updated_at"]);
    expect(await rows("select user_id, role from memberships where org_id = $1", [id])).toEqual([
      { user_id: alice.id, role: "owner" },
    ]);
    expect(await mine("alice")).toContainEqual({ id, name: "Acme", personal: false, role: "owner" });
    expect((await call("get", "/v1/orgs/current", "alice", { org: id }).expect(200)).body).toEqual(res.body);
    expect((await call("get", "/v1/orgs/current/members", "alice", { org: id }).expect(200)).body.items).toHaveLength(
      1,
    );
    expect(sink.events).toEqual([
      {
        kind: "org.created",
        orgId: id,
        actor: { type: "user", id: alice.id },
        target: { type: "org", id },
        attrs: {},
      },
    ]);
    // Nobody else sees or reaches it.
    expect((await mine("bob")).map((o) => o.id)).toEqual([bob.org]);
    await call("get", "/v1/orgs/current", "bob", { org: id }).expect(404);
  });

  it("refuses a bad token, an unverified email and a bad name, and creates nothing", async () => {
    const before = (await one("select count(*)::int as n from orgs")).n;
    await request(app.getHttpServer())
      .post("/v1/orgs")
      .set("authorization", "Bearer NOT.A.TOKEN")
      .send({ name: "A" })
      .expect(401);
    await call("post", "/v1/orgs", "xavier", { body: { name: "A" } }).expect(403);
    await call("post", "/v1/orgs", "alice", { body: {} }).expect(400);
    await call("post", "/v1/orgs", "alice", { body: { name: "  " } }).expect(400);
    await call("post", "/v1/orgs", "alice", { body: { name: "A", extra: 1 } }).expect(400);
    expect((await one("select count(*)::int as n from orgs")).n).toBe(before);
    expect(sink.events).toEqual([]);
  });

  it("is undone when the ledger append fails: the org is marked deleted, on nobody's list", async () => {
    sink.fail = true;
    await call("post", "/v1/orgs", "alice", { body: { name: "Unaudited" } }).expect(503);
    expect(await rows("select 1 from orgs where name = 'Unaudited' and deleted_at is null")).toEqual([]);
    expect(await rows("select 1 from orgs where name = 'Unaudited' and deleted_at is not null")).toHaveLength(1);
    expect(
      (await call("get", "/v1/orgs", "alice").expect(200)).body.items.map((o: { name: string }) => o.name),
    ).not.toContain("Unaudited");
  });

  it("the dev-auth create is unchanged: no token, no member, no ledger event", async () => {
    const res = await request(app.getHttpServer()).post("/v1/orgs").send({ name: "Dev" }).expect(201);
    expect(res.headers["location"]).toBe(`/v1/orgs/${res.body.id}`);
    expect(await count("memberships", res.body.id)).toBe(0);
    expect(sink.events).toEqual([]);
    await request(app.getHttpServer()).get("/v1/orgs/current").set(DEV_ORG, res.body.id).expect(200);
  });
});

describe("rename", () => {
  let team: string;
  /** `org: null` sends no org header: the request acts in the personal org. */
  const rename = (who: string, name: string, org: string | null = team, path = org) =>
    call("patch", `/v1/orgs/${path}`, who, { ...(org ? { org } : {}), body: { name } });
  beforeAll(async () => {
    team = await create("alice", "Team");
    await plant(team, bob.id, "admin");
    await plant(team, carol.id, "member");
  });

  it("an owner and an admin can, and the ledger records it without the name", async () => {
    const before = (await call("get", "/v1/orgs/current", "alice", { org: team }).expect(200)).body;
    const res = await rename("alice", "Team Two").expect(200);
    expect(res.body).toMatchObject({ id: team, name: "Team Two", created_at: before.created_at });
    expect(res.body.updated_at > before.updated_at).toBe(true);
    expect((await rename("bob", "Team Three").expect(200)).body.name).toBe("Team Three");
    expect(await nameOf(team)).toBe("Team Three");
    expect(sink.events.map((e) => [e.kind, e.orgId, e.actor, e.attrs])).toEqual([
      ["org.renamed", team, { type: "user", id: alice.id }, {}],
      ["org.renamed", team, { type: "user", id: bob.id }, {}],
    ]);
    // The personal org can be renamed by its owner too.
    await rename("alice", "Mine", null, alice.org).expect(200);
  });

  it("a member is 403; a non-member, another path id and a malformed one are 404; the dev header is 401", async () => {
    const before = await nameOf(team);
    await rename("carol", "No").expect(403);
    await rename("dave", "No").expect(404);
    // Bound to one org, naming another in the path: both ways round, and across people.
    await rename("alice", "No", team, alice.org).expect(404);
    await rename("alice", "No", null, team).expect(404);
    await rename("dave", "No", null, team).expect(404);
    await rename("alice", "No", team, "not-a-uuid").expect(404);
    await request(app.getHttpServer()).patch(`/v1/orgs/${team}`).set(DEV_ORG, team).send({ name: "No" }).expect(401);
    await rename("alice", " ").expect(400);
    await call("patch", `/v1/orgs/${team}`, "alice", { org: team, body: { name: "No", region: "x" } }).expect(400);
    expect(await nameOf(team)).toBe(before);
    expect(await nameOf(alice.org)).not.toBe("No");
    expect(sink.events).toEqual([]);
  });

  it("is rolled back when the ledger append fails", async () => {
    const before = await nameOf(team);
    sink.fail = true;
    await rename("alice", "Unaudited").expect(503);
    expect(await nameOf(team)).toBe(before);
  });
});

describe("icon", () => {
  let team: string;
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=";
  const put = (who: string, icon: string | null) =>
    call("put", "/v1/orgs/current/icon", who, { org: team, body: { icon } });
  const get = (who: string) => call("get", "/v1/orgs/current/icon", who, { org: team });
  beforeAll(async () => {
    sink.fail = false; // the rename tests leave the ledger failing
    team = await create("alice", "Icons");
    await plant(team, bob.id, "admin");
    await plant(team, carol.id, "member");
  });

  it("an owner or admin sets and clears it, everyone in the org reads it, and it is not a ledger event", async () => {
    expect((await get("carol").expect(200)).body).toEqual({ icon: null });
    expect((await put("alice", png).expect(200)).body).toEqual({ icon: png });
    expect((await get("carol").expect(200)).body).toEqual({ icon: png });
    expect((await one("select icon from orgs where id = $1", [team])).icon).toBe(png);
    expect((await put("bob", null).expect(200)).body).toEqual({ icon: null });
    expect((await get("alice").expect(200)).body).toEqual({ icon: null });
    expect(sink.events).toEqual([]);
  });

  it("a member is 403, a non-member 404, and anything but a small image data URL is 400", async () => {
    await put("carol", png).expect(403);
    await put("dave", png).expect(404);
    await get("dave").expect(404);
    for (const bad of [
      "https://example.com/logo.png",
      "data:text/html;base64,PHNjcmlwdD4=",
      "data:image/png;base64,not base64!",
      `data:image/png;base64,${"A".repeat(90_000)}`,
    ])
      await put("alice", bad).expect(400);
    await call("put", "/v1/orgs/current/icon", "alice", { org: team, body: { icon: png, extra: 1 } }).expect(400);
    expect((await one("select icon from orgs where id = $1", [team])).icon).toBeNull();
  });
});

describe("delete", () => {
  let team: string;
  const del = (who: string, org: string | null = team, path = org) =>
    call("delete", `/v1/orgs/${path}`, who, org ? { org } : {});
  beforeEach(async () => {
    team = await create("alice", "Doomed");
    await plant(team, bob.id, "admin");
    await plant(team, carol.id, "member");
    sink.events.length = 0;
  });

  it("only an owner may: admin and member are 403, a non-member and another path id are 404, the dev header 401", async () => {
    await del("bob").expect(403);
    await del("carol").expect(403);
    await del("dave").expect(404);
    await del("alice", null, team).expect(404);
    await del("alice", team, alice.org).expect(404);
    await request(app.getHttpServer()).delete(`/v1/orgs/${team}`).set(DEV_ORG, team).expect(401);
    expect(await count("memberships", team)).toBe(3);
    expect(sink.events).toEqual([]);
  });

  it("is 409 while a secret exists, and nothing is deleted", async () => {
    const { project, env } = await fill(team, alice.id);
    await admin.query("insert into secrets (org_id, project_id, environment_id, name) values ($1, $2, $3, 's')", [
      team,
      project,
      env,
    ]);
    const res = await del("alice").expect(409);
    expect(res.body.detail).toBe("the organization still has secrets");
    for (const t of ["memberships", "projects", "environments", "agents", "secrets"])
      expect(await count(t, team), t).toBeGreaterThan(0);
    expect(await rows("select 1 from invites where org_id = $1 and revoked_at is null", [team])).toHaveLength(1);
    expect(sink.events).toEqual([]);
  });

  it("refuses a personal org with 409", async () => {
    const res = await del("alice", null, alice.org).expect(409);
    expect(res.body.detail).toBe("a personal organization cannot be deleted");
    expect((await mine("alice")).map((o) => o.id)).toContain(alice.org);
  });

  it("is rolled back when the ledger append fails", async () => {
    await fill(team, alice.id);
    sink.fail = true;
    await del("alice").expect(503);
    for (const t of ["projects", "environments", "agents"]) expect(await count(t, team), t).toBe(1);
    expect(await count("memberships", team)).toBe(3);
    expect(await rows("select 1 from invites where org_id = $1 and revoked_at is null", [team])).toHaveLength(1);
    await call("get", "/v1/orgs/current", "bob", { org: team }).expect(200);
  });

  it("an owner deletes an org with no secret: a soft delete that leaves every list, cannot be selected, and keeps its data", async () => {
    await fill(team, alice.id);
    // A second org of the same owner must be untouched.
    const other = await create("alice", "Kept");
    await plant(other, bob.id, "member");
    await fill(other, alice.id);
    sink.events.length = 0;

    await del("alice").expect(204);
    for (const who of ["alice", "bob", "carol"]) {
      expect((await mine(who)).map((o) => o.id)).not.toContain(team);
      await call("get", "/v1/orgs/current", who, { org: team }).expect(404);
    }
    // Nothing is deleted for real: the org is marked, and its rows wait for the retention purge.
    expect(await rows("select 1 from orgs where id = $1 and deleted_at is not null", [team])).toHaveLength(1);
    expect(await count("memberships", team)).toBe(3);
    for (const t of ["projects", "environments", "agents"]) expect(await count(t, team), t).toBe(1);
    // The dev header cannot act in it either.
    await request(app.getHttpServer()).get("/v1/orgs/current").set(DEV_ORG, team).expect(404);
    expect(await rows("select 1 from invites where org_id = $1 and revoked_at is null", [team])).toEqual([]);
    expect(await rows("select 1 from mcp_clients where org_id = $1 and revoked_at is null", [team])).toEqual([]);
    expect(sink.events).toEqual([
      {
        kind: "org.deleted",
        orgId: team,
        actor: { type: "user", id: alice.id },
        target: { type: "org", id: team },
        attrs: {},
      },
    ]);
    // The ledger keeps the org's chain.
    expect(await count("audit_heads", team)).toBe(1);
    // A second delete finds nothing to act in.
    await del("alice").expect(404);

    expect(await count("memberships", other)).toBe(2);
    for (const t of ["projects", "environments", "agents"]) expect(await count(t, other), t).toBe(1);
    expect(await rows("select 1 from invites where org_id = $1 and revoked_at is null", [other])).toHaveLength(1);
    expect(await rows("select 1 from mcp_clients where org_id = $1 and revoked_at is null", [other])).toHaveLength(1);
    expect((await mine("bob")).map((o) => o.id)).toContain(other);
  });
});
