import { token } from "../helpers";
import { bearerFromEnv, lit } from "../render";
import type { Integration } from "../types";

export const googleAdk: Integration = {
  id: "google-adk",
  name: "Google ADK",
  kind: "framework",
  docs: "https://google.github.io/adk-docs/tools-custom/mcp-tools/",
  methods: [
    {
      kind: "code",
      label: "Python",
      language: "python",
      code: (s) => {
        const t = token(s);
        return t
          ? `import os
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams

locksmith = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url=${lit(t.url)},
        headers={"Authorization": ${bearerFromEnv.python(t.tokenEnv)}},
    ),
)

# LlmAgent(..., tools=[locksmith])`
          : null;
      },
    },
  ],
};
