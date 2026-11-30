import "reflect-metadata";
import { Writable } from "node:stream";
import { Test } from "@nestjs/testing";
import pino from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { corsFor, validateEnv } from "./env.js";
import { REDACT_PATHS, loggerFormatters } from "./logging.js";

describe("env", () => {
  it("fails fast without DATABASE_URL and does not echo values", () => {
    expect(() => validateEnv({ PORT: "abc-not-a-port" })).toThrow(/DATABASE_URL/);
    try {
      validateEnv({ PORT: "abc-not-a-port" });
    } catch (e) {
      expect(String(e)).not.toContain("abc-not-a-port");
    }
  });
  it("fails fast without the core url and service token", () => {
    expect(() => validateEnv({ DATABASE_URL: "postgres://x" })).toThrow(/LOCKSMITH_CORE_URL/);
    expect(() => validateEnv({ DATABASE_URL: "postgres://x", LOCKSMITH_CORE_URL: "http://core:8081" })).toThrow(
      /LOCKSMITH_CORE_SERVICE_TOKEN/,
    );
  });
  it("accepts a valid env", () => {
    expect(
      validateEnv({
        DATABASE_URL: "postgres://x",
        LOCKSMITH_CORE_URL: "http://core:8081",
        LOCKSMITH_CORE_SERVICE_TOKEN: "t",
      }).PORT,
    ).toBe(3000);
  });
});

describe("CORS for the web console", () => {
  const base = {
    DATABASE_URL: "postgres://x",
    LOCKSMITH_CORE_URL: "http://core:8081",
    LOCKSMITH_CORE_SERVICE_TOKEN: "t",
  };

  it("accepts exact origins and refuses anything wider", () => {
    expect(() =>
      validateEnv({ ...base, LOCKSMITH_WEB_ORIGINS: "https://console.example.com, http://localhost:5173" }),
    ).not.toThrow();
    for (const bad of [
      "*",
      "https://*.example.com",
      "https://console.example.com/app",
      "console.example.com",
      "ftp://console.example.com",
      "https://user@console.example.com",
    ]) {
      expect(() => validateEnv({ ...base, LOCKSMITH_WEB_ORIGINS: bad }), bad).toThrow(/LOCKSMITH_WEB_ORIGINS/);
    }
  });

  it("answers the console's preflight and no other origin's", async () => {
    expect(corsFor(undefined)).toBeUndefined();
    expect(corsFor(" , ")).toBeUndefined();
    const mod = await Test.createTestingModule({}).compile();
    const app = mod.createNestApplication({ logger: false });
    app.enableCors(corsFor("https://console.example.com")!);
    await app.init();
    const preflight = (origin: string) =>
      request(app.getHttpServer())
        .options("/v1/projects")
        .set("origin", origin)
        .set("access-control-request-method", "PATCH")
        .set("access-control-request-headers", "authorization,content-type,x-locksmith-org");
    const ok = await preflight("https://console.example.com");
    expect(ok.headers["access-control-allow-origin"]).toBe("https://console.example.com");
    expect(ok.headers["access-control-allow-methods"]).toContain("PATCH");
    expect(ok.headers["access-control-allow-headers"]).toContain("authorization");
    expect(ok.headers["access-control-allow-headers"]).toContain("x-locksmith-org");
    expect(ok.headers["access-control-allow-credentials"]).toBeUndefined();
    const bad = await preflight("https://console.example.com.evil.example");
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });
});

describe("logging redaction", () => {
  it("redacts authorization and secret/token fields", () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _e, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const log = pino({ formatters: loggerFormatters, redact: { paths: REDACT_PATHS, censor: "[redacted]" } }, sink);
    log.info({
      req: { headers: { authorization: "Bearer FAKE-AUTH-123" } },
      body: { client_secret: "FAKE-SECRET-456", refresh_token: "FAKE-TOKEN-789" },
    });
    const out = lines.join("");
    expect(out).not.toContain("FAKE-AUTH-123");
    expect(out).not.toContain("FAKE-SECRET-456");
    expect(out).not.toContain("FAKE-TOKEN-789");
  });
});

describe("health", () => {
  it("serves /healthz and /readyz", async () => {
    process.env["DATABASE_URL"] = "postgres://unused";
    process.env["LOCKSMITH_CORE_URL"] = "http://127.0.0.1:1";
    process.env["LOCKSMITH_CORE_SERVICE_TOKEN"] = "test-service-token";
    process.env["LOG_LEVEL"] = "silent";
    const { AppModule } = await import("./app.module.js"); // reads env at import
    const { PG_BOSS } = await import("./jobs/jobs.service.js");
    // Jobs need a real database (see jobs.test.ts); the health test stubs pg-boss.
    const boss = {
      on() {},
      start: async () => {},
      createQueue: async () => {},
      work: async () => "",
      schedule: async () => {},
      stop: async () => {},
    };
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_BOSS)
      .useValue(boss)
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    await request(app.getHttpServer()).get("/healthz").expect(200, { status: "ok" });
    const r = await request(app.getHttpServer()).get("/readyz").expect(200);
    expect(r.body.status).toBe("ok");
    await app.close();
  });
});
