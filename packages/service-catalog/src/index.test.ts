import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CATALOG, detectService, serviceById } from "./index.js";

describe("service catalog", () => {
  it("detects a service by its key prefix, the longest prefix first", () => {
    expect(detectService("ghp_abc123")?.id).toBe("github");
    expect(detectService("github_pat_11AB")?.id).toBe("github");
    expect(detectService("sk-ant-api03-xyz")?.id).toBe("anthropic");
    expect(detectService("sk-proj-xyz")?.id).toBe("openai");
    expect(detectService("sk-xyz")?.id).toBe("openai");
    expect(detectService("sk_live_xyz")?.id).toBe("stripe");
    expect(detectService("  xoxb-1-2  ")?.id).toBe("slack");
  });

  it("detects nothing for an unknown value or a bare prefix", () => {
    expect(detectService("hunter2")).toBeUndefined();
    expect(detectService("ghp_")).toBeUndefined();
    expect(detectService("")).toBeUndefined();
  });

  it("finds an entry by id", () => {
    expect(serviceById("stripe")?.origin).toBe("https://api.stripe.com");
    expect(serviceById("nope")).toBeUndefined();
  });

  it("holds only what a relay binding accepts", () => {
    const ids = new Set<string>();
    for (const s of CATALOG) {
      expect(ids.has(s.id), s.id).toBe(false);
      ids.add(s.id);
      expect(s.id).toMatch(/^[a-z0-9][a-z0-9-]{0,15}$/);
      const url = new URL(s.origin);
      expect(url.protocol, s.id).toBe("https:");
      expect(`${url.protocol}//${url.host}`, s.id).toBe(s.origin);
      expect(s.header).toMatch(/^[A-Za-z0-9-]+$/);
      expect(s.template.split("{secret}").length, s.id).toBe(2);
      expect(s.prefixes.length, s.id).toBeGreaterThan(0);
    }
  });

  it("matches the catalog the Rust API binds from", () => {
    // The API looks a service id up in its own copy; a service added here must be added there too.
    const rust = JSON.parse(
      readFileSync(new URL("../../../services/control-plane/src/service_catalog.json", import.meta.url), "utf8"),
    );
    expect(rust).toEqual(CATALOG.map(({ id, origin, header, template }) => ({ id, origin, header, template })));
  });
});
