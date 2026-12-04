import { oauth } from "../helpers";
import type { Integration } from "../types";

export const claudeApp: Integration = {
  id: "claude-app",
  name: "Claude (web, desktop and mobile)",
  kind: "app",
  docs: "https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp",
  methods: [
    {
      kind: "steps",
      label: "Custom connector",
      steps: (s) => {
        const o = oauth(s);
        return o
          ? [
              "In Claude, open Settings, then Connectors.",
              "Choose Add custom connector.",
              `Name it Locksmith and paste ${o.url}`,
              "Choose Connect, then Allow on the Locksmith page that opens.",
            ]
          : null;
      },
      note: "On Team and Enterprise plans an owner adds the connector once for everyone; each person still signs in as themselves.",
    },
  ],
};
