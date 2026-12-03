// Known services (owner decision GW-2, change g2-zero-config-bindings): a secret whose value starts with a service's
// key prefix gets that service's relay binding when it is saved, so it never waits for a first-use pin. Detection runs
// on the plaintext in the client, before sealing; only the service id ever leaves it. The API looks the id up here
// again, so the origin, header and template always come from this file, never from the client.

export interface Service {
  /** Stable id, sent with a sealed version; also the binding name's prefix. */
  id: string;
  /** Shown in the console. */
  label: string;
  /** Key prefixes. The longest match across the catalog wins (`sk-ant-` before `sk-`). */
  prefixes: string[];
  /** `https://host`, no path. */
  origin: string;
  header: string;
  /** Holds `{secret}` exactly once. */
  template: string;
}

const BEARER = { header: "Authorization", template: "Bearer {secret}" };

export const CATALOG: readonly Service[] = [
  {
    id: "github",
    label: "GitHub",
    prefixes: ["ghp_", "github_pat_", "gho_", "ghu_", "ghs_", "ghr_"],
    origin: "https://api.github.com",
    ...BEARER,
  },
  {
    id: "gitlab",
    label: "GitLab",
    prefixes: ["glpat-"],
    origin: "https://gitlab.com",
    header: "PRIVATE-TOKEN",
    template: "{secret}",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    prefixes: ["sk-ant-"],
    origin: "https://api.anthropic.com",
    header: "x-api-key",
    template: "{secret}",
  },
  {
    id: "openai",
    label: "OpenAI",
    prefixes: ["sk-proj-", "sk-svcacct-", "sk-"],
    origin: "https://api.openai.com",
    ...BEARER,
  },
  {
    id: "stripe",
    label: "Stripe",
    prefixes: ["sk_live_", "sk_test_", "rk_live_", "rk_test_"],
    origin: "https://api.stripe.com",
    ...BEARER,
  },
  { id: "slack", label: "Slack", prefixes: ["xoxb-", "xoxp-", "xoxe-"], origin: "https://slack.com", ...BEARER },
  { id: "sendgrid", label: "SendGrid", prefixes: ["SG."], origin: "https://api.sendgrid.com", ...BEARER },
  { id: "resend", label: "Resend", prefixes: ["re_"], origin: "https://api.resend.com", ...BEARER },
  { id: "huggingface", label: "Hugging Face", prefixes: ["hf_"], origin: "https://huggingface.co", ...BEARER },
  { id: "npm", label: "npm", prefixes: ["npm_"], origin: "https://registry.npmjs.org", ...BEARER },
  {
    id: "linear",
    label: "Linear",
    prefixes: ["lin_api_"],
    origin: "https://api.linear.app",
    header: "Authorization",
    template: "{secret}",
  },
  { id: "groq", label: "Groq", prefixes: ["gsk_"], origin: "https://api.groq.com", ...BEARER },
  {
    id: "digitalocean",
    label: "DigitalOcean",
    prefixes: ["dop_v1_"],
    origin: "https://api.digitalocean.com",
    ...BEARER,
  },
];

/** The catalog entry `id` names, or `undefined`. */
export function serviceById(id: string): Service | undefined {
  return CATALOG.find((s) => s.id === id);
}

/** The service whose longest prefix starts `value`, or `undefined`. Reads the value; never stores or returns it. */
export function detectService(value: string): Service | undefined {
  const v = value.trim();
  let best: { service: Service; len: number } | undefined;
  for (const service of CATALOG)
    for (const p of service.prefixes)
      if (v.startsWith(p) && v.length > p.length && (!best || p.length > best.len)) best = { service, len: p.length };
  return best?.service;
}
