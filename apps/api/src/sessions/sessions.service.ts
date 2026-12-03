import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { AUDIT_SINK, type AdminAuditEvent, type AuditSink, DEV_AUTH_ACTOR } from "../audit/audit-sink.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService } from "../tenant/tenant.service.js";
import type { AgentSession } from "./sessions.schemas.js";

/** A session is live while it is not revoked and the gateway saw it within three heartbeats (T8 decision 1). */
const LIVE_SECONDS = 15;
/** Most sessions listed at once; an org with more sees the most recently active. */
const MAX_LISTED = 500;

/**
 * Live agent sessions, revoke and the org-wide pause (T8 tasks 2.1 and 2.2). Every write runs in the request's
 * tenant transaction and appends its ledger event before the transaction commits, so a failed append rolls it
 * back. Any member of the org may act (decision 5: the same authorization as revoking a grant); the actor is the
 * signed-in person, or the dev-auth service under the dev-only org header.
 *
 * The gateway enforces a revoke or pause on its next read of `GET /internal/v1/agent-access`, within 10 seconds.
 */
@Injectable()
export class SessionsService {
  constructor(
    @Inject(TenantService) private readonly tenant: TenantService,
    @Inject(AUDIT_SINK) private readonly audit: AuditSink,
  ) {}

  private ctx() {
    const me = this.tenant.userId();
    const actor: AdminAuditEvent["actor"] = me ? { type: "user", id: me } : DEV_AUTH_ACTOR;
    return { orgId: this.tenant.orgId()!, tx: this.tenant.tx(), actor };
  }

  /** `GET /v1/agent-sessions`: the org's live sessions, most recently seen first. */
  async list(): Promise<AgentSession[]> {
    const { tx } = this.ctx();
    const rows = await tx
      .selectFrom("agent_sessions as s")
      .innerJoin("agents as a", (j) => j.onRef("a.org_id", "=", "s.org_id").onRef("a.id", "=", "s.agent_id"))
      .select(["s.id", "s.agent_id", "a.name as agent_name", "s.kind", "s.slug", "s.started_at", "s.last_seen_at"])
      .where("s.revoked_at", "is", null)
      .where("s.last_seen_at", ">", sql<Date>`now() - make_interval(secs => ${LIVE_SECONDS})`)
      .orderBy("s.last_seen_at", "desc")
      .orderBy("s.id")
      .limit(MAX_LISTED)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      agent_id: r.agent_id,
      agent_name: r.agent_name,
      kind: r.kind,
      slug: r.slug,
      started_at: new Date(r.started_at).toISOString(),
      last_seen_at: new Date(r.last_seen_at).toISOString(),
    }));
  }

  /**
   * `POST /v1/agent-sessions/{session_id}/revoke`: revokes the session's token. Every session of that token (it may
   * be in use for several kinds) is marked, so the console stops listing all of them. A session that is already
   * revoked or unknown is a 404.
   */
  async revoke(sessionId: string): Promise<void> {
    const { orgId, tx, actor } = this.ctx();
    const row = await tx
      .selectFrom("agent_sessions")
      .select(["agent_id", "token_jti"])
      .where("id", "=", sessionId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!row) throw new ProblemException("not-found");
    await tx
      .updateTable("agent_sessions")
      .set({ revoked_at: sql<Date>`now()` })
      .where("token_jti", "=", row.token_jti)
      .where("revoked_at", "is", null)
      .execute();
    await this.audit.appendAdmin({
      kind: "session.revoked",
      orgId,
      actor,
      target: { type: "agent", id: row.agent_id },
      attrs: { session_id: sessionId },
    });
  }

  /**
   * `POST /v1/agent-sessions/revoke-all`: revokes every live session of the org. The agents keep their grants, so a
   * fresh token opens a new session (spec: "new sessions from the same agents still work").
   */
  async revokeAll(): Promise<number> {
    const { orgId, tx, actor } = this.ctx();
    const live = await tx
      .selectFrom("agent_sessions")
      .select("token_jti")
      .distinct()
      .where("revoked_at", "is", null)
      .where("last_seen_at", ">", sql<Date>`now() - make_interval(secs => ${LIVE_SECONDS})`)
      .execute();
    const jtis = live.map((r) => r.token_jti);
    const res = jtis.length
      ? await tx
          .updateTable("agent_sessions")
          .set({ revoked_at: sql<Date>`now()` })
          .where("token_jti", "in", jtis)
          .where("revoked_at", "is", null)
          .executeTakeFirst()
      : { numUpdatedRows: 0n };
    const revoked = Number(res.numUpdatedRows);
    await this.audit.appendAdmin({
      kind: "session.revoked",
      orgId,
      actor,
      target: { type: "org", id: orgId },
      attrs: { sessions_revoked: revoked },
    });
    return revoked;
  }

  /** `GET /v1/orgs/current/agent-pause`. */
  async paused(): Promise<boolean> {
    const { orgId, tx } = this.ctx();
    const row = await tx.selectFrom("orgs").select("agents_paused").where("id", "=", orgId).executeTakeFirst();
    return row?.agents_paused ?? false;
  }

  /** `PUT /v1/orgs/current/agent-pause`: pauses or resumes every agent. Setting the current value records nothing. */
  async setPaused(paused: boolean): Promise<boolean> {
    const { orgId, tx, actor } = this.ctx();
    const res = await tx
      .updateTable("orgs")
      .set({ agents_paused: paused, updated_at: sql<Date>`now()` })
      .where("id", "=", orgId)
      .where("agents_paused", "=", !paused)
      .executeTakeFirst();
    if (res.numUpdatedRows > 0n) {
      await this.audit.appendAdmin({
        kind: paused ? "agents.paused" : "agents.resumed",
        orgId,
        actor,
        target: { type: "org", id: orgId },
        attrs: {},
      });
    }
    return paused;
  }
}
