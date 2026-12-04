import { z } from "zod";

/**
 * One agent session (T8), as the gateway reported it: live, or ended in the last day. Ids, a kind, a slug and times only: never a token, its
 * `jti`, a secret value or an upstream address.
 */
export const AgentSession = z.object({
  id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
  /** `http`, `git`, `aws`, `pg` or `mcp`. */
  kind: z.string(),
  /** The secret id the session uses, or `agent` for the agent MCP endpoint. */
  slug: z.string(),
  /** `live` while unrevoked and its 15-minute token may still be valid; `expired` after that; `revoked`. */
  state: z.enum(["live", "expired", "revoked"]),
  started_at: z.string(),
  last_seen_at: z.string(),
  /** When the session's token expires at the latest (when the gateway first saw it, plus a token's lifetime). */
  expires_at: z.string(),
  /** When it was revoked, or when its token expired; `null` while live. */
  ended_at: z.string().nullable(),
  /** Calls the gateway counted in this session. */
  calls: z.number().int(),
  /** The caller's address on the last call. `null` unless the reader is a workspace owner or admin. */
  ip: z.string().nullable(),
  /** The caller's `User-Agent` on the last call. `null` unless the reader is a workspace owner or admin. */
  user_agent: z.string().nullable(),
});
export type AgentSession = z.infer<typeof AgentSession>;

export const AgentSessionList = z.object({ items: z.array(AgentSession) });
export const AgentSessionParams = z.object({ session_id: z.string() });
export const RevokedSessions = z.object({ revoked: z.number().int() });

/** The org-wide pause of every agent (T8). */
export const AgentPause = z.object({ paused: z.boolean() });
export const NewAgentPause = z.strictObject({ paused: z.boolean() });
