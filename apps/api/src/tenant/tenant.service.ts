import { Inject, Injectable } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { ClsService } from "nestjs-cls";
import { KYSELY, type Database } from "../db/db.module.js";
import type { DB } from "../db/types.js";
import { ProblemException } from "../platform/problem.js";

export type Tx = Transaction<DB>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLS_ORG = "tenant.orgId";
const CLS_TX = "tenant.tx";
const CLS_USER = "tenant.userId";
const CLS_SELECTED = "tenant.selected";
const CLS_ROLE = "tenant.role";

/** A person's role in an org (T6 decision 6; `OrgRole` of the contract). */
export type MemberRole = "owner" | "admin" | "member";

/**
 * Request-scoped tenant transactions (decision A0-5). Every query for an org runs inside a
 * transaction whose first statement is `set_config('app.org_id', $1, true)` (transaction-local),
 * so row-level security sees the org and a pooled connection never leaks it. Session-level `SET`
 * is banned (see `no-session-set.test.ts`).
 */
@Injectable()
export class TenantService {
  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Inject(ClsService) private readonly cls: ClsService,
  ) {}

  /** Called by the auth guard (task 4.1) once the principal's org is known. */
  setOrgId(orgId: string): void {
    this.cls.set(CLS_ORG, orgId);
  }

  orgId(): string | undefined {
    return this.cls.get<string | undefined>(CLS_ORG);
  }

  /** The signed-in person, set by the org-binding guard for a bearer token; undefined with the dev header. */
  setUserId(userId: string): void {
    this.cls.set(CLS_USER, userId);
  }

  userId(): string | undefined {
    return this.cls.get<string | undefined>(CLS_USER);
  }

  /**
   * The signed-in person chose this org with `X-Locksmith-Org` (T6 decision 2). Nothing is trusted yet: `run`
   * binds it only after it finds the person's membership, and answers 404 otherwise.
   */
  selectOrg(orgId: string): void {
    this.cls.set(CLS_ORG, orgId);
    this.cls.set(CLS_SELECTED, true);
  }

  /** The signed-in person's role in the bound org, read when the request's transaction opened. */
  role(): MemberRole | undefined {
    return this.cls.get<MemberRole | undefined>(CLS_ROLE);
  }

  /** The request's open transaction; throws outside a tenant-scoped request. */
  tx(): Tx {
    const tx = this.cls.get<Tx | undefined>(CLS_TX);
    if (!tx) throw new Error("no tenant transaction in this request");
    return tx;
  }

  /**
   * Runs `fn` in a transaction scoped to `orgId`. When it is the request's org and a person is signed in, their
   * membership is read first, in this same transaction and on every request (nothing is cached, so a removed
   * member is refused next time). `app.login_user` shows exactly that person's own membership rows before any
   * org is bound; it is cleared again so the rest of the request sees the bound org only. An org chosen by
   * header without a membership is a 404 and is never bound, the same answer as an org that does not exist.
   */
  async run<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID.test(orgId)) throw new Error("invalid org id");
    const userId = orgId === this.orgId() ? this.userId() : undefined;
    // Fail closed: an org chosen by header is never bound without a person to check the membership of.
    if (!userId && orgId === this.orgId() && this.cls.get<boolean | undefined>(CLS_SELECTED)) {
      throw new ProblemException("not-found");
    }
    return this.db.transaction().execute(async (tx) => {
      if (userId) {
        await sql`select set_config('app.login_user', ${userId}, true)`.execute(tx);
        const row = await tx
          .selectFrom("memberships")
          .select("role")
          .where("org_id", "=", orgId)
          .where("user_id", "=", userId)
          .executeTakeFirst();
        if (!row && this.cls.get<boolean | undefined>(CLS_SELECTED)) throw new ProblemException("not-found");
        this.cls.set(CLS_ROLE, row?.role);
        await sql`select set_config('app.login_user', '', true)`.execute(tx);
      }
      await sql`select set_config('app.org_id', ${orgId}, true)`.execute(tx);
      // A deleted org keeps its rows until the retention purge (soft delete), but nothing acts in it any more:
      // the same 404 as an org that does not exist. An id with no row (a new org, the dev header) is not deleted.
      const gone = await sql<{ gone: boolean }>`
        select exists (select 1 from orgs where id = ${orgId} and deleted_at is not null) as gone
      `.execute(tx);
      if (gone.rows[0]?.gone) throw new ProblemException("not-found");
      return fn(tx);
    });
  }

  /** Runs `fn` with the transaction exposed through `tx()` for the rest of the request. */
  async runInRequest<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
    return this.run(orgId, async (tx) => {
      this.cls.set(CLS_TX, tx);
      try {
        return await fn();
      } finally {
        this.cls.set(CLS_TX, undefined);
      }
    });
  }
}
