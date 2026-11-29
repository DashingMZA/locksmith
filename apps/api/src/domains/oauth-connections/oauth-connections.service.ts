import { Inject, Injectable } from "@nestjs/common";
import { TenantService } from "../../tenant/tenant.service.js";
import type { z } from "zod";
import type { connectionSummary, providerSummary } from "./schemas.js";

type Provider = z.infer<typeof providerSummary>;
type Connection = z.infer<typeof connectionSummary>;

const iso = (d: Date | null): string | undefined => (d ? d.toISOString() : undefined);

/**
 * Read side of the OAuth connections. Only the provider and connection tables are queried:
 * the token store is the gateway's alone and `locksmith_app` has no grant on it.
 */
@Injectable()
export class OauthConnectionsService {
  constructor(@Inject(TenantService) private readonly tenant: TenantService) {}

  providers(orgId: string): Promise<Provider[]> {
    return this.tenant.run(orgId, async (tx) => {
      const rows = await tx
        .selectFrom("oauth_providers")
        .select(["provider", "name", "scopes", "revoke_supported"])
        .orderBy("provider")
        .execute();
      return rows.map((r) => ({ ...r, scopes: [...r.scopes] }));
    });
  }

  /** The caller's own connections; a flow that is still `pending_confirm` is not a connection yet. */
  connections(orgId: string, userId: string): Promise<Connection[]> {
    return this.tenant.run(orgId, async (tx) => {
      const rows = await tx
        .selectFrom("oauth_connections")
        .select([
          "id",
          "provider",
          "account_login",
          "account_id",
          "scopes",
          "status",
          "connected_at",
          "expires_at",
          "last_refreshed_at",
          "last_error_code",
        ])
        .where("user_id", "=", userId)
        .where("status", "<>", "pending_confirm")
        .orderBy("connected_at", "desc")
        .orderBy("id")
        .execute();
      return rows.map((r) => {
        const expires = iso(r.expires_at);
        const refreshed = iso(r.last_refreshed_at);
        return {
          id: r.id,
          provider: r.provider,
          account_login: r.account_login,
          account_id: r.account_id,
          scopes: [...r.scopes],
          status: r.status as Connection["status"],
          connected_at: r.connected_at.toISOString(),
          ...(expires ? { expires_at: expires } : {}),
          ...(refreshed ? { last_refreshed_at: refreshed } : {}),
          ...(r.last_error_code ? { last_error_code: r.last_error_code } : {}),
        };
      });
    });
  }
}
