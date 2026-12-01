import { Test } from "@nestjs/testing";
import { ConfigModule } from "@nestjs/config";
import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { DbModule, KYSELY, createKysely, createPool, type Database } from "./db.module.js";

// An unroutable URL: a lazy pool must never try to connect during these tests.
const URL = "postgres://u:p@127.0.0.1:1/none";

describe("createKysely", () => {
  it("builds a query without a database and compiles typed SQL", async () => {
    const db = createKysely(URL);
    const compiled = db.selectFrom("orgs").select("id").compile();
    expect(compiled.sql).toBe('select "id" from "orgs"');
    await db.destroy();
  });

  it("rejects an empty URL without echoing it", () => {
    expect(() => createKysely("")).toThrow("DATABASE_URL is empty");
  });
});

describe("createPool", () => {
  it("survives a server dropping an idle connection, and logs no connection string", async () => {
    const pool = createPool(URL);
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    // Without a listener this emit throws, which in production ends the process.
    expect(() =>
      pool.emit(
        "error",
        Object.assign(new Error("terminating connection due to idle-session timeout"), { code: "57P05" }),
      ),
    ).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toContain("57P05");
    expect(String(warn.mock.calls[0]![0])).not.toContain(URL);
    warn.mockRestore();
    await pool.end();
  });

  it("closes idle clients before a server's idle timeout", async () => {
    const pool = createPool(URL);
    expect(pool.options.idleTimeoutMillis).toBe(30_000);
    await pool.end();
  });
});

describe("DbModule", () => {
  it("provides KYSELY from DATABASE_URL and closes it on shutdown", async () => {
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ DATABASE_URL: URL })] }),
        DbModule,
      ],
    }).compile();
    const app = mod.createNestApplication();
    await app.init();
    expect(app.get<Database>(KYSELY)).toBeDefined();
    await app.close();
  });

  it("fails fast when DATABASE_URL is missing", async () => {
    await expect(
      Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, ignoreEnvVars: true }), DbModule],
      }).compile(),
    ).rejects.toThrow();
  });
});
