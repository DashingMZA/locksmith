/** Appends `oauth.grant_created` / `oauth.grant_revoked` to the org ledger through the Rust core (C1-1). */
export type GrantAuditInput = {
  orgId: string;
  kind: "created" | "revoked";
  userId: string;
  grantId: string;
  connectionId: string;
  agentId: string;
  provider: string;
  /** Unix seconds; `created` only. */
  expiresAt?: number | undefined;
};

export abstract class GrantAudit {
  /** Resolves once the event is durably appended; throws otherwise (static message only). */
  abstract append(e: GrantAuditInput): Promise<void>;
}

export const GRANT_AUDIT = Symbol("GRANT_AUDIT");

const TIMEOUT_MS = 5_000;

/** `POST /internal/v1/audit/oauth-grant-events`: service token plus `X-Locksmith-Org`; ids and provider only. */
export class CoreGrantAudit extends GrantAudit {
  private readonly url: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
  ) {
    super();
    this.url = `${baseUrl.replace(/\/+$/, "")}/internal/v1/audit/oauth-grant-events`;
  }

  async append(e: GrantAuditInput): Promise<void> {
    const body = {
      kind: e.kind,
      user_id: e.userId,
      grant_id: e.grantId,
      connection_id: e.connectionId,
      agent_id: e.agentId,
      provider: e.provider,
      ...(e.expiresAt === undefined ? {} : { expires_at: e.expiresAt }),
    };
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
          "x-locksmith-org": e.orgId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error("grant audit unreachable");
    }
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error("grant audit rejected");
  }
}
