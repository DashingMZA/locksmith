import { token } from "../helpers";
import { bearerFromEnv, lit } from "../render";
import type { Integration } from "../types";

export const vercelAi: Integration = {
  id: "vercel-ai",
  name: "Vercel AI SDK",
  kind: "framework",
  docs: "https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools",
  methods: [
    {
      kind: "code",
      label: "MCP client",
      language: "typescript",
      code: (s) => {
        const t = token(s);
        return t
          ? `import { experimental_createMCPClient as createMCPClient } from "ai";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const mcp = await createMCPClient({
  transport: new StreamableHTTPClientTransport(new URL(${lit(t.url)}), {
    requestInit: { headers: { Authorization: ${bearerFromEnv.typescript(t.tokenEnv)} } },
  }),
});

// generateText({ ..., tools: await mcp.tools() })`
          : null;
      },
    },
  ],
};
