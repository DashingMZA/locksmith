import { entry, oauth, sh } from "../helpers";
import type { Integration } from "../types";

export const claudeCode: Integration = {
  id: "claude-code",
  name: "Claude Code",
  kind: "ide",
  docs: "https://code.claude.com/docs/en/mcp",
  methods: [
    {
      kind: "cli",
      label: "Locksmith plugin",
      command: (s) => {
        const o = oauth(s);
        return o && o.url.endsWith("/mcp")
          ? "/plugin marketplace add locksmith-hq/locksmith\n/plugin install locksmith-gateway@locksmith"
          : null;
      },
      note: "Run both inside Claude Code. When it asks for the gateway URL, give this address without /mcp. Then run /mcp, pick locksmith and sign in. The plugin also adds the skills that keep secrets out of the chat.",
    },
    {
      kind: "cli",
      label: "Command",
      command: (s) =>
        s.transport === "stdio"
          ? `claude mcp add ${sh(s.name)} -- ${[s.command, ...s.args].map(sh).join(" ")}`
          : s.auth === "oauth"
            ? `claude mcp add --transport http ${sh(s.name)} ${sh(s.url)}`
            : `claude mcp add --transport http ${sh(s.name)} ${sh(s.url)} \\\n  --header "Authorization: Bearer \${${s.tokenEnv}}"`,
      note: "Then run /mcp inside Claude Code. With the browser sign-in, pick the server and sign in to Locksmith.",
    },
    {
      kind: "config",
      label: "Project file",
      file: ".mcp.json",
      format: "json",
      value: (s) => ({
        mcpServers: {
          [s.name]:
            s.transport === "http" ? { type: "http", ...entry(s, "url", (e) => `\${${e}}`) } : entry(s, "url", String),
        },
      }),
      note: "Share it with your team in the repository. Claude Code reads the token from the environment, so the file holds none.",
    },
  ],
};
