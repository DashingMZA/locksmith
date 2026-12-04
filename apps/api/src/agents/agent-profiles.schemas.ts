import { z } from "zod";

/**
 * What Locksmith knows about one agent (migration 0040), for the Agents and Sessions pages. Never a token or a
 * secret value. Addresses and User-Agents are personal data: `null` unless the reader is a workspace owner or admin
 * (`network` says which).
 */
export const AgentProfile = z.object({
  agent_id: z.string(),
  agent_name: z.string(),
  /** `person`: a person connected it from an MCP client and it acts with their access. `service`: anything else. */
  type: z.enum(["person", "service"]),
  /** How it signs in: the console's OAuth sign-in, an enrollment secret, or a workload identity (CI, a cluster). */
  credential: z.enum(["oauth", "enrollment_secret", "workload_identity"]),
  /** The person whose agent it is. */
  person: z.object({ user_id: z.string(), email: z.string().nullable() }).nullable(),
  /** The product it runs in, as best known, and the kit logo for it (`@locksmith-hq/ui/agent-logo`). */
  product: z.string().nullable(),
  logo: z.string().nullable(),
  /** What the client said on MCP `initialize`. */
  mcp: z
    .object({
      name: z.string().nullable(),
      title: z.string().nullable(),
      version: z.string().nullable(),
      website: z.string().nullable(),
      protocol_version: z.string().nullable(),
      capabilities: z.array(z.string()),
      at: z.string().nullable(),
      user_agent: z.string().nullable(),
      ip: z.string().nullable(),
    })
    .nullable(),
  /** The client as it registered itself (RFC 7591), and where it sends the person back after sign-in. */
  registration: z
    .object({
      name: z.string().nullable(),
      uri: z.string().nullable(),
      software_id: z.string().nullable(),
      software_version: z.string().nullable(),
      /** `this computer` (a loopback address), an app's scheme (`cursor`) or a host (`claude.ai`). */
      returns_to: z.string().nullable(),
    })
    .nullable(),
  /** The person's browser when they approved the client. */
  connected: z
    .object({
      at: z.string().nullable(),
      timezone: z.string().nullable(),
      location: z.string().nullable(),
      user_agent: z.string().nullable(),
      ip: z.string().nullable(),
    })
    .nullable(),
  /**
   * Set while the agent is blocked: the gateway refuses its every request. `until` is when the block ends, `null` when
   * it lasts until someone unblocks it.
   */
  block: z.object({ until: z.string().nullable() }).nullable(),
  /** Its use of the gateway. */
  usage: z.object({
    first_seen_at: z.string().nullable(),
    last_seen_at: z.string().nullable(),
    calls: z.number().int(),
    last_ip: z.string().nullable(),
    last_user_agent: z.string().nullable(),
  }),
});
export type AgentProfile = z.infer<typeof AgentProfile>;

export const AgentProfileList = z.object({
  items: z.array(AgentProfile),
  /** Whether addresses and User-Agents are shown to this reader (workspace owners and admins). */
  network: z.boolean(),
});
