// The named export: under Node's ESM loader the package's default export is the whole module, not the index.
import { mcpClients } from "mcp-client-capabilities";

/**
 * Which product an agent runs in, from what its client said about itself: the MCP `clientInfo.name` (looked up in
 * the open index of MCP clients, `mcp-client-capabilities`) or, before its first MCP session, the name it registered
 * with (RFC 7591 `client_name`). `logo` names one of the kit's agent logos (`@locksmith-hq/ui/agent-logo`).
 */
export interface ClientProduct {
  product: string;
  logo: AgentLogoId | null;
}

/** The logos the kit carries (design-system/ui/src/agent-logo). */
type AgentLogoId = "claude" | "cursor" | "openai" | "gemini" | "copilot" | "windsurf" | "cline" | "opencode" | "kiro";

/** Matched against the client's name and product, in order; the first match names the logo. */
const LOGOS: [RegExp, AgentLogoId][] = [
  [/claude/i, "claude"],
  [/cursor/i, "cursor"],
  [/codex|openai|chatgpt/i, "openai"],
  [/gemini/i, "gemini"],
  [/copilot|visual[ -]studio[ -]code/i, "copilot"],
  [/windsurf|codeium/i, "windsurf"],
  [/cline/i, "cline"],
  [/opencode/i, "opencode"],
  [/kiro/i, "kiro"],
];

/** Names a client registers with that the index does not key: "Claude Code (locksmith)" is Claude Code. */
const REGISTERED: [RegExp, string][] = [
  [/^claude code\b/i, "Claude Code"],
  [/^claude\b/i, "Claude"],
  [/^cursor\b/i, "Cursor"],
  [/^codex\b/i, "OpenAI Codex"],
  [/^gemini\b/i, "Gemini CLI"],
  [/^mastra\b/i, "Mastra"],
];

const index = mcpClients as Record<string, { title?: string } | undefined>;

export function clientProduct(mcpName: string | null, registeredName: string | null): ClientProduct | null {
  let product: string | null = null;
  if (mcpName) {
    const hit = Object.hasOwn(index, mcpName) ? index[mcpName] : undefined;
    product = hit?.title ?? (/mastra/i.test(mcpName) ? "Mastra" : mcpName);
  } else if (registeredName) {
    product = REGISTERED.find(([re]) => re.test(registeredName))?.[1] ?? registeredName;
  }
  if (!product) return null;
  const hay = `${mcpName ?? ""} ${product}`;
  return { product, logo: LOGOS.find(([re]) => re.test(hay))?.[1] ?? null };
}
