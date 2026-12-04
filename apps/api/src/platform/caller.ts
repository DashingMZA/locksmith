import { isIP } from "node:net";
import type { Request } from "express";
import type { TenantService } from "../tenant/tenant.service.js";

/**
 * Who sent a request, as far as the API can tell, for the agent profiles on the Agents page (shown to workspace
 * admins only). Informational: never used to authorize anything.
 *
 * The address is the socket peer, unless the peer is a loopback or private address: then a proxy in front of the API
 * passed the request on (in the Lambda image: CloudFront, the function URL, the adapter and the router), and its
 * headers name the caller. `CloudFront-Viewer-Address` (set by CloudFront when its origin request policy forwards it)
 * wins; otherwise the right-most `X-Forwarded-For` entry, the one the nearest proxy appended. CloudFront's viewer
 * city and country, when forwarded, give a location.
 */
export interface Caller {
  ip: string | null;
  userAgent: string | null;
  location: string | null;
}

const USER_AGENT_MAX = 512;

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v.at(-1) : v;
}

/** Printable characters only, collapsed spaces, capped; null when empty. */
export function printable(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  const v = raw
    .replace(/[\p{C}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return v || null;
}

/** An IP address in canonical form (IPv4-mapped IPv6 as IPv4), or null. */
export function ipOf(raw: string | undefined): string | null {
  if (!raw) return null;
  let v = raw.trim();
  if (v.startsWith("::ffff:") && isIP(v.slice(7)) === 4) v = v.slice(7);
  return isIP(v) ? v.toLowerCase() : null;
}

/** Whether `ip` is a proxy of ours: loopback, private, link-local or unique-local. */
export function isLocal(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
    );
  }
  const v = ip.toLowerCase();
  return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80:");
}

/** `ip:port` or `[v6]:port` (CloudFront-Viewer-Address) without the port. */
function withoutPort(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(v);
  if (bracket) return ipOf(bracket[1]);
  const direct = ipOf(v);
  if (direct) return direct;
  const i = v.lastIndexOf(":");
  return i > 0 ? ipOf(v.slice(0, i)) : null;
}

export function callerIp(peer: string | undefined, headers: (name: string) => string | undefined): string | null {
  const socket = ipOf(peer);
  if (socket && !isLocal(socket)) return socket;
  const viewer = withoutPort(headers("cloudfront-viewer-address"));
  if (viewer) return viewer;
  const forwarded = (headers("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => ipOf(s))
    .filter((s): s is string => s !== null);
  return forwarded.at(-1) ?? socket;
}

function location(headers: (name: string) => string | undefined): string | null {
  const decode = (v: string | undefined) => {
    if (!v) return undefined;
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  const parts = [
    decode(headers("cloudfront-viewer-city")),
    decode(headers("cloudfront-viewer-country-region-name")),
    headers("cloudfront-viewer-country"),
  ]
    .map((p) => printable(p, 60))
    .filter((p): p is string => p !== null);
  return parts.length ? parts.join(", ").slice(0, 128) : null;
}

export function callerOf(req: Request): Caller {
  const h = (n: string) => header(req, n);
  return {
    ip: callerIp(req.socket?.remoteAddress, h),
    userAgent: printable(h("user-agent"), USER_AGENT_MAX),
    location: location(h),
  };
}

/** An IANA timezone the runtime knows (`Asia/Jerusalem`, `UTC`), or null. */
export function timezoneOf(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(raw)) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * Whether the reader may see addresses and User-Agents (personal data): a workspace owner or admin, or the dev-only
 * service under the dev org header (no person).
 */
export function seesNetwork(tenant: Pick<TenantService, "userId" | "role">): boolean {
  if (!tenant.userId()) return true;
  const role = tenant.role();
  return role === "owner" || role === "admin";
}
