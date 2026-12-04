// Small helpers the catalog entries share.
import type { HttpServer, Server } from "./types";

/** The server when it signs in through the browser, else null. */
export const oauth = (s: Server): HttpServer | null => (s.transport === "http" && s.auth === "oauth" ? s : null);

/** The server when it takes a bearer token, else null. */
export const token = (s: Server): HttpServer | null => (s.transport === "http" && s.auth === "token" ? s : null);

/** The common `{ command, args }` or `{ url, headers }` entry most clients use; `urlKey` names the url field. */
export function entry(s: Server, urlKey: string, header: (env: string) => string): Record<string, unknown> {
  if (s.transport === "stdio") return { command: s.command, args: s.args };
  return s.auth === "token"
    ? { [urlKey]: s.url, headers: { Authorization: `Bearer ${header(s.tokenEnv)}` } }
    : { [urlKey]: s.url };
}

/** A shell argument in single quotes. */
export const sh = (v: string): string => (/^[\w@%+=:,./-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`);
