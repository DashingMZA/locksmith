// The Allowed hosts page on real data: the gateway's bindings say which hosts a secret may go to, and the audit
// ledger's relay events are the request log. Pure, so the shapes are tested without a control plane.
import type { AuditEvent, BindingSummary } from "@locksmith/control-plane-client";
import type { Host, Req } from "./gateway-data";

const DAY = 86400;

/** Relay events and whether each one let the call through. Other kinds are not requests to a host. */
const ALLOWED_KINDS = new Set(["relay.outcome", "git.fetch", "git.push", "db.session.opened"]);
const BLOCKED_KINDS = new Set(["relay.denied", "git.denied", "db.session.denied"]);

/** An attribute's value: the ledger tags each one with its type, e.g. `{"host": {"host": "api.example.com"}}`. */
export function attrValue(e: Pick<AuditEvent, "attrs">, key: string): string | number | undefined {
  const v = (e.attrs as Record<string, unknown>)[key];
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string" || typeof v === "number") return v;
  if (typeof v === "object") {
    const inner = Object.values(v as Record<string, unknown>);
    if (inner.length === 1 && (typeof inner[0] === "string" || typeof inner[0] === "number")) return inner[0];
  }
  return undefined;
}

/** The host of a binding: the origin's host for `http` and `mcp`, the host for `git` and `pg`; none for `aws`. */
export function bindingHost(b: BindingSummary): string | null {
  if (b.kind === "http" || b.kind === "mcp") {
    try {
      return b.origin ? new URL(b.origin).hostname : null;
    } catch {
      return null;
    }
  }
  return b.kind === "git" || b.kind === "pg" ? (b.host ?? null) : null;
}

/**
 * The request log from audit events (any order), newest first. A refused call's host is not in the ledger (the
 * gateway records a host only once it matched the binding), so a blocked request may have an empty host.
 */
export function requestsFrom(
  events: readonly AuditEvent[],
  agentName: (id: string) => string,
  secretName: (id: string) => string,
): Req[] {
  const out: Req[] = [];
  for (const e of events) {
    const allowed = ALLOWED_KINDS.has(e.kind) && e.outcome === "ok";
    const blocked = BLOCKED_KINDS.has(e.kind);
    if (!allowed && !blocked) continue;
    const host = attrValue(e, "host");
    const agent = e.actor.startsWith("agent:") ? agentName(e.actor.slice(6)) : e.actor;
    const target = e.target ?? "";
    out.push({
      id: e.id,
      host: typeof host === "string" ? host : "",
      agent,
      name: target.startsWith("secret:") ? secretName(target.slice(7)) : target,
      at: Math.floor(Date.parse(e.at) / 1000),
      result: allowed ? "Allowed" : "Blocked",
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Allowed hosts: every host a binding names, with the secrets the log saw going there and its calls in the last 7
 * days. A binding does not name its secret (the API never returns one), so a host no call used yet lists none.
 */
export function hostsFrom(bindings: readonly BindingSummary[], reqs: readonly Req[], now: number): Host[] {
  const hosts = [...new Set(bindings.map(bindingHost).filter((h): h is string => !!h))].sort();
  return hosts.map((host) => {
    const used = reqs.filter((r) => r.host === host && r.result === "Allowed");
    return {
      host,
      names: [...new Set(used.map((r) => r.name))].sort(),
      week: used.filter((r) => r.at > now - 7 * DAY).length,
    };
  });
}
