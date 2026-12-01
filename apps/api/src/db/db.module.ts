import { Global, Inject, Injectable, Logger, Module, type OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { DB } from "./types.js";

/** Injection token for the shared Kysely instance. */
export const KYSELY = Symbol("KYSELY");

export type Database = Kysely<DB>;

/**
 * Builds a Kysely instance over a `pg` pool. The pool connects lazily, so this opens no connection
 * (and needs no database) until the first query. `connectionString` is a secret: it is passed to
 * `pg` and never logged or put in an error message.
 */
export function createKysely(connectionString: string, max = 10): Database {
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool: createPool(connectionString, max) }) });
}

const log = new Logger("Database");

/**
 * The `pg` pool behind Kysely. A server can end a connection while it sits idle in the pool (Aurora's
 * idle-session timeout, a failover, a restart). `pg` reports that as an `error` event on the pool, and an
 * `error` event with no listener ends the Node process, taking every request in flight with it. So the pool
 * listens, logs the drop (code and message only, never the connection string) and lets `pg` replace the
 * client on the next query. `idleTimeoutMillis` closes idle clients before a server's timeout usually does.
 */
export function createPool(connectionString: string, max = 10): pg.Pool {
  if (!connectionString) throw new Error("DATABASE_URL is empty");
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
  pool.on("error", (err: Error & { code?: string }) => {
    log.warn(`An idle database connection was dropped (${err.code ?? "no code"}): ${err.message}`);
  });
  return pool;
}

@Injectable()
class DbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.destroy();
  }
}

/**
 * Global module exporting `KYSELY`. The app role's URL comes from `DATABASE_URL` (validated by the
 * env schema, no default). Migrations are applied by the Rust `locksmith-migrate` binary, never here.
 */
@Global()
@Module({
  providers: [
    {
      provide: KYSELY,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Database => createKysely(config.getOrThrow<string>("DATABASE_URL")),
    },
    DbLifecycle,
  ],
  exports: [KYSELY],
})
export class DbModule {}
