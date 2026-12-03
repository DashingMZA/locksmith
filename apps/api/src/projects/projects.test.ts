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
import { AUDIT_SINK } from "../audit/audit-sink.js";
import { createKysely, KYSELY, type Database } from "../db/db.module.js";
import { ProblemFilter } from "../platform/problem.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { OrgsModule } from "../orgs/orgs.module.js";
import { ClsService } from "nestjs-cls";
import { TenantService } from "../tenant/tenant.service.js";
import { ProjectsModule } from "./projects.module.js";
import { ProjectsService } from "./projects.service.js";
import { type ProjectRole, ProjectAccess } from "../tenant/project-access.js";
import { SecretsModule } from "../secrets/secrets.module.js";
import { CORE_CLIENT } from "../core/core.tokens.js";

// Task 6.3: the projects and environments paths against a real Postgres as the app role (row-level security applies).
// Mirrors the `projects` and `environments` scenarios of `tests/api-contract`.
const DIR = new URL("../../../../services/control-plane/migrations/", import.meta.url);
const DEV_ORG = "x-locksmith-dev-org";

let container: StartedTestContainer;
let db: Database;
let adminUrl: string;

@Global()
@Module({
  providers: [
    { provide: KYSELY, useFactory: () => db },
    { provide: AUDIT_SINK, useValue: { append: async () => {}, appendAdmin: async () => {} } },
    { provide: CORE_CLIENT, useValue: {} },
  ],
  exports: [KYSELY, AUDIT_SINK, CORE_CLIENT],
})
class TestDbModule {}

async function appWith(devAuth: string | undefined): Promise<INestApplication> {
  if (devAuth === undefined) delete process.env["LOCKSMITH_DEV_AUTH"];
  else process.env["LOCKSMITH_DEV_AUTH"] = devAuth;
  @Module({
    imports: [TestDbModule, TenantModule, OrgsModule, ProjectsModule, SecretsModule],
    providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
  })
  class M {}
  const mod = await Test.createTestingModule({ imports: [M] }).compile();
  const app = mod.createNestApplication({ logger: false });
  await app.init();
  return app;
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

async function twoOrgs() {
  const app = await appWith("1");
  const http = request(app.getHttpServer());
  const a = (await http.post("/v1/orgs").send({ name: "A" }).expect(201)).body.id as string;
  const b = (await http.post("/v1/orgs").send({ name: "B" }).expect(201)).body.id as string;
  return { app, http, a, b };
}

describe("projects", () => {
  it("creates, reads, patches and deletes, with Location and RFC 3339 stamps", async () => {
    const { app, http, a } = await twoOrgs();
    const c = await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "p", description: "d" }).expect(201);
    expect(c.headers["location"]).toBe(`/v1/projects/${c.body.id}`);
    expect(Object.keys(c.body).sort()).toEqual(["created_at", "description", "id", "name", "updated_at"]);
    expect(c.body.created_at).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    const noDesc = await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "q" }).expect(201);
    expect(noDesc.body.description).toBe("");
    await http.get(`/v1/projects/${c.body.id}`).set(DEV_ORG, a).expect(200);
    const p = await http
      .patch(`/v1/projects/${c.body.id}`)
      .set(DEV_ORG, a)
      .send({ description: "changed" })
      .expect(200);
    expect(p.body).toMatchObject({ name: "p", description: "changed" });
    await http.patch(`/v1/projects/${c.body.id}`).set(DEV_ORG, a).send({ name: null, description: "x" }).expect(200);
    await http.delete(`/v1/projects/${c.body.id}`).set(DEV_ORG, a).expect(204);
    await http.get(`/v1/projects/${c.body.id}`).set(DEV_ORG, a).expect(404);
    await http.delete(`/v1/projects/${c.body.id}`).set(DEV_ORG, a).expect(404);
    await app.close();
  });

  it("answers 401 first, 404 for another org's or a malformed id, 409 for a duplicate", async () => {
    const { app, http, a, b } = await twoOrgs();
    await http.post("/v1/projects").send({ name: "x" }).expect(401);
    await http.get("/v1/projects/not-a-uuid").expect(401);
    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "dup" }).expect(201)).body.id;
    const dup = await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "dup" }).expect(409);
    expect(dup.body).toMatchObject({ type: "urn:locksmith:problem:conflict", status: 409 });
    await http.post("/v1/projects").set(DEV_ORG, b).send({ name: "dup" }).expect(201);
    await http.get(`/v1/projects/${p}`).set(DEV_ORG, b).expect(404);
    await http.patch(`/v1/projects/${p}`).set(DEV_ORG, b).send({ description: "x" }).expect(404);
    await http.delete(`/v1/projects/${p}`).set(DEV_ORG, b).expect(404);
    await http.get("/v1/projects/not-a-uuid").set(DEV_ORG, a).expect(404);
    await http.get(`/v1/projects/${MISSING}`).set(DEV_ORG, a).expect(404);
    // The path is checked before the body, as with axum extractors.
    await http.patch("/v1/projects/not-a-uuid").set(DEV_ORG, a).send({}).expect(404);
    await app.close();
  });

  it("rejects bad bodies with 400 problem details that name only a field", async () => {
    const { app, http, a } = await twoOrgs();
    const post = (body: unknown) =>
      http
        .post("/v1/projects")
        .set(DEV_ORG, a)
        .send(body as object);
    expect((await post({}).expect(400)).body.detail).toBe("missing field `name`");
    await post({ name: "" }).expect(400);
    await post({ name: "x".repeat(201) }).expect(400);
    await post({ name: "ok", description: "d".repeat(4097) }).expect(400);
    await post({ name: "ok", extra: 1 }).expect(400);
    await post({ name: 5 }).expect(400);
    await http.post("/v1/projects").set(DEV_ORG, a).set("content-type", "application/json").send("{nope").expect(400);
    const p = (await post({ name: "ok" }).expect(201)).body.id;
    const patch = (body: object) => http.patch(`/v1/projects/${p}`).set(DEV_ORG, a).send(body);
    expect((await patch({}).expect(400)).body.detail).toBe("provide `name` and/or `description` to change");
    await patch({ name: null, description: null }).expect(400);
    await patch({ name: " " }).expect(400);
    await patch({ nope: 1 }).expect(400);
    await app.close();
  });

  it("lists in id order with keyset cursors, and validates limit and cursor", async () => {
    const { app, http, a, b } = await twoOrgs();
    const ids: string[] = [];
    for (const n of ["p1", "p2", "p3"])
      ids.push((await http.post("/v1/projects").set(DEV_ORG, a).send({ name: n }).expect(201)).body.id);
    const first = await http.get("/v1/projects?limit=2").set(DEV_ORG, a).expect(200);
    expect(first.body.items.map((x: { id: string }) => x.id)).toEqual(ids.slice(0, 2));
    expect(typeof first.body.next).toBe("string");
    const second = await http.get(`/v1/projects?limit=2&cursor=${first.body.next}`).set(DEV_ORG, a).expect(200);
    expect(second.body.items.map((x: { id: string }) => x.id)).toEqual(ids.slice(2));
    expect("next" in second.body).toBe(false);
    expect((await http.get("/v1/projects").set(DEV_ORG, b).expect(200)).body.items).toEqual([]);
    for (const q of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "limit=-1",
      "limit=1&limit=2",
      "cursor=zzz",
      "cursor=AAAA",
      "x=1",
      "limit=",
    ]) {
      await http.get(`/v1/projects?${q}`).set(DEV_ORG, a).expect(400);
    }
    expect((await http.get("/v1/projects?limit=0").set(DEV_ORG, a)).body.detail).toBe(
      "`limit` must be between 1 and 100",
    );
    await http.get("/v1/projects").expect(401);
    await app.close();
  });

  it("starts a project with development, staging and production; deletes it with its empty environments", async () => {
    const { app, http, a } = await twoOrgs();
    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "p" }).expect(201)).body.id;
    const envs = (await http.get(`/v1/projects/${p}/environments`).set(DEV_ORG, a).expect(200)).body.items;
    // In this order (the order the console shows them in), and only production tagged.
    expect(envs.map((e: { name: string; production: boolean }) => [e.name, e.production])).toEqual([
      ["development", false],
      ["staging", false],
      ["production", true],
    ]);
    await http.post(`/v1/projects/${p}/environments`).set(DEV_ORG, a).send({ name: "dev" }).expect(201);
    await http.delete(`/v1/projects/${p}`).set(DEV_ORG, a).expect(204);
    await http.get(`/v1/projects/${p}`).set(DEV_ORG, a).expect(404);
    await app.close();
  });

  it("refuses to delete a project whose environments still hold a secret (409), and changes nothing", async () => {
    const { app, http, a } = await twoOrgs();
    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "p" }).expect(201)).body.id;
    const envs = (await http.get(`/v1/projects/${p}/environments`).set(DEV_ORG, a).expect(200)).body.items;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query("INSERT INTO secrets (org_id, project_id, environment_id, name) VALUES ($1, $2, $3, 'K')", [
      a,
      p,
      envs[0].id,
    ]);
    await admin.end();
    const res = await http.delete(`/v1/projects/${p}`).set(DEV_ORG, a).expect(409);
    expect(res.body.detail).toBe("the resource still has child resources");
    const after = (await http.get(`/v1/projects/${p}/environments`).set(DEV_ORG, a).expect(200)).body.items;
    expect(after).toHaveLength(3);
    await app.close();
  });
});

describe("environments", () => {
  it("creates, lists, reads, patches and deletes under a project", async () => {
    const { app, http, a, b } = await twoOrgs();
    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "p" }).expect(201)).body.id;
    const base = `/v1/projects/${p}/environments`;
    const c = await http.post(base).set(DEV_ORG, a).send({ name: "dev", description: "d" }).expect(201);
    expect(c.headers["location"]).toBe(`${base}/${c.body.id}`);
    expect(c.body.project_id).toBe(p);
    await http.post(base).set(DEV_ORG, a).send({ name: "dev" }).expect(409);
    await http.post(base).set(DEV_ORG, a).send({}).expect(400);
    await http.post(base).send({ name: "x" }).expect(401);
    await http.post(base).set(DEV_ORG, b).send({ name: "x" }).expect(404);
    await http.post(`/v1/projects/${MISSING}/environments`).set(DEV_ORG, a).send({ name: "x" }).expect(404);
    const list = await http.get(base).set(DEV_ORG, a).expect(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toContain(c.body.id);
    expect(list.body.items).toHaveLength(4); // the three every project starts with, and dev
    await http.get(base).set(DEV_ORG, b).expect(404);
    await http.get(base).expect(401);
    await http.get(`${base}?limit=0`).set(DEV_ORG, a).expect(400);
    await http.get(`${base}/${c.body.id}`).set(DEV_ORG, a).expect(200);
    await http.get(`${base}/${c.body.id}`).set(DEV_ORG, b).expect(404);
    await http.get(`${base}/${MISSING}`).set(DEV_ORG, a).expect(404);
    const other = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "q" }).expect(201)).body.id;
    await http.get(`/v1/projects/${other}/environments/${c.body.id}`).set(DEV_ORG, a).expect(404);
    const patched = await http
      .patch(`${base}/${c.body.id}`)
      .set(DEV_ORG, a)
      .send({ description: "changed" })
      .expect(200);
    expect(patched.body.description).toBe("changed");
    await http.patch(`${base}/${c.body.id}`).set(DEV_ORG, a).send({ name: "" }).expect(400);
    await http.patch(`${base}/${c.body.id}`).set(DEV_ORG, b).send({ description: "x" }).expect(404);
    await http.delete(`${base}/${c.body.id}`).set(DEV_ORG, b).expect(404);
    await http.delete(`${base}/${c.body.id}`).set(DEV_ORG, a).expect(204);
    await http.get(`${base}/${c.body.id}`).set(DEV_ORG, a).expect(404);
    await app.close();
  });
});

describe("production tag", () => {
  it("is false unless asked for, can be set on create and changed by PATCH alone", async () => {
    const { app, http, a } = await twoOrgs();
    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "p" }).expect(201)).body.id;
    const base = `/v1/projects/${p}/environments`;
    const qa = await http.post(base).set(DEV_ORG, a).send({ name: "qa" }).expect(201);
    expect(qa.body.production).toBe(false);
    const live = await http.post(base).set(DEV_ORG, a).send({ name: "live", production: true }).expect(201);
    expect(live.body.production).toBe(true);
    const tagged = await http.patch(`${base}/${qa.body.id}`).set(DEV_ORG, a).send({ production: true }).expect(200);
    expect(tagged.body).toMatchObject({ name: "qa", production: true });
    const untagged = await http.patch(`${base}/${qa.body.id}`).set(DEV_ORG, a).send({ production: false });
    expect(untagged.body.production).toBe(false);
    await http.patch(`${base}/${qa.body.id}`).set(DEV_ORG, a).send({}).expect(400);
    await http.patch(`${base}/${qa.body.id}`).set(DEV_ORG, a).send({ production: "yes" }).expect(400);
    await http.post(base).set(DEV_ORG, a).send({ name: "x", production: 1 }).expect(400);
    await app.close();
  });
});

describe("default environments", () => {
  const path = "/v1/orgs/current/default-environments";

  it("lists the built-in three until the workspace sets its own", async () => {
    const { app, http, a } = await twoOrgs();
    const got = await http.get(path).set(DEV_ORG, a).expect(200);
    expect(got.body).toEqual({
      items: [
        { name: "development", production: false },
        { name: "staging", production: false },
        { name: "production", production: true },
      ],
    });
    await http.get(path).expect(401);
    await app.close();
  });

  it("is copied into each new project, in order; a later change leaves existing projects alone", async () => {
    const { app, http, a, b } = await twoOrgs();
    const before = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "old" }).expect(201)).body.id;
    const items = [
      { name: "dev", production: false },
      { name: "stg" },
      { name: "prd", production: true },
      { name: "dr", production: true },
    ];
    const put = await http.put(path).set(DEV_ORG, a).send({ items }).expect(200);
    expect(put.body.items).toEqual([
      { name: "dev", production: false },
      { name: "stg", production: false },
      { name: "prd", production: true },
      { name: "dr", production: true },
    ]);
    expect((await http.get(path).set(DEV_ORG, a).expect(200)).body).toEqual(put.body);
    // Another workspace still has the built-in list.
    expect((await http.get(path).set(DEV_ORG, b).expect(200)).body.items).toHaveLength(3);

    const p = (await http.post("/v1/projects").set(DEV_ORG, a).send({ name: "new" }).expect(201)).body.id;
    const envs = (await http.get(`/v1/projects/${p}/environments`).set(DEV_ORG, a).expect(200)).body.items;
    expect(envs.map((e: { name: string; production: boolean }) => [e.name, e.production])).toEqual([
      ["dev", false],
      ["stg", false],
      ["prd", true],
      ["dr", true],
    ]);
    const old = (await http.get(`/v1/projects/${before}/environments`).set(DEV_ORG, a).expect(200)).body.items;
    expect(old.map((e: { name: string }) => e.name)).toEqual(["development", "staging", "production"]);

    // Replacing the list again keeps the replaced rows (data rule: nothing is deleted for real).
    await http
      .put(path)
      .set(DEV_ORG, a)
      .send({ items: [{ name: "main", production: true }] })
      .expect(200);
    const kept = new pg.Client({ connectionString: adminUrl });
    await kept.connect();
    const { rows } = await kept.query(
      "SELECT count(*)::int AS n FROM deleted_rows WHERE org_id = $1 AND table_name = 'default_environments'",
      [a],
    );
    await kept.end();
    expect(rows[0].n).toBe(4);
    await app.close();
  });

  it("refuses an empty, oversized, duplicated or malformed list with 400 and changes nothing", async () => {
    const { app, http, a } = await twoOrgs();
    const put = (body: unknown) =>
      http
        .put(path)
        .set(DEV_ORG, a)
        .send(body as object);
    expect((await put({ items: [] }).expect(400)).body.detail).toBe("`items` must hold at least one environment");
    await put({ items: Array.from({ length: 21 }, (_, i) => ({ name: `e${i}` })) }).expect(400);
    expect((await put({ items: [{ name: "x" }, { name: "x" }] }).expect(400)).body.detail).toBe(
      "each environment name must appear once",
    );
    await put({ items: [{ name: " " }] }).expect(400);
    await put({ items: [{ name: "x", extra: 1 }] }).expect(400);
    await put({}).expect(400);
    await http
      .put(path)
      .send({ items: [{ name: "x" }] })
      .expect(401);
    expect((await http.get(path).set(DEV_ORG, a).expect(200)).body.items).toHaveLength(3);
    await app.close();
  });

  it("lets a signed-in owner or admin replace the list, never a member (403)", async () => {
    const { app, a } = await twoOrgs();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const person = async (role: string) => {
      const id = (
        await admin.query(
          "INSERT INTO users (issuer, subject, email, personal_org_id) VALUES ('https://id.test', $1, $2, $3) RETURNING id",
          [role, `${role}@acme.test`, a],
        )
      ).rows[0].id as string;
      await admin.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)", [a, id, role]);
      return id;
    };
    const as = <T>(user: string, fn: (svc: ProjectsService) => Promise<T>) =>
      app.get(ClsService, { strict: false }).run(() => {
        const tenant = app.get(TenantService, { strict: false });
        tenant.setOrgId(a);
        tenant.setUserId(user);
        return tenant.runInRequest(a, () => fn(app.get(ProjectsService, { strict: false })));
      });
    const items = [{ name: "main", production: true }];
    const member = await person("member");
    const refused = await as(member, (svc) => svc.setDefaultEnvironments(items)).catch((e: unknown) => e);
    expect((refused as { getStatus?: () => number }).getStatus?.()).toBe(403);
    expect(await as(member, (svc) => svc.defaultEnvironments())).toHaveLength(3);
    for (const role of ["admin", "owner"]) {
      const who = await person(role);
      expect(await as(who, (svc) => svc.setDefaultEnvironments(items))).toEqual(items);
    }
    await admin.end();
    await app.close();
  });
});

// The project access seam: the open build makes everyone a project admin; a paid source (groups and project roles)
// narrows that. Here a stand-in source gives the dev-header caller whatever `reach` says.
describe("project access seam", () => {
  it("hides projects the caller may not open (404) and refuses a role that is too low (403)", async () => {
    const { app, http, a } = await twoOrgs();
    const id = async (name: string) =>
      (await http.post("/v1/projects").set(DEV_ORG, a).send({ name }).expect(201)).body.id as string;
    const [seen, hidden] = [await id("seen"), await id("hidden")];
    const env = (await http.get(`/v1/projects/${seen}/environments`).set(DEV_ORG, a).expect(200)).body.items[0].id;
    const secrets = `/v1/projects/${seen}/environments/${env}/secrets`;
    const kept = (await http.post(secrets).set(DEV_ORG, a).send({ name: "KEPT" }).expect(201)).body.id as string;

    // The open build: every member is a project admin everywhere.
    const open = await http.get("/v1/orgs/current/project-roles").set(DEV_ORG, a).expect(200);
    expect(open.body).toEqual({ everywhere: "admin", projects: [] });

    let role: ProjectRole = "viewer";
    const created: string[] = [];
    app.get(ProjectAccess, { strict: false }).use({
      scope: async () => ({ everywhere: undefined, projects: new Map([[seen, role]]) }),
      created: async (_tx, _caller, projectId) => {
        created.push(projectId);
      },
    });

    const mine = await http.get("/v1/orgs/current/project-roles").set(DEV_ORG, a).expect(200);
    expect(mine.body).toEqual({ everywhere: null, projects: [{ project_id: seen, role: "viewer" }] });
    const list = await http.get("/v1/projects").set(DEV_ORG, a).expect(200);
    expect(list.body.items.map((p: { id: string }) => p.id)).toEqual([seen]);
    await http.get(`/v1/projects/${hidden}`).set(DEV_ORG, a).expect(404);
    await http.get(`/v1/projects/${hidden}/environments`).set(DEV_ORG, a).expect(404);
    await http.delete(`/v1/projects/${hidden}`).set(DEV_ORG, a).expect(404);

    // A viewer reads names, and changes nothing.
    await http.get(`/v1/projects/${seen}`).set(DEV_ORG, a).expect(200);
    await http.get(secrets).set(DEV_ORG, a).expect(200);
    await http.get(`${secrets}/${kept}/versions`).set(DEV_ORG, a).expect(200);
    const refused = await http.post(secrets).set(DEV_ORG, a).send({ name: "NEW" }).expect(403);
    expect(refused.body).toMatchObject({ type: "urn:locksmith:problem:forbidden", status: 403 });
    await http.get(`/v1/projects/${seen}/environments/${env}/seal-key`).set(DEV_ORG, a).expect(403);
    await http.patch(`/v1/projects/${seen}`).set(DEV_ORG, a).send({ description: "x" }).expect(403);

    // A developer adds and changes secrets, but does not delete them or change the project.
    role = "developer";
    await http.post(secrets).set(DEV_ORG, a).send({ name: "NEW" }).expect(201);
    await http.patch(`${secrets}/${kept}`).set(DEV_ORG, a).send({ description: "d" }).expect(200);
    await http.delete(`${secrets}/${kept}`).set(DEV_ORG, a).expect(403);
    await http.post(`/v1/projects/${seen}/environments`).set(DEV_ORG, a).send({ name: "qa" }).expect(403);

    // An admin manages the project.
    role = "admin";
    await http.delete(`${secrets}/${kept}`).set(DEV_ORG, a).expect(204);
    await http.patch(`/v1/projects/${seen}`).set(DEV_ORG, a).send({ description: "x" }).expect(200);

    // The source hears about a new project in the creating request.
    const made = await id("made");
    expect(created).toEqual([made]);
    await app.close();
  });
});
