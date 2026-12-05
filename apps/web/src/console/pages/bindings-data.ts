// Gateway bindings (GW-1): which secret the gateway may send to which upstream, and how. The cloud gateway reads
// them from the control plane within 10 seconds of a change. Pure helpers, so the shapes are tested without a page.
import { CATALOG } from "@locksmith/service-catalog";
import { createStore, secrets } from "../kit";

export type BindingKind = "http" | "git" | "aws" | "mcp";

export interface Binding {
  id: string;
  kind: BindingKind;
  name: string;
  /** The kind's fields as the API stores them: secret id, upstream, header name and template, never a value. */
  spec: Record<string, unknown>;
  /** Who set it (GW-2): a person, the known-services catalog, or an agent's first relay. */
  source?: BindingSource;
}

export type BindingSource = "manual" | "catalog" | "first_use";

/** How a binding came to be, in a word or two. */
export const sourceLabel = (s: BindingSource | undefined) =>
  s === "catalog" ? "Known service" : s === "first_use" ? "First use" : "Manual";

const KINDS: [kind: BindingKind, label: string, about: string][] = [
  ["http", "HTTP API", "Calls to one https origin get the secret in a header."],
  ["git", "Git", "Clone, fetch or push to repositories on one host."],
  ["aws", "AWS role", "Short-lived AWS credentials from assuming one role."],
  ["mcp", "MCP server", "An upstream MCP server agents reach through the gateway."],
];
export const kindLabel = (k: BindingKind) => KINDS.find(([x]) => x === k)?.[1] ?? k;

/**
 * How the gateway signs in for an `http` or `mcp` binding. The gateway sends one header built from a template today, so
 * `bearer`, `header` and `custom` are three ways to fill in that header. `basic`, `query` and `oauth` need a binding
 * that combines secrets, edits the URL or fetches a token (design SB-1, SB-5, waiting for the owner), so they are listed but not offered yet.
 */
export type AuthType = "bearer" | "header" | "custom" | "basic" | "query" | "oauth";

export const AUTH: { id: AuthType; label: string; about: string; ready: boolean }[] = [
  { id: "bearer", label: "Bearer token", about: "Authorization: Bearer <key>. Most APIs use this.", ready: true },
  { id: "header", label: "API key header", about: "The key on its own in a header you name.", ready: true },
  { id: "custom", label: "Custom header", about: "Any header and value, like Token <key>.", ready: true },
  { id: "basic", label: "Basic auth", about: "A username with a password or token.", ready: false },
  { id: "query", label: "Key in the URL", about: "A query parameter on every call.", ready: false },
  { id: "oauth", label: "OAuth client", about: "A client id and secret get a token.", ready: false },
];

/** Which auth type a header and template describe. */
export function authOf(header: string, template: string): AuthType {
  if (header.trim().toLowerCase() === "authorization" && template === "Bearer {secret}") return "bearer";
  if (template === "{secret}" && header.trim().toLowerCase() !== "authorization") return "header";
  return "custom";
}

/** The header and template for an auth type, keeping what was typed where it still fits. */
export function withAuth(f: Fields, auth: AuthType): Fields {
  if (auth === "bearer") return { ...f, auth, header: "Authorization", template: "Bearer {secret}" };
  if (auth === "header")
    return {
      ...f,
      auth,
      header: f.header.trim().toLowerCase() === "authorization" || !f.header.trim() ? "X-API-Key" : f.header,
      template: "{secret}",
    };
  return { ...f, auth };
}

/** What the form edits: every kind's fields as text, so switching kind keeps what was typed. */
export interface Fields {
  kind: BindingKind;
  name: string;
  auth: AuthType;
  secretId: string;
  origin: string;
  url: string;
  header: string;
  template: string;
  host: string;
  repoPrefix: string;
  push: boolean;
  roleArn: string;
  region: string;
  vend: boolean;
  decision: "allow" | "hide" | "deny" | "hold";
}

export const blankFields = (secretId = ""): Fields => ({
  kind: "http",
  name: "",
  auth: "bearer",
  secretId,
  origin: "https://",
  url: "https://",
  header: "Authorization",
  template: "Bearer {secret}",
  host: "github.com",
  repoPrefix: "",
  push: false,
  roleArn: "",
  region: "us-east-1",
  vend: false,
  decision: "hide",
});

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A binding's fields for its edit form. Fields the form does not show (MCP tool rules, versions) are kept apart. */
export function fieldsOf(b: Binding): Fields {
  const s = b.spec;
  const f = { ...blankFields(str(s["secret_id"])), kind: b.kind, name: b.name };
  if (b.kind === "http")
    return {
      ...f,
      origin: str(s["origin"]),
      header: str(s["header"]),
      template: str(s["template"]),
      auth: authOf(str(s["header"]), str(s["template"])),
    };
  if (b.kind === "mcp") {
    const d = str(s["default"]);
    return {
      ...f,
      auth: authOf(str(s["header"]), str(s["template"])),
      url: str(s["url"]),
      header: str(s["header"]),
      template: str(s["template"]),
      decision: d === "allow" || d === "deny" || d === "hold" ? d : "hide",
    };
  }
  if (b.kind === "git") {
    const services = Array.isArray(s["services"]) ? s["services"] : [];
    return { ...f, host: str(s["host"]), repoPrefix: str(s["repo_prefix"]), push: services.includes("push") };
  }
  return { ...f, roleArn: str(s["role_arn"]), region: str(s["region"]), vend: s["vend"] === true };
}

/** The spec the API takes for these fields. `keep` carries the fields the form does not edit from the old spec. */
export function specOf(f: Fields, keep: Record<string, unknown> = {}): Record<string, unknown> {
  const secret_id = f.secretId;
  const carry = (...k: string[]) => Object.fromEntries(k.filter((x) => x in keep).map((x) => [x, keep[x]]));
  const t = (v: string) => v.trim();
  switch (f.kind) {
    case "http":
      return { secret_id, origin: t(f.origin).replace(/\/$/, ""), header: t(f.header), template: f.template };
    case "mcp":
      return {
        ...carry("version", "tools"),
        url: t(f.url),
        secret_id,
        header: t(f.header),
        template: f.template,
        default: f.decision,
      };
    case "git":
      return {
        ...carry("port", "version"),
        secret_id,
        host: t(f.host).toLowerCase(),
        repo_prefix: t(f.repoPrefix).replace(/^\/+|\/+$/g, ""),
        services: f.push ? ["fetch", "push"] : ["fetch"],
      };
    case "aws":
      return {
        ...carry("external_id", "unrestricted", "max_duration_secs", "version"),
        secret_id,
        role_arn: t(f.roleArn),
        region: t(f.region),
        vend: f.vend,
      };
  }
}

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

export type FieldName = "name" | "secret" | "origin" | "header" | "template" | "host" | "repos" | "role" | "region";

/** Every problem a person can fix before saving, by field. The API checks everything again. */
export function problems(f: Fields): Partial<Record<FieldName, string>> {
  const p: Partial<Record<FieldName, string>> = {};
  if (!f.secretId) p.secret = "Pick the secret the gateway uses.";
  if (f.kind === "http" || f.kind === "mcp") {
    const u = f.kind === "http" ? f.origin : f.url;
    let url: URL | null = null;
    try {
      url = new URL(u.trim());
    } catch {
      p.origin = f.kind === "http" ? "A full https address, like https://api.example.com." : "A full https address.";
    }
    if (url && url.protocol !== "https:") p.origin = "The gateway only sends a secret over https.";
    else if (url && f.kind === "http" && url.pathname !== "/")
      p.origin = "Just the host, with no path: https://host or https://host:port.";
    if (!AUTH.find((a) => a.id === f.auth)?.ready) p.header = "This way of signing in is coming soon.";
    else if (!/^[A-Za-z0-9-]+$/.test(f.header.trim())) p.header = "Letters, digits and hyphens only.";
    if (f.template.split("{secret}").length !== 2) p.template = "Write {secret} exactly once where the key goes.";
  }
  if (f.kind === "git") {
    if (!/^[a-z0-9.-]+$/i.test(f.host.trim())) p.host = "A host name only, like github.com.";
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/.test(f.repoPrefix.trim().replace(/^\/+|\/+$/g, "")))
      p.repos = "An owner (all of its repositories) or owner/repo.";
  }
  if (f.kind === "aws") {
    if (!/^arn:aws[a-z-]*:iam::\d{12}:role\/.+$/.test(f.roleArn.trim()))
      p.role = "An IAM role ARN, like arn:aws:iam::123456789012:role/deploy.";
    if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(f.region.trim())) p.region = "An AWS region code, like us-east-1.";
  }
  if (!NAME.test(f.name)) p.name = "Lowercase letters, digits and hyphens, up to 32, starting with a letter or digit.";
  return p;
}

const LABEL: Record<FieldName, string> = {
  name: "Name",
  secret: "Secret",
  origin: "Address",
  header: "Header",
  template: "Value",
  host: "Host",
  repos: "Repositories",
  role: "Role",
  region: "Region",
};

/** The first problem a person can fix before saving, or null. */
export function problem(f: Fields): string | null {
  const [k, v] = Object.entries(problems(f))[0] ?? [];
  return k && v ? (k === "secret" ? v : `${LABEL[k as FieldName]}: ${v}`) : null;
}

/** A binding name from a host: `api.mapbox.com` gives `mapbox`. */
export function nameFromHost(host: string): string {
  const parts = host.toLowerCase().split(".").filter(Boolean);
  return slug((parts.length >= 2 ? parts[parts.length - 2] : parts[0]) ?? "");
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

/** `name`, or `name-2`, `name-3`... so it is unique among `taken`. */
export function uniqueName(name: string, taken: string[]): string {
  if (!name || !taken.includes(name)) return name;
  for (let i = 2; ; i++) {
    const n = `${name.slice(0, 29)}-${i}`;
    if (!taken.includes(n)) return n;
  }
}

/** What the console could tell about a secret from its name and where agents already used it. Never its value. */
export interface Guess {
  /** "Stripe", or the host an agent used it with. */
  from: string;
  kind: BindingKind;
  name: string;
  patch: Partial<Fields>;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Fills in a new binding from a secret's name: a known service by the name's first word (`STRIPE_SECRET_KEY` is
 * Stripe), else the host agents already called with it. Null when nothing is known; the person fills it in.
 */
export function guessFor(secretName: string, hosts: { host: string; names: string[] }[]): Guess | null {
  const first = norm(secretName.split(/[_\-.]/)[0] ?? "");
  const whole = norm(secretName);
  const svc = CATALOG.find((c) => first === norm(c.id) || first === norm(c.label) || whole.startsWith(norm(c.id)));
  if (svc) {
    return {
      from: svc.label,
      kind: "http",
      name: slug(svc.id),
      patch: {
        kind: "http",
        origin: svc.origin,
        header: svc.header,
        template: svc.template,
        auth: authOf(svc.header, svc.template),
      },
    };
  }
  const seen = hosts.find((h) => h.names.includes(secretName));
  if (seen)
    return {
      from: seen.host,
      kind: "http",
      name: nameFromHost(seen.host),
      patch: { kind: "http", origin: `https://${seen.host}` },
    };
  if (/^AWS_/i.test(secretName)) return { from: "AWS", kind: "aws", name: "aws", patch: { kind: "aws" } };
  return null;
}

/** Where a binding lets the secret go, in a few words. */
export function targetOf(b: Binding): string {
  const s = b.spec;
  if (b.kind === "http") return str(s["origin"]);
  if (b.kind === "mcp") return str(s["url"]);
  if (b.kind === "git") return `${str(s["host"])}/${str(s["repo_prefix"])}`;
  return str(s["role_arn"]);
}

/** The host a binding sends its secret to: the origin's for `http`, the URL's for `mcp`, the host for `git`. AWS has none. */
export function hostOf(b: Pick<Binding, "kind" | "spec">): string | null {
  const s = b.spec;
  if (b.kind === "git") return str(s["host"]).toLowerCase() || null;
  if (b.kind !== "http" && b.kind !== "mcp") return null;
  try {
    return new URL(str(s[b.kind === "http" ? "origin" : "url"])).hostname || null;
  } catch {
    return null;
  }
}

/** A gateway request as the request log has it (see ./gateway-live). */
type Call = { host: string; name: string; at: number; result: "Allowed" | "Blocked" };

/**
 * A binding's use from the request log: when its secret last went to its host, and how many times in the 7 days
 * before `now`. `secret` is the secret's bare name, as the log has it. `null` for a binding with no host (AWS).
 */
export function usageFrom(
  b: Pick<Binding, "kind" | "spec">,
  secret: string,
  reqs: readonly Call[],
  now: number,
): { last: number | null; week: number } | null {
  const host = hostOf(b);
  if (!host) return null;
  const sent = reqs.filter((r) => r.result === "Allowed" && r.host === host && r.name === secret);
  return {
    last: sent.reduce<number | null>((m, r) => (m === null || r.at > m ? r.at : m), null),
    week: sent.filter((r) => r.at > now - 7 * 86400).length,
  };
}

/** How a binding uses the secret, in a few words. */
export function usageOf(b: Binding): string {
  const s = b.spec;
  if (b.kind === "http" || b.kind === "mcp") return `${str(s["header"])}: ${str(s["template"])}`;
  if (b.kind === "git") {
    const services = Array.isArray(s["services"]) ? s["services"] : [];
    return services.includes("push") ? "Clone, fetch and push" : "Clone and fetch";
  }
  return `${str(s["region"])}${s["vend"] === true ? ", credentials handed to the agent" : ", calls signed by the gateway"}`;
}

const sampleId = (name: string) => secrets.find((x) => x.name === name)?.id ?? "";

/** Sample bindings for the console without a control plane. */
export const useBindings = createStore<Binding[]>([
  {
    id: "b1",
    kind: "http",
    name: "stripe",
    source: "catalog",
    spec: {
      secret_id: sampleId("STRIPE_SECRET_KEY"),
      origin: "https://api.stripe.com",
      header: "Authorization",
      template: "Bearer {secret}",
    },
  },
  {
    id: "b2",
    kind: "git",
    name: "github-acme",
    source: "manual",
    spec: {
      secret_id: sampleId("GITHUB_DEPLOY_TOKEN"),
      host: "github.com",
      repo_prefix: "acme",
      services: ["fetch", "push"],
    },
  },
]);
