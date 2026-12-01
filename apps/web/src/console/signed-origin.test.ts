import { describe, expect, it, vi } from "vitest";
import { TOKEN_HEADER, signedOriginFetch } from "./signed-origin";

const origin = "https://console.example";
const sha = (s: string) =>
  crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(s))
    .then((d) => [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join(""));

describe("signedOriginFetch", () => {
  it("moves the bearer token and hashes the body for this origin's API", async () => {
    const inner = vi.fn(async () => new Response(null, { status: 204 }));
    const f = signedOriginFetch(inner as unknown as typeof fetch, "/v1", origin);
    await f("/v1/orgs", { method: "POST", headers: { authorization: "Bearer t" }, body: '{"a":1}' });
    const [url, init] = inner.mock.calls[0] as unknown as [string, RequestInit];
    const h = new Headers(init.headers);
    expect(url).toBe(`${origin}/v1/orgs`);
    expect(h.get("authorization")).toBeNull();
    expect(h.get(TOKEN_HEADER)).toBe("Bearer t");
    expect(h.get("x-amz-content-sha256")).toBe(await sha('{"a":1}'));
    expect(init.body).toBe('{"a":1}');
  });

  it("hashes the empty body of a GET", async () => {
    const inner = vi.fn(async () => new Response(null));
    await signedOriginFetch(inner as unknown as typeof fetch, "/v1", origin)(`${origin}/v1/me`);
    const h = new Headers((inner.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    expect(h.get("x-amz-content-sha256")).toBe(await sha(""));
  });

  it("leaves other origins and paths alone", async () => {
    const inner = vi.fn(async () => new Response(null));
    const f = signedOriginFetch(inner as unknown as typeof fetch, "/v1", origin);
    const init = { headers: { authorization: "Bearer t" } };
    await f("https://issuer.example/oauth2/token", init);
    await f("/index.html", init);
    expect(inner.mock.calls).toEqual([
      ["https://issuer.example/oauth2/token", init],
      ["/index.html", init],
    ]);
  });
});
