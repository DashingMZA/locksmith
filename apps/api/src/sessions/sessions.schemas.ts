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
/** How long a block lasts: an hour, a day, or until someone unblocks the agent. */
const BlockDuration = z.enum(["1h", "24h", "indefinite"]);
/** The longest timed block; longer is "until unblocked". */
const MAX_BLOCK_MS = 366 * 24 * 3_600_000;
/**
 * A block: a `duration`, or an `until` time of your own (in the future, at most a year away). Exactly one of the two.
 */
export const NewAgentBlock = z
  .strictObject({
    duration: BlockDuration.optional(),
    until: z.iso
      .datetime({ offset: true })
      .refine((t) => {
        const ms = Date.parse(t) - Date.now();
        return ms > 0 && ms <= MAX_BLOCK_MS;
      }, "until must be in the future and at most a year away")
      .optional(),
  })
  .refine((b) => (b.duration === undefined) !== (b.until === undefined), "give either duration or until");
export const AgentBlockParams = z.object({ agent_id: z.string() });
/**
 * An agent's block. While `blocked`, the gateway refuses its every request (its tokens already handed out included)
 * within 10 seconds; it keeps its sign-in and resumes on its own at `until`. `until` is `null` for a block that lasts
 * until someone unblocks the agent, and when it is not blocked.
 */
export const AgentBlock = z.object({ blocked: z.boolean(), until: z.string().nullable() });
export const RevokedSessions = z.object({ revoked: z.number().int() });

/** The org-wide pause of every agent (T8). */
export const AgentPause = z.object({ paused: z.boolean() });
export const NewAgentPause = z.strictObject({ paused: z.boolean() });
