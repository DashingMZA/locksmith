import { describe, expect, it, test } from "vitest";
import {
  type Binding,
  blankFields,
  fieldsOf,
  hostOf,
  problem,
  sourceLabel,
  specOf,
  targetOf,
  usageFrom,
  usageOf,
} from "./bindings-data";

const S = "0190a3b4-1111-7222-8333-444455556666";

describe("binding form", () => {
  it("builds each kind's spec as the API takes it", () => {
    const f = { ...blankFields(S), name: "stripe", origin: "https://api.stripe.com/" };
    expect(specOf(f)).toEqual({
      secret_id: S,
      origin: "https://api.stripe.com",
      header: "Authorization",
      template: "Bearer {secret}",
    });
    expect(specOf({ ...f, kind: "git", host: "GitHub.com", repoPrefix: "/acme/app/", push: true })).toEqual({
      secret_id: S,
      host: "github.com",
      repo_prefix: "acme/app",
      services: ["fetch", "push"],
    });
    expect(specOf({ ...f, kind: "aws", roleArn: "arn:aws:iam::123456789012:role/x", region: "eu-west-1" })).toEqual({
      secret_id: S,
      role_arn: "arn:aws:iam::123456789012:role/x",
      region: "eu-west-1",
      vend: false,
    });
    expect(specOf({ ...f, kind: "mcp", url: "https://mcp.example.com/mcp", decision: "deny" })).toMatchObject({
      url: "https://mcp.example.com/mcp",
      default: "deny",
    });
  });

  it("keeps the fields the form does not edit when a binding is saved again", () => {
    const b: Binding = {
      id: "b",
      kind: "mcp",
      name: "linear",
      spec: {
        url: "https://mcp.linear.app/mcp",
        secret_id: S,
        header: "Authorization",
        template: "Bearer {secret}",
        default: "allow",
        tools: { list_issues: "allow" },
        version: 2,
      },
    };
    const f = fieldsOf(b);
    expect(f).toMatchObject({ kind: "mcp", name: "linear", decision: "allow", secretId: S });
    expect(specOf(f, b.spec)).toEqual(b.spec);
    const git: Binding = {
      id: "g",
      kind: "git",
      name: "gh",
      spec: { secret_id: S, host: "github.com", repo_prefix: "acme", services: ["fetch"], port: 8443 },
    };
    expect(specOf(fieldsOf(git), git.spec)).toEqual(git.spec);
  });

  it("names the first thing to fix, and nothing for a good form", () => {
    const ok = { ...blankFields(S), name: "stripe", origin: "https://api.stripe.com" };
    expect(problem(ok)).toBeNull();
    expect(problem({ ...ok, name: "Stripe" })).toMatch(/^Name/);
    expect(problem({ ...ok, secretId: "" })).toMatch(/secret/);
    expect(problem({ ...ok, origin: "http://api.stripe.com" })).toMatch(/https/);
    expect(problem({ ...ok, origin: "https://api.stripe.com/v1" })).toMatch(/no path/);
    expect(problem({ ...ok, template: "Bearer" })).toMatch(/\{secret\}/);
    expect(problem({ ...ok, kind: "git", repoPrefix: "a/b/c" })).toMatch(/^Repositories/);
    expect(problem({ ...ok, kind: "aws", roleArn: "nope" })).toMatch(/^Role/);
  });

  it("says where a binding sends the secret and how, without any value", () => {
    const b: Binding = {
      id: "b",
      kind: "http",
      name: "x",
      spec: specOf({ ...blankFields(S), origin: "https://a.example" }),
    };
    expect(targetOf(b)).toBe("https://a.example");
    expect(usageOf(b)).toBe("Authorization: Bearer {secret}");
  });
});

describe("binding source", () => {
  it("names who set a binding, a person by default", () => {
    expect(sourceLabel("catalog")).toBe("Known service");
    expect(sourceLabel("first_use")).toBe("First use");
    expect(sourceLabel("manual")).toBe("Manual");
    expect(sourceLabel(undefined)).toBe("Manual");
  });
});

test("a binding's host comes from its origin, URL or host; an AWS role has none", () => {
  const b = (kind: Binding["kind"], spec: Record<string, unknown>) => ({ kind, spec });
  expect(hostOf(b("http", { origin: "https://api.stripe.com:8443" }))).toBe("api.stripe.com");
  expect(hostOf(b("mcp", { url: "https://mcp.example.com/mcp" }))).toBe("mcp.example.com");
  expect(hostOf(b("git", { host: "GitHub.com" }))).toBe("github.com");
  expect(hostOf(b("aws", { role_arn: "arn:aws:iam::1:role/r" }))).toBeNull();
  expect(hostOf(b("http", { origin: "not a url" }))).toBeNull();
});

test("a binding's use is its secret's allowed calls to its host: the last one and the last 7 days'", () => {
  const now = 1_000_000;
  const r = (host: string, name: string, at: number, result: "Allowed" | "Blocked" = "Allowed") => ({
    host,
    name,
    at,
    result,
  });
  const stripe = { kind: "http" as const, spec: { origin: "https://api.stripe.com" } };
  const reqs = [
    r("api.stripe.com", "STRIPE_KEY", now - 60),
    r("api.stripe.com", "STRIPE_KEY", now - 8 * 86400),
    r("api.stripe.com", "OTHER_KEY", now - 30), // another secret
    r("api.stripe.com", "STRIPE_KEY", now - 10, "Blocked"), // refused: not a use
    r("evil.example", "STRIPE_KEY", now - 5), // another host
  ];
  expect(usageFrom(stripe, "STRIPE_KEY", reqs, now)).toEqual({ last: now - 60, week: 1 });
  expect(usageFrom(stripe, "UNUSED", reqs, now)).toEqual({ last: null, week: 0 });
  expect(usageFrom({ kind: "aws", spec: {} }, "AWS", reqs, now)).toBeNull();
});
