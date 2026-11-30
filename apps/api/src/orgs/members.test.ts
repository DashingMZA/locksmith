import "reflect-metadata";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Global, Module, type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUDIT_SINK } from "../audit/audit-sink.js";
import { HUMAN_AUTH } from "../auth/auth.guard.js";
import type { HumanIdentity } from "../auth/human-auth.js";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { OrgsModule } from "./orgs.module.js";

// T6 read slice: `GET /v1/orgs` and `GET /v1/orgs/current/members` against a real Postgres as the app
// role, so the membership policies of migrations 0023 to 0025 are what decides every answer.
const MIGRATIONS = [
  "0001_roles.sql",
  "0002_tenancy_schema.sql",
  "0011_users.sql",
  "0023_memberships.sql",
  "0024_org_member_read.sql",
  "0025_member_emails.sql",
  "0027_org_deleted_at.sql",
];
const DEV_ORG = "x-locksmith-dev-org";

let container: StartedTestContainer;
let db: Database;
let admin: pg.Client;
let app: INestApplication;

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    { provide: AUDIT_SINK, useValue: { append: async () => {} } },
  ],
  exports: [KYSELY, AUDIT_SINK],
})
class TestDbModule {}

// The bearer token is the subject: verification itself is covered by `human-auth.test.ts`.
const fakeAuth = {
  verify: async (token: string): Promise<HumanIdentity> => {
    if (!/^[a-z]+$/.test(token)) throw new Error("bad token");
    return {
      issuer: "https://id.example.test/realms/acme",
      subject: token,
      email: `${token}@acme.test`,
      emailVerified: true,
    };
  },
};

const get = (path: string, who: string) => request(app.getHttpServer()).get(path).set("authorization", `Bearer ${who}`);
const one = async (text: string, values: unknown[]) => (await admin.query(text, values)).rows[0];

let alice: { id: string; org: string };
let bob: { id: string; org: string };
let team: string;

beforeAll(async () => {
  container = await new GenericContainer("postgres:18.7")
    .withEnvironment({ POSTGRES_PASSWORD: "admin-test-only" })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const hostPort = `${container.getHost()}:${container.getMappedPort(5432)}`;
  admin = new pg.Client({ connectionString: `postgres://postgres:admin-test-only@${hostPort}/postgres` });
  await admin.connect();
  for (const name of MIGRATIONS) {
    await admin.query(
      readFileSync(
        fileURLToPath(new URL(`../../../../services/control-plane/migrations/${name}`, import.meta.url)),
        "utf8",
      ),
    );
  }
  db = createKysely(`postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`, 4);

  process.env["LOCKSMITH_DEV_AUTH"] = "1";
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule],
    providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
  })
  class M {}
  const mod = await Test.createTestingModule({ imports: [M] })
    .overrideProvider(HUMAN_AUTH)
    .useValue(fakeAuth)
    .compile();
  app = mod.createNestApplication({ logger: false });
  await app.init();

  // First sign-ins create alice, bob and carol with a personal org each. Invites are not built yet, so
  // the superuser plants the team: alice owns it, bob is a member, carol is in neither.
  for (const who of ["alice", "bob", "carol"]) await get("/v1/orgs/current", who).expect(200);
  const user = (subject: string) => one("select id, personal_org_id as org from users where subject = $1", [subject]);
  [alice, bob] = [await user("alice"), await user("bob")];
  team = (await one("insert into orgs (name) values ('Team') returning id", [])).id;
  await admin.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')", [
    team,
    alice.id,
    bob.id,
  ]);
  // Bob also joined alice's personal org as an admin.
  await admin.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'admin')", [alice.org, bob.id]);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.destroy();
  await admin?.end();
  await container?.stop();
});

describe("GET /v1/orgs", () => {
  it("lists exactly the caller's orgs with the caller's role in each", async () => {
    const byId = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    const a = await get("/v1/orgs", "alice").expect(200);
    expect(a.body.items).toEqual(
      byId([
        { id: alice.org, name: "Personal", personal: true, role: "owner" },
        { id: team, name: "Team", personal: false, role: "owner" },
      ]),
    );
    const b = await get("/v1/orgs", "bob").expect(200);
    expect(b.body.items).toEqual(
      byId([
        { id: bob.org, name: "Personal", personal: true, role: "owner" },
        { id: alice.org, name: "Personal", personal: false, role: "admin" },
        { id: team, name: "Team", personal: false, role: "member" },
      ]),
    );
    // Carol belongs to her personal org only: no row of the team or of alice's org.
    const c = await get("/v1/orgs", "carol").expect(200);
    expect(c.body.items).toMatchObject([{ name: "Personal", personal: true, role: "owner" }]);
    expect(c.body.items).toHaveLength(1);
  });

  it("pages with the shared cursor", async () => {
    const first = await get("/v1/orgs?limit=2", "bob").expect(200);
    expect(first.body.items).toHaveLength(2);
    const rest = await get(`/v1/orgs?limit=2&cursor=${first.body.next}`, "bob").expect(200);
    expect(rest.body.items).toHaveLength(1);
    expect(rest.body.next).toBeUndefined();
    await get("/v1/orgs?limit=0", "bob").expect(400);
    await get("/v1/orgs?cursor=nope", "bob").expect(400);
  });

  it("with the dev header, which names no person, lists the bound org alone as owner", async () => {
    const res = await request(app.getHttpServer()).get("/v1/orgs").set(DEV_ORG, team).expect(200);
    expect(res.body).toEqual({ items: [{ id: team, name: "Team", personal: false, role: "owner" }] });
  });

  it("refuses a request with no credential, or a bad token", async () => {
    await request(app.getHttpServer()).get("/v1/orgs").expect(401);
    await get("/v1/orgs", "NOT-A-TOKEN").expect(401);
  });
});

describe("GET /v1/orgs/current/members", () => {
  it("shows a member every member of their org, with email and role", async () => {
    const res = await get("/v1/orgs/current/members", "alice").expect(200);
    expect(res.body.items.map((m: { user_id: string }) => m.user_id).sort()).toEqual([alice.id, bob.id].sort());
    const of = (id: string) => res.body.items.find((m: { user_id: string }) => m.user_id === id);
    expect(of(alice.id)).toMatchObject({ email: "alice@acme.test", role: "owner" });
    expect(of(bob.id)).toMatchObject({ email: "bob@acme.test", role: "admin" });
    expect(Object.keys(of(bob.id)).sort()).toEqual(["created_at", "email", "role", "user_id"]);
    expect(of(bob.id).created_at).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
  });

  it("never shows the members of another org", async () => {
    // Bob is bound to his own org: he sees himself, not alice, though he is a member of her org too.
    const b = await get("/v1/orgs/current/members", "bob").expect(200);
    expect(b.body.items).toMatchObject([{ user_id: bob.id, email: "bob@acme.test", role: "owner" }]);
    expect(b.body.items).toHaveLength(1);
    // Carol shares no org with anyone.
    const c = await get("/v1/orgs/current/members", "carol").expect(200);
    expect(c.body.items).toMatchObject([{ email: "carol@acme.test", role: "owner" }]);
    expect(JSON.stringify(c.body)).not.toMatch(/alice|bob/);
  });

  it("pages by user id", async () => {
    const first = await get("/v1/orgs/current/members?limit=1", "alice").expect(200);
    expect(first.body.items).toHaveLength(1);
    const rest = await get(`/v1/orgs/current/members?limit=1&cursor=${first.body.next}`, "alice").expect(200);
    expect(rest.body.items).toHaveLength(1);
    expect(rest.body.items[0].user_id).not.toBe(first.body.items[0].user_id);
    expect(rest.body.next).toBeUndefined();
  });

  it("with the dev header lists the bound org's members, and refuses no credential", async () => {
    const res = await request(app.getHttpServer()).get("/v1/orgs/current/members").set(DEV_ORG, team).expect(200);
    expect(res.body.items.map((m: { role: string }) => m.role).sort()).toEqual(["member", "owner"]);
    await request(app.getHttpServer()).get("/v1/orgs/current/members").expect(401);
  });
});
