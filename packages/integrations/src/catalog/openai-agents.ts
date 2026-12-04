import { token } from "../helpers";
import { bearerFromEnv, lit } from "../render";
import type { Integration } from "../types";

export const openaiAgents: Integration = {
  id: "openai-agents",
  name: "OpenAI Agents SDK",
  kind: "framework",
  docs: "https://openai.github.io/openai-agents-python/mcp/",
  methods: [
    {
      kind: "code",
      label: "Python",
      language: "python",
      code: (s) => {
        const t = token(s);
        return t
          ? `import os
from agents import Agent
from agents.mcp import MCPServerStreamableHttp

locksmith = MCPServerStreamableHttp(
    name=${lit(t.name)},
    params={
        "url": ${lit(t.url)},
        "headers": {"Authorization": ${bearerFromEnv.python(t.tokenEnv)}},
    },
)

# async with locksmith:
#     agent = Agent(name="...", mcp_servers=[locksmith])`
          : null;
      },
    },
  ],
};
