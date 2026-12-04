import { token } from "../helpers";
import { bearerFromEnv, lit } from "../render";
import type { Integration } from "../types";

export const langchain: Integration = {
  id: "langchain",
  name: "LangChain and LangGraph",
  kind: "framework",
  docs: "https://docs.langchain.com/oss/python/langchain/mcp",
  methods: [
    {
      kind: "code",
      label: "Python",
      language: "python",
      code: (s) => {
        const t = token(s);
        return t
          ? `import os
from langchain_mcp_adapters.client import MultiServerMCPClient

client = MultiServerMCPClient({
    ${lit(t.name)}: {
        "transport": "streamable_http",
        "url": ${lit(t.url)},
        "headers": {"Authorization": ${bearerFromEnv.python(t.tokenEnv)}},
    },
})

# tools = await client.get_tools()`
          : null;
      },
    },
  ],
};
