import { afterEach, describe, expect, it, vi } from "vitest";
import { CoreGrantAudit } from "./grant-audit.js";

const base = {
  orgId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  grantId: "33333333-3333-4333-8333-333333333333",
  connectionId: "44444444-4444-4444-8444-444444444444",
  agentId: "55555555-5555-4555-8555-555555555555",
  provider: "slack",
};

afterEach(() => vi.unstubAllGlobals());

describe("CoreGrantAudit", () => {
  it("posts the exact wire body and headers, expires_at in Unix seconds on created", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const sink = new CoreGrantAudit("http://core.test/", "svc-token");
    await sink.append({ ...base, kind: "created", expiresAt: 1_900_000_000 });
    await sink.append({ ...base, kind: "revoked" });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe("http://core.test/internal/v1/audit/oauth-grant-events");
    expect(calls[0]![1].headers).toMatchObject({ authorization: "Bearer svc-token", "x-locksmith-org": base.orgId });
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({
      kind: "created",
      user_id: base.userId,
      grant_id: base.grantId,
      connection_id: base.connectionId,
      agent_id: base.agentId,
      provider: "slack",
      expires_at: 1_900_000_000,
    });
    expect(Object.keys(JSON.parse(calls[1]![1].body as string))).not.toContain("expires_at");
  });

  it("throws a static error on a rejection and on an unreachable core", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("secret-body", { status: 500 })));
    await expect(new CoreGrantAudit("http://c", "t").append({ ...base, kind: "revoked" })).rejects.toThrow("grant audit rejected");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom t"); }));
    await expect(new CoreGrantAudit("http://c", "t").append({ ...base, kind: "revoked" })).rejects.toThrow("grant audit unreachable");
  });
});
