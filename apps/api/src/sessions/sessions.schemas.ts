import { z } from "zod";

/**
 * One live agent session (T8), as the gateway reported it. Ids, a kind, a slug and times only: never a token, its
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
  started_at: z.string(),
  last_seen_at: z.string(),
});
export type AgentSession = z.infer<typeof AgentSession>;

export const AgentSessionList = z.object({ items: z.array(AgentSession) });
export const AgentSessionParams = z.object({ session_id: z.string() });
export const RevokedSessions = z.object({ revoked: z.number().int() });

/** The org-wide pause of every agent (T8). */
export const AgentPause = z.object({ paused: z.boolean() });
export const NewAgentPause = z.strictObject({ paused: z.boolean() });
