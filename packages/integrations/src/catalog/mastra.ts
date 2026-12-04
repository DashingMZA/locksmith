import { token } from "../helpers";
import { bearerFromEnv, lit } from "../render";
import type { Integration } from "../types";

export const mastra: Integration = {
  id: "mastra",
  name: "Mastra",
  kind: "framework",
  docs: "https://mastra.ai/docs/tools-mcp/mcp-overview",
  methods: [
    {
      kind: "code",
      label: "MCPClient",
      language: "typescript",
      code: (s) => {
        const t = token(s);
        return t
          ? `import { MCPClient } from "@mastra/mcp";

const mcp = new MCPClient({
  servers: {
    ${t.name}: {
      url: new URL(${lit(t.url)}),
      requestInit: { headers: { Authorization: ${bearerFromEnv.typescript(t.tokenEnv)} } },
    },
  },
});

// new Agent({ ..., tools: await mcp.listTools() })`
          : null;
      },
    },
  ],
};
