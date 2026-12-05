// Gateway bindings (GW-1): which secret the gateway may send to which upstream, and how. The cloud gateway reads
// them from the control plane within 10 seconds of a change. Pure helpers, so the shapes are tested without a page.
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

export const KINDS: [kind: BindingKind, label: string, about: string][] = [
  ["http", "HTTP API", "Calls to one https origin get the secret in a header."],
  ["git", "Git", "Clone, fetch or push to repositories on one host."],
  ["aws", "AWS role", "Short-lived AWS credentials from assuming one role."],
  ["mcp", "MCP server", "An upstream MCP server agents reach through the gateway."],
];
export const kindLabel = (k: BindingKind) => KINDS.find(([x]) => x === k)?.[1] ?? k;

/** What the form edits: every kind's fields as text, so switching kind keeps what was typed. */
export interface Fields {
  kind: BindingKind;
  name: string;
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
    return { ...f, origin: str(s["origin"]), header: str(s["header"]), template: str(s["template"]) };
  if (b.kind === "mcp") {
    const d = str(s["default"]);
    return {
      ...f,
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

/** The first problem a person can fix before saving, or null. The API checks everything again. */
export function problem(f: Fields): string | null {
  if (!NAME.test(f.name))
    return "Name: lowercase letters, digits and hyphens, up to 32, starting with a letter or digit.";
  if (!f.secretId) return "Pick the secret the gateway uses.";
  if (f.kind === "http" || f.kind === "mcp") {
    const u = f.kind === "http" ? f.origin : f.url;
    let url: URL;
    try {
      url = new URL(u.trim());
    } catch {
      return f.kind === "http"
        ? "Origin: a full https address, like https://api.example.com."
        : "URL: a full https address.";
    }
    if (url.protocol !== "https:") return "The gateway only sends a secret over https.";
    if (f.kind === "http" && url.pathname !== "/") return "Origin: no path, just https://host or https://host:port.";
    if (!/^[A-Za-z0-9-]+$/.test(f.header.trim())) return "Header: letters, digits and hyphens only.";
    if (f.template.split("{secret}").length !== 2) return "Value: write {secret} exactly once where the secret goes.";
  }
  if (f.kind === "git") {
    if (!/^[a-z0-9.-]+$/i.test(f.host.trim())) return "Host: a host name only, like github.com.";
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)?$/.test(f.repoPrefix.trim().replace(/^\/+|\/+$/g, "")))
      return "Repositories: an owner (every repository of it) or owner/repo.";
  }
  if (f.kind === "aws") {
    if (!/^arn:aws[a-z-]*:iam::\d{12}:role\/.+$/.test(f.roleArn.trim()))
      return "Role: an IAM role ARN, like arn:aws:iam::123456789012:role/deploy.";
    if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(f.region.trim())) return "Region: an AWS region code, like us-east-1.";
  }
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
