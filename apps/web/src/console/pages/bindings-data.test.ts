import { describe, expect, it, test } from "vitest";
import {
  type Binding,
  authOf,
  blankFields,
  fieldsOf,
  guessFor,
  hostOf,
  nameFromHost,
  pairFor,
  secretsOf,
  problem,
  problems,
  sourceLabel,
  specOf,
  targetOf,
  uniqueName,
  usageFrom,
  usageOf,
  withAuth,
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

  it("reads the auth type from a header and template, and writes it back", () => {
    expect(authOf("Authorization", "Bearer {secret}")).toBe("bearer");
    expect(authOf("x-api-key", "{secret}")).toBe("header");
    expect(authOf("Authorization", "{secret}")).toBe("custom");
    expect(authOf("Authorization", "Token {secret}")).toBe("custom");
    const f = { ...blankFields(S), name: "x", origin: "https://api.example.com" };
    expect(withAuth(f, "header")).toMatchObject({ auth: "header", header: "X-API-Key", template: "{secret}" });
    expect(withAuth({ ...f, header: "Api-Key" }, "header")).toMatchObject({ header: "Api-Key" });
    expect(withAuth(withAuth(f, "header"), "bearer")).toMatchObject({
      header: "Authorization",
      template: "Bearer {secret}",
    });
    // Every auth type that is offered round-trips through the spec the API stores.
    for (const auth of ["bearer", "header"] as const) {
      const spec = specOf(withAuth(f, auth));
      expect(fieldsOf({ id: "b", kind: "http", name: "x", spec }).auth).toBe(auth);
    }
  });

  it("an MCP upstream takes the key in a header only", () => {
    const f = { ...blankFields(S), name: "jira", origin: "https://acme.atlassian.net" };
    expect(problems(f)).toEqual({});
    expect(problems({ ...f, kind: "mcp", url: "https://mcp.example.com/mcp", auth: "basic" }).header).toMatch(
      /MCP server/,
    );
  });

  it("builds and reads back Basic, query and OAuth client specs (SB-1, SB-5)", () => {
    const U = "0190a3b4-2222-7222-8333-444455556666";
    const f = { ...blankFields(S), name: "jira", origin: "https://acme.atlassian.net/" };
    const cases = [
      {
        f: { ...f, auth: "basic" as const, userFrom: "secret" as const, userSecretId: U },
        spec: { secret_id: S, origin: "https://acme.atlassian.net", auth: "basic", username: { secret_id: U } },
      },
      {
        f: { ...f, auth: "basic" as const, userFrom: "value" as const, username: " bot@acme.com " },
        spec: {
          secret_id: S,
          origin: "https://acme.atlassian.net",
          auth: "basic",
          username: { value: "bot@acme.com" },
        },
      },
      {
        f: { ...f, auth: "basic" as const, userFrom: "split" as const },
        spec: {
          secret_id: S,
          origin: "https://acme.atlassian.net",
          auth: "basic",
          field: "pass",
          username: { secret_id: S, field: "user" },
        },
      },
      {
        f: { ...f, auth: "query" as const, param: "key" },
        spec: { secret_id: S, origin: "https://acme.atlassian.net", auth: "query", param: "key" },
      },
      {
        f: {
          ...f,
          auth: "oauth" as const,
          clientId: "abc",
          tokenUrl: "https://auth.example.com/oauth/token",
          scope: "read",
        },
        spec: {
          secret_id: S,
          origin: "https://acme.atlassian.net",
          auth: "oauth_client",
          client_id: { value: "abc" },
          token_url: "https://auth.example.com/oauth/token",
          scope: "read",
        },
      },
    ];
    for (const c of cases) {
      expect(problems(c.f)).toEqual({});
      expect(specOf(c.f)).toEqual(c.spec);
      const back = fieldsOf({ id: "b", kind: "http", name: "jira", spec: c.spec });
      expect(specOf(back)).toEqual(c.spec);
    }
    expect(secretsOf({ spec: cases[0]!.spec })).toEqual([S, U]);
    expect(secretsOf({ spec: cases[2]!.spec })).toEqual([S]);
    expect(usageOf({ id: "b", kind: "http", name: "j", spec: cases[3]!.spec })).toBe("?key= in the URL");
  });

  it("asks for what each auth type needs", () => {
    const f = { ...blankFields(S), name: "jira", origin: "https://acme.atlassian.net" };
    expect(problems({ ...f, auth: "basic" }).username).toMatch(/username/);
    expect(problems({ ...f, auth: "basic", userFrom: "secret", userSecretId: S }).username).toMatch(/another/);
    expect(problems({ ...f, auth: "query", param: "a b" }).param).toBeTruthy();
    expect(
      problems({ ...f, auth: "oauth", clientId: "c", tokenUrl: "http://auth.example.com/t" }).tokenUrl,
    ).toBeTruthy();
    expect(problems({ ...f, auth: "oauth", tokenUrl: "https://auth.example.com/t" }).client).toBeTruthy();
  });

  it("pairs secrets saved apart, by name, in the same environment", () => {
    const sec = (id: string, name: string, env = "production") => ({ id, name, project: "acme", env });
    const all = [
      sec("1", "JIRA_API_TOKEN"),
      sec("2", "JIRA_USER"),
      sec("3", "JIRA_USER", "staging"),
      sec("4", "AUTH0_CLIENT_SECRET"),
      sec("5", "AUTH0_CLIENT_ID"),
      sec("6", "OPENAI_API_KEY"),
    ];
    expect(pairFor(all[0]!, all)).toEqual({ kind: "basic", other: all[1] });
    expect(pairFor(all[3]!, all)).toEqual({ kind: "oauth", other: all[4] });
    expect(pairFor(all[5]!, all)).toBeNull();
  });

  it("fills in a new binding from a secret's name or the host it was used with, never its value", () => {
    expect(guessFor("STRIPE_SECRET_KEY", [])).toMatchObject({
      from: "Stripe",
      name: "stripe",
      patch: { origin: "https://api.stripe.com", auth: "bearer" },
    });
    expect(guessFor("ANTHROPIC_API_KEY", [])?.patch).toMatchObject({ header: "x-api-key", auth: "header" });
    expect(guessFor("MAPBOX_TOKEN", [{ host: "api.mapbox.com", names: ["MAPBOX_TOKEN"] }])).toMatchObject({
      from: "api.mapbox.com",
      name: "mapbox",
      patch: { origin: "https://api.mapbox.com" },
    });
    expect(guessFor("AWS_DEPLOY_KEYS", [])?.kind).toBe("aws");
    expect(guessFor("TAX_API_KEY", [])).toBeNull();
  });

  it("names a binding from its host, unique in the workspace", () => {
    expect(nameFromHost("api.mapbox.com")).toBe("mapbox");
    expect(nameFromHost("localhost")).toBe("localhost");
    expect(uniqueName("stripe", ["stripe", "stripe-2"])).toBe("stripe-3");
    expect(uniqueName("jira", ["stripe"])).toBe("jira");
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
