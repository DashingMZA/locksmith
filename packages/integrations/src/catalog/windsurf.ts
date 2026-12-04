import { entry } from "../helpers";
import type { Integration } from "../types";

export const windsurf: Integration = {
  id: "windsurf",
  name: "Windsurf",
  kind: "ide",
  docs: "https://docs.windsurf.com/windsurf/cascade/mcp",
  methods: [
    {
      kind: "config",
      label: "Config file",
      file: "~/.codeium/windsurf/mcp_config.json",
      format: "json",
      value: (s) => ({ mcpServers: { [s.name]: entry(s, "serverUrl", (e) => `\${env:${e}}`) } }),
      note: "Or open Cascade, then MCP servers, then View raw config, and paste it there.",
    },
  ],
};
