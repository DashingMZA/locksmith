import { describe, expect, it } from "vitest";
import { clientProduct } from "../agents/client-product.js";
import { returnsTo } from "../agents/agent-profiles.service.js";
import { callerIp, printable, seesNetwork, timezoneOf } from "./caller.js";

const headers = (h: Record<string, string>) => (n: string) => h[n];

describe("caller", () => {
  it("trusts a public socket peer over any header", () => {
    expect(callerIp("203.0.113.7", headers({ "x-forwarded-for": "1.2.3.4" }))).toBe("203.0.113.7");
  });

  it("behind a local proxy, prefers CloudFront's viewer address, then the last forwarded entry", () => {
    const h = headers({ "cloudfront-viewer-address": "198.51.100.9:51234", "x-forwarded-for": "1.2.3.4, 203.0.113.7" });
    expect(callerIp("127.0.0.1", h)).toBe("198.51.100.9");
    expect(callerIp("::ffff:127.0.0.1", headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }))).toBe("203.0.113.7");
    expect(callerIp("10.0.0.5", headers({ "cloudfront-viewer-address": "[2001:db8::1]:443" }))).toBe("2001:db8::1");
    expect(callerIp("127.0.0.1", headers({}))).toBe("127.0.0.1");
    expect(callerIp(undefined, headers({ "x-forwarded-for": "nope" }))).toBeNull();
  });

  it("keeps text printable and timezones real", () => {
    expect(printable("Mozilla/5.0\u0000‮ (Mac)\n", 512)).toBe("Mozilla/5.0 (Mac)");
    expect(printable("   ", 10)).toBeNull();
    expect(timezoneOf("Asia/Jerusalem")).toBe("Asia/Jerusalem");
    expect(timezoneOf("Mars/Olympus")).toBeNull();
    expect(timezoneOf("<script>")).toBeNull();
    expect(timezoneOf(42)).toBeNull();
  });

  it("shows addresses to owners, admins and the dev service only", () => {
    const t = (userId: string | undefined, role: "owner" | "admin" | "member" | undefined) => ({
      userId: () => userId,
      role: () => role,
    });
    expect(seesNetwork(t(undefined, undefined))).toBe(true);
    expect(seesNetwork(t("u", "owner"))).toBe(true);
    expect(seesNetwork(t("u", "admin"))).toBe(true);
    expect(seesNetwork(t("u", "member"))).toBe(false);
  });
});

describe("client product", () => {
  it("names the product from the MCP client name, or the registered name before the first session", () => {
    expect(clientProduct("claude-code", null)).toEqual({ product: "Claude Code", logo: "claude" });
    expect(clientProduct("cursor-vscode", "Cursor")).toEqual({ product: "Cursor", logo: "cursor" });
    expect(clientProduct("codex-mcp-client", null)).toEqual({ product: "OpenAI Codex", logo: "openai" });
    expect(clientProduct("gemini-cli-mcp-client", null)?.logo).toBe("gemini");
    expect(clientProduct("mastra-mcp", null)).toEqual({ product: "Mastra", logo: null });
    expect(clientProduct("toString", null)).toEqual({ product: "toString", logo: null });
    expect(clientProduct(null, "Claude Code (locksmith)")).toEqual({ product: "Claude Code", logo: "claude" });
    expect(clientProduct(null, "Claude Code (plugin:locksmith-gateway-dev:locksmith)")).toEqual({
      product: "Claude Code",
      logo: "claude",
    });
    expect(clientProduct(null, null)).toBeNull();
  });

  it("says where a client returns the person, never the full address", () => {
    expect(returnsTo("http://127.0.0.1:53682/callback")).toBe("this computer");
    expect(returnsTo("https://claude.ai/api/mcp/auth_callback")).toBe("claude.ai");
    expect(returnsTo("cursor://anysphere.cursor-mcp/oauth/callback")).toBe("cursor");
    expect(returnsTo(null)).toBeNull();
  });
});
