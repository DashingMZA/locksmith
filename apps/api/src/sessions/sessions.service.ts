import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { AUDIT_SINK, type AdminAuditEvent, type AuditSink, DEV_AUTH_ACTOR } from "../audit/audit-sink.js";
import { seesNetwork } from "../platform/caller.js";
import { ProblemException } from "../platform/problem.js";
import { TenantService } from "../tenant/tenant.service.js";
import type { AgentSession } from "./sessions.schemas.js";

const BLOCK_INTERVAL = { "1h": "1 hour", "24h": "24 hours" } as const;

/**
 * An agent token lives 15 minutes (`ls_agent_token::DEFAULT_TTL`). A session is live while it is not revoked and its
 * token may still be valid: the gateway first saw the token less than a token's lifetime ago. The gateway reports a
 * session only when the agent uses it, so "seen in the last few seconds" would hide an agent that is between calls.
 */
const TOKEN_SECONDS = 900;
/** Ended sessions stay listed for a day, so a call made a while ago still shows which session made it. */
const RECENT_SECONDS = 24 * 60 * 60;
/** Most sessions listed at once; an org with more sees the most recently active. */
const MAX_LISTED = 500;

/** Whether a session's token may still be valid: started less than a token's lifetime ago. */
const tokenMayBeValid = sql<boolean>`s.started_at > now() - make_interval(secs => ${TOKEN_SECONDS})`;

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

  /**
   * `GET /v1/agent-sessions`: the org's sessions seen in the last day, most recently seen first. Each is `live`
   * (unrevoked, its token may still be valid), `expired` (its token's lifetime has passed) or `revoked`.
   */
  async list(): Promise<AgentSession[]> {
    const { tx } = this.ctx();
    const network = seesNetwork(this.tenant);
    const rows = await tx
      .selectFrom("agent_sessions as s")
      .innerJoin("agents as a", (j) => j.onRef("a.org_id", "=", "s.org_id").onRef("a.id", "=", "s.agent_id"))
      .select(["s.id", "s.agent_id", "a.name as agent_name", "s.kind", "s.slug", "s.started_at", "s.last_seen_at"])
      .select(["s.revoked_at", tokenMayBeValid.as("live"), "s.calls", "s.ip", "s.user_agent"])
      .where("s.last_seen_at", ">", sql<Date>`now() - make_interval(secs => ${RECENT_SECONDS})`)
      .orderBy("s.last_seen_at", "desc")
      .orderBy("s.id")
      .limit(MAX_LISTED)
      .execute();
    return rows.map((r) => {
      const started = new Date(r.started_at);
      const expires = new Date(started.getTime() + TOKEN_SECONDS * 1000);
      const state = r.revoked_at ? "revoked" : r.live ? "live" : "expired";
      return {
        id: r.id,
        agent_id: r.agent_id,
        agent_name: r.agent_name,
        kind: r.kind,
        slug: r.slug,
        state,
        started_at: started.toISOString(),
        last_seen_at: new Date(r.last_seen_at).toISOString(),
        expires_at: expires.toISOString(),
        ended_at: r.revoked_at
          ? new Date(r.revoked_at).toISOString()
          : state === "expired"
            ? expires.toISOString()
            : null,
        calls: Number(r.calls),
        ip: network ? r.ip : null,
        user_agent: network ? r.user_agent : null,
      };
    });
  }

  /**
   * `POST /v1/agent-sessions/{session_id}/revoke`: revokes the session's token (live or expired: an expired token is refused anyway). Every session of that token (it may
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
      .where("started_at", ">", sql<Date>`now() - make_interval(secs => ${TOKEN_SECONDS})`)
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

  /**
   * `PUT /v1/agents/{agent_id}/block`: blocks one agent for an hour, a day, until a time of the caller's choice, or until
   * someone unblocks it. The gateway
   * refuses its every request within 10 seconds (`GET /internal/v1/agent-access` lists it), and its live sessions end.
   * The agent keeps its sign-in: while blocked, the gateway answers its ended tokens "blocked", not "revoked", so an MCP
   * client stays connected; when the block ends it gets a new token with its refresh token, with nothing to redo.
   * Blocking again replaces the end of the block. An unknown agent is a 404.
   */
  async block(
    agentId: string,
    end: { duration?: "1h" | "24h" | "indefinite" | undefined; until?: string | undefined },
  ): Promise<{ blocked: true; until: string | null }> {
    const { orgId, tx, actor } = this.ctx();
    const until = end.until
      ? sql<Date>`${end.until}::timestamptz`
      : end.duration === "1h" || end.duration === "24h"
        ? sql<Date>`now() + ${BLOCK_INTERVAL[end.duration]}::interval`
        : sql<Date>`'infinity'::timestamptz`;
    const row = await tx
      .updateTable("agents")
      .set({ blocked_until: until })
      .where("id", "=", agentId)
      .returning(
        sql<
          string | null
        >`CASE WHEN isfinite(blocked_until) THEN to_char(blocked_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END`.as(
          "until",
        ),
      )
      .executeTakeFirst();
    if (!row) throw new ProblemException("not-found");
    await tx
      .updateTable("agent_sessions")
      .set({ revoked_at: sql<Date>`now()` })
      .where("agent_id", "=", agentId)
      .where("revoked_at", "is", null)
      .where("started_at", ">", sql<Date>`now() - make_interval(secs => ${TOKEN_SECONDS})`)
      .execute();
    await this.audit.appendAdmin({
      kind: "agent.blocked",
      orgId,
      actor,
      target: { type: "agent", id: agentId },
      attrs: {},
    });
    return { blocked: true, until: row.until };
  }

  /** `DELETE /v1/agents/{agent_id}/block`: ends a block now. An agent that is not blocked records nothing. */
  async unblock(agentId: string): Promise<{ blocked: false; until: null }> {
    const { orgId, tx, actor } = this.ctx();
    const exists = await tx.selectFrom("agents").select("id").where("id", "=", agentId).executeTakeFirst();
    if (!exists) throw new ProblemException("not-found");
    const res = await tx
      .updateTable("agents")
      .set({ blocked_until: null })
      .where("id", "=", agentId)
      .where("blocked_until", ">", sql<Date>`now()`)
      .executeTakeFirst();
    if (res.numUpdatedRows > 0n)
      await this.audit.appendAdmin({
        kind: "agent.unblocked",
        orgId,
        actor,
        target: { type: "agent", id: agentId },
        attrs: {},
      });
    return { blocked: false, until: null };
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
