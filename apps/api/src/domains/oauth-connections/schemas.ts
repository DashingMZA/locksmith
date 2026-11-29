import { z } from "zod";

// Metadata only: no schema here has a token, code, verifier or key field (c1-oauth-connections).
export const providerSummary = z.object({
  provider: z.string(),
  name: z.string(),
  scopes: z.array(z.string()),
  revoke_supported: z.boolean(),
});

export const connectionSummary = z.object({
  id: z.uuid(),
  provider: z.string(),
  account_login: z.string(),
  account_id: z.string(),
  scopes: z.array(z.string()),
  status: z.enum(["connected", "refresh_failed", "revoked"]),
  connected_at: z.iso.datetime({ offset: true }),
  expires_at: z.iso.datetime({ offset: true }).optional(),
  last_refreshed_at: z.iso.datetime({ offset: true }).optional(),
  last_error_code: z.string().optional(),
});

export const providerList = z.object({ items: z.array(providerSummary) });
export const connectionList = z.object({ items: z.array(connectionSummary) });
