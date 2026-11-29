import "reflect-metadata";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ConfigModule } from "@nestjs/config";
import { type INestApplication } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../db/db.module.js";
import { TenantModule } from "../../tenant/tenant.module.js";
import { AuthGuard, TOKEN_VERIFIER } from "../../platform/auth/auth.guard.js";
import { TokenRefused, type HumanIdentity } from "../../platform/auth/token-verifier.js";
import { ProblemFilter } from "../../platform/problem/problem.filter.js";
import { AUDIT_SINK } from "../../platform/session/audit-sink.js";
import { UsersService } from "../../platform/session/users.service.js";
import { OauthConnectionsController } from "./oauth-connections.controller.js";
import { OauthConnectionsService } from "./oauth-connections.service.js";

// Task 6.1 of c1-oauth-connections: the read routes on a real Postgres, as the app role, with every migration.
const MIGRATION_DIR = new URL("../../../../../services/control-plane/migrations/", import.meta.url);
const ADMIN_PASSWORD = "admin-test-only";
const ISSUER = "https://issuer.example.com/realms/acme";
const CANARY = "canary-token-DO-NOT-LEAK-0123456789";

let container: StartedTestContainer;
let admin: pg.Client;
let appUrl: string;
let app: INestApplication;

const identities = new Map<string, HumanIdentity>();
function login(email: string, subject: string): string {
  const token = `fake-bearer-${subject}`;
  identities.set(token, { issuer: ISSUER, subject, email, emailVerified: true, clientId: null, authTime: null });
  return token;
}
const stubVerifier = {
  async verify(token: string): Promise<HumanIdentity> {
    const id = identities.get(token);
    if (!id) throw new TokenRefused("invalid");
    return id;
  },
};

const get = (path: string, token?: string) => {
  const r = request(app.getHttpServer()).get(path);
  return token ? r.set("authorization", `Bearer ${token}`) : r;
};

let alice: string;
let bob: string;
let aliceId: string;
let orgId: string;

beforeAll(async () => {
  container = await new GenericContainer("postgres:18.7")
    .withEnvironment({ POSTGRES_PASSWORD: ADMIN_PASSWORD })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const hostPort = `${container.getHost()}:${container.getMappedPort(5432)}`;
  appUrl = `postgres://locksmith_app:locksmith-app-dev-only@${hostPort}/postgres`;
  admin = new pg.Client({ connectionString: `postgres://postgres:${ADMIN_PASSWORD}@${hostPort}/postgres` });
  await admin.connect();
  const files = readdirSync(MIGRATION_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) await admin.query(readFileSync(fileURLToPath(new URL(f, MIGRATION_DIR)), "utf8"));

  const mod = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ DATABASE_URL: appUrl })] }),
      DbModule,
      TenantModule,
    ],
    controllers: [OauthConnectionsController],
    providers: [
      UsersService,
      OauthConnectionsService,
      { provide: AUDIT_SINK, useValue: null },
      { provide: TOKEN_VERIFIER, useValue: stubVerifier },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_FILTER, useClass: ProblemFilter },
    ],
  }).compile();
  app = mod.createNestApplication();
  await app.init();

  // Same verified email: bob joins alice's personal org, so the two share one org.
  alice = login("shared@acme.test", "alice");
  bob = login("Shared@acme.test", "bob");
  const u = await admin.query("insert into orgs (name) values ('Personal') returning id");
  orgId = u.rows[0].id;
  const a = await admin.query(
    "insert into users (issuer, subject, email, email_verified, personal_org_id) values ($1,'alice','shared@acme.test',true,$2) returning id",
    [ISSUER, orgId],
  );
  aliceId = a.rows[0].id;
  const b = await admin.query(
    "insert into users (issuer, subject, email, email_verified, personal_org_id) values ($1,'bob','shared@acme.test',true,$2) returning id",
    [ISSUER, orgId],
  );
  const bobId = b.rows[0].id;
  await admin.query(
    "insert into oauth_providers (org_id, provider, name, scopes, connect_url, revoke_supported) values ($1,'slack','Slack','{chat:read}','https://slack.example/auth',true), ($1,'github','GitHub','{repo}','https://github.example/auth',false)",
    [orgId],
  );
  const conn = (user: string, provider: string, account: string, status: string, err: string | null) =>
    admin.query(
      "insert into oauth_connections (org_id, user_id, provider, account_id, account_login, scopes, status, last_error_code) values ($1,$2,$3,$4,$4,'{read}',$5,$6) returning id",
      [orgId, user, provider, account, status, err],
    );
  await conn(aliceId, "slack", "alice-slack", "connected", null);
  const failed = await conn(aliceId, "github", "alice-gh", "refresh_failed", "refresh_denied");
  await conn(aliceId, "slack", "alice-pending", "pending_confirm", null);
  await conn(bobId, "slack", "bob-slack", "connected", null);
  await admin.query(
    "insert into oauth_token_material (org_id, connection_id, generation, ciphertext, wrapped_dek, key_id) values ($1,$2,1,$3,$3,'k')",
    [orgId, failed.rows[0].id, Buffer.from(CANARY)],
  );
}, 240_000);

afterAll(async () => {
  await app?.close();
  await admin?.end();
  await container?.stop();
});

describe("GET /v1/oauth/connections", () => {
  it("lists only the caller's own connections, metadata only", async () => {
    const res = await get("/v1/oauth/connections", alice).expect(200);
    const items = res.body.items as { account_id: string; status: string }[];
    expect(items.map((i) => i.account_id).sort()).toEqual(["alice-gh", "alice-slack"]);
    expect(items.find((i) => i.account_id === "alice-gh")).toMatchObject({
      status: "refresh_failed",
      last_error_code: "refresh_denied",
    });
    expect(JSON.stringify(res.body)).not.toContain(CANARY);
    for (const i of items) {
      expect(Object.keys(i).filter((k) => /token|secret|verifier|ciphertext|key|code$/i.test(k))).toEqual(
        i.status === "refresh_failed" ? ["last_error_code"] : [],
      );
    }
    const bobs = await get("/v1/oauth/connections", bob).expect(200);
    expect((bobs.body.items as { account_id: string }[]).map((i) => i.account_id)).toEqual(["bob-slack"]);
  });

  it("is 401 without a bearer token", async () => {
    await get("/v1/oauth/connections").expect(401);
    await get("/v1/oauth/connections", "fake-bearer-unknown").expect(401);
  });
});

describe("GET /v1/oauth/providers", () => {
  it("lists the org's providers", async () => {
    const res = await get("/v1/oauth/providers", alice).expect(200);
    expect(res.body.items).toEqual([
      { provider: "github", name: "GitHub", scopes: ["repo"], revoke_supported: false },
      { provider: "slack", name: "Slack", scopes: ["chat:read"], revoke_supported: true },
    ]);
    await get("/v1/oauth/providers").expect(401);
  });
});

describe("token material", () => {
  it("is unreadable as the app role, and the module never names the table", async () => {
    const app_ = new pg.Client({ connectionString: appUrl });
    await app_.connect();
    try {
      await app_.query("select set_config('app.org_id', $1, false)", [orgId]);
      await expect(app_.query("select ciphertext from oauth_token_material")).rejects.toThrow(/permission denied/);
    } finally {
      await app_.end();
    }
    const dir = new URL("./", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
      expect(readFileSync(new URL(f, dir), "utf8")).not.toMatch(/oauth_token_material|oauth_flows/);
    }
  });
});
