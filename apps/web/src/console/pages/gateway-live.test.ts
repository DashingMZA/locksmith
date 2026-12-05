import { expect, test } from "vitest";
import type { AuditEvent, BindingSummary } from "@locksmith/control-plane-client";
import { attrValue, bindingHost, gatewayBindingHost, hostsFrom, requestsFrom } from "./gateway-live";

const NOW = Date.parse("2026-12-03T00:00:00Z") / 1000;
const ev = (over: Partial<AuditEvent>): AuditEvent => ({
  seq: 1,
  id: "e",
  at: "2026-12-02T00:00:00Z",
  kind: "relay.outcome",
  actor: "agent:a1",
  target: "secret:s1",
  outcome: "ok",
  attrs: {},
  prev_digest: "",
  digest: "",
  ...over,
});
/** The API types `attrs` as an opaque object; the ledger fills it with type-tagged values. */
const A = (x: object) => x as AuditEvent["attrs"];
const name = (m: Record<string, string>) => (id: string) => m[id] ?? id;

test("attributes are unwrapped from their type tag", () => {
  expect(attrValue(ev({ attrs: A({ host: { host: "a.example" }, status: { int: 200 } }) }), "host")).toBe("a.example");
  expect(attrValue(ev({ attrs: A({ status: { int: 200 } }) }), "status")).toBe(200);
  expect(attrValue(ev({ attrs: {} }), "host")).toBeUndefined();
});

test("a binding's host comes from its origin or host; an AWS role has none", () => {
  const b = (x: Partial<BindingSummary>) => ({ name: "n", ...x }) as BindingSummary;
  expect(bindingHost(b({ kind: "http", origin: "https://api.example.com:8443" }))).toBe("api.example.com");
  expect(bindingHost(b({ kind: "mcp", origin: "https://mcp.example.com/mcp/" }))).toBe("mcp.example.com");
  expect(bindingHost(b({ kind: "git", host: "github.com" }))).toBe("github.com");
  expect(bindingHost(b({ kind: "pg", host: "db.internal" }))).toBe("db.internal");
  expect(bindingHost(b({ kind: "aws", role: "arn:aws:iam::1:role/r" }))).toBeNull();
  expect(bindingHost(b({ kind: "http", origin: "not a url" }))).toBeNull();
});

test("the request log is the relay events, newest first, by agent and secret name", () => {
  const reqs = requestsFrom(
    [
      ev({ id: "1", attrs: A({ host: { host: "api.example.com" } }) }),
      ev({ id: "2", at: "2026-12-02T01:00:00Z", kind: "relay.denied", outcome: "no_grant" }),
      ev({ id: "3", kind: "relay.attempt", outcome: "pending" }), // the outcome event is the request
      ev({ id: "4", kind: "relay.outcome", outcome: "upstream_error" }), // failed upstream: not a relayed call
      ev({ id: "5", kind: "agent.created", actor: "user:u1", target: "agent:a1" }),
      ev({ id: "6", kind: "git.fetch", attrs: A({ host: { host: "github.com" } }), at: "2026-12-01T00:00:00Z" }),
    ],
    name({ a1: "ci" }),
    name({ s1: "DB_URL" }),
  );
  expect(reqs.map((r) => [r.id, r.host, r.agent, r.name, r.result])).toEqual([
    ["2", "", "ci", "DB_URL", "Blocked"],
    ["1", "api.example.com", "ci", "DB_URL", "Allowed"],
    ["6", "github.com", "ci", "DB_URL", "Allowed"],
  ]);
});

test("allowed hosts are the bound hosts, with the secrets the log saw there and the last 7 days' calls", () => {
  const bindings = [
    { kind: "http", name: "x", origin: "https://api.example.com" },
    { kind: "http", name: "y", origin: "https://api.example.com" },
    { kind: "git", name: "g", host: "github.com" },
  ] as BindingSummary[];
  const r = (host: string, at: number, result: "Allowed" | "Blocked" = "Allowed", n = "TOKEN") => ({
    id: `${host}${at}`,
    host,
    agent: "ci",
    name: n,
    at,
    result,
  });
  expect(
    hostsFrom(
      bindings,
      [
        r("api.example.com", NOW - 60),
        r("api.example.com", NOW - 8 * 86400, "Allowed", "OLD"),
        r("api.example.com", NOW - 60, "Blocked", "OTHER"),
      ],
      NOW,
    ),
  ).toEqual([
    { host: "api.example.com", names: ["OLD", "TOKEN"], week: 1 },
    { host: "github.com", names: [], week: 0 },
  ]);
});

test("a stored binding's host and secret come from its spec; an AWS role has none", () => {
  const g = (kind: string, spec: object) => ({ kind, spec }) as Parameters<typeof gatewayBindingHost>[0];
  expect(gatewayBindingHost(g("http", { secret_id: "s1", origin: "https://api.stripe.com" }))).toEqual({
    host: "api.stripe.com",
    secret: "s1",
  });
  expect(gatewayBindingHost(g("mcp", { url: "https://mcp.example.com/mcp" }))).toEqual({ host: "mcp.example.com" });
  expect(gatewayBindingHost(g("git", { secret_id: "s2", host: "GitHub.com" }))).toEqual({
    host: "github.com",
    secret: "s2",
  });
  expect(gatewayBindingHost(g("aws", { secret_id: "s3", role_arn: "arn:aws:iam::1:role/r" }))).toBeNull();
  expect(gatewayBindingHost(g("http", { origin: "not a url" }))).toBeNull();
});

test("allowed hosts include the org's stored bindings, with the secret each one names", () => {
  expect(
    hostsFrom([], [], NOW, [
      { host: "api.stripe.com", secret: "STRIPE_KEY" },
      { host: "api.stripe.com", secret: "STRIPE_KEY" },
      { host: "mcp.example.com" },
    ]),
  ).toEqual([
    { host: "api.stripe.com", names: ["STRIPE_KEY"], week: 0 },
    { host: "mcp.example.com", names: [], week: 0 },
  ]);
});
