import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { seesNetwork } from "../platform/caller.js";
import { TenantService } from "../tenant/tenant.service.js";
import type { AgentProfile } from "./agent-profiles.schemas.js";
import { clientProduct } from "./client-product.js";

/** Most agents listed at once. */
const MAX_LISTED = 1000;

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

/** Where a client sends the person back, in words: never the full address (it may carry a path or a port). */
export function returnsTo(uri: string | null): string | null {
  if (!uri || !URL.canParse(uri)) return null;
  const u = new URL(uri);
  if (u.protocol !== "http:" && u.protocol !== "https:") return u.protocol.slice(0, -1);
  return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ? "this computer" : u.hostname;
}

/**
 * `GET /v1/agent-profiles`: what Locksmith knows about each agent of the workspace (migration 0040). Read in the
 * request's tenant transaction, so row-level security keeps it to the workspace. Any member may read it; addresses
 * and User-Agents only an owner or admin ([`seesNetwork`]).
 *
 * An agent connected before profiles existed has no row: its person comes from its sign-in code (`created_by`).
 */
@Injectable()
export class AgentProfilesService {
  constructor(@Inject(TenantService) private readonly tenant: TenantService) {}

  async list(): Promise<{ items: AgentProfile[]; network: boolean }> {
    const tx = this.tenant.tx();
    const network = seesNetwork(this.tenant);
    const rows = await tx
      .selectFrom("agents as a")
      .leftJoin("agent_profiles as p", (j) => j.onRef("p.org_id", "=", "a.org_id").onRef("p.agent_id", "=", "a.id"))
      .select([
        "a.id",
        "a.name",
        "p.connected_by",
        "p.connected_at",
        "p.connect_timezone",
        "p.connect_location",
        "p.connect_user_agent",
        "p.connect_ip",
        "p.oauth_client_name",
        "p.oauth_client_uri",
        "p.oauth_software_id",
        "p.oauth_software_version",
        "p.oauth_redirect_uri",
        "p.mcp_client_name",
        "p.mcp_client_title",
        "p.mcp_client_version",
        "p.mcp_client_website",
        "p.mcp_protocol_version",
        "p.mcp_capabilities",
        "p.mcp_user_agent",
        "p.mcp_ip",
        "p.mcp_initialized_at",
        "p.first_seen_at",
        "p.last_seen_at",
        "p.calls",
        "p.last_ip",
        "p.last_user_agent",
      ])
      .select((eb) => [
        sql<boolean>`coalesce(a.blocked_until > now(), false)`.as("blocked"),
        sql<Date | null>`CASE WHEN isfinite(a.blocked_until) THEN a.blocked_until END`.as("blocked_until"),
        eb
          .selectFrom("agent_oauth_codes as c")
          .select("c.created_by")
          .whereRef("c.agent_id", "=", "a.id")
          .orderBy("c.created_at")
          .limit(1)
          .as("code_by"),
        eb
          .exists(
            eb
              .selectFrom("agent_oauth_codes as c")
              .select(sql`1`.as("x"))
              .whereRef("c.agent_id", "=", "a.id"),
          )
          .as("oauth"),
        eb
          .exists(
            eb
              .selectFrom("workload_identities as w")
              .select(sql`1`.as("x"))
              .whereRef("w.agent_id", "=", "a.id"),
          )
          .as("workload"),
      ])
      .orderBy("a.name")
      .limit(MAX_LISTED)
      .execute();

    const people = [...new Set(rows.map((r) => r.connected_by ?? r.code_by).filter((u): u is string => !!u))];
    const emails = new Map<string, string | null>();
    if (people.length) {
      const us = await tx
        .selectFrom("memberships as m")
        .innerJoin("users as u", "u.id", "m.user_id")
        .select(["u.id", "u.email"])
        .where("u.id", "in", people)
        .execute();
      for (const u of us) emails.set(u.id, u.email);
    }

    const items = rows.map((r): AgentProfile => {
      const person = r.connected_by ?? r.code_by ?? null;
      // An agent connected before profiles existed has no registration on record, but a person's agent is named after
      // its client ("Claude Code", "Cursor 2"), so its name stands in.
      const found = clientProduct(r.mcp_client_name, r.oauth_client_name ?? (person ? r.name : null));
      const hasMcp = r.mcp_initialized_at !== null;
      const hasReg = r.oauth_client_name !== null || r.oauth_redirect_uri !== null;
      const hasConnect = r.connected_at !== null;
      return {
        agent_id: r.id,
        agent_name: r.name,
        type: person ? "person" : "service",
        credential: r.oauth || person ? "oauth" : r.workload ? "workload_identity" : "enrollment_secret",
        person: person ? { user_id: person, email: emails.get(person) ?? null } : null,
        product: found?.product ?? null,
        logo: found?.logo ?? null,
        mcp: hasMcp
          ? {
              name: r.mcp_client_name,
              title: r.mcp_client_title,
              version: r.mcp_client_version,
              website: r.mcp_client_website,
              protocol_version: r.mcp_protocol_version,
              capabilities: r.mcp_capabilities ?? [],
              at: iso(r.mcp_initialized_at),
              user_agent: network ? r.mcp_user_agent : null,
              ip: network ? r.mcp_ip : null,
            }
          : null,
        registration: hasReg
          ? {
              name: r.oauth_client_name,
              uri: r.oauth_client_uri,
              software_id: r.oauth_software_id,
              software_version: r.oauth_software_version,
              returns_to: returnsTo(r.oauth_redirect_uri),
            }
          : null,
        connected: hasConnect
          ? {
              at: iso(r.connected_at),
              timezone: r.connect_timezone,
              location: network ? r.connect_location : null,
              user_agent: network ? r.connect_user_agent : null,
              ip: network ? r.connect_ip : null,
            }
          : null,
        block: r.blocked ? { until: iso(r.blocked_until) } : null,
        usage: {
          first_seen_at: iso(r.first_seen_at),
          last_seen_at: iso(r.last_seen_at),
          calls: Number(r.calls ?? 0),
          last_ip: network ? r.last_ip : null,
          last_user_agent: network ? r.last_user_agent : null,
        },
      };
    });
    return { items, network };
  }
}
