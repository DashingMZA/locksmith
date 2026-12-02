import { Pill } from "@locksmith-hq/ui/pill";
import { AgentLogo } from "../Agents";
import { MCP } from "../content";

// The exchange in the picture: real tool names from crates/locksmith-mcp, made-up projects, hosts and keys.
const CALLS = [
  { call: "locksmith_start_session  payments-api / production", answer: "refused: not in the agent policy", no: true },
  { call: "locksmith_explain_block", answer: "ask the human to start this session" },
  { call: "list_grants", answer: "stripe-live · api.stripe.com · 60 min" },
  { call: "relay_request  GET api.stripe.com/v1/charges", answer: "200 OK · the key was added by Locksmith" },
] as const;

// The MCP server as the one door for every agent: what it means on the left, and on the right the agents in a
// row over one server, with an agent's calls and Locksmith's answers.
export function Mcp() {
  return (
    <section id="mcp" className="ground-surface" aria-labelledby="mcp-h">
      <div className="wrap">
        <div className="head">
          <h2 id="mcp-h">{MCP.title}</h2>
          <p>{MCP.lead}</p>
        </div>
        <div className="cols">
          <dl className="points side">
            {MCP.items.map((x) => (
              <div key={x.name}>
                <dt>{x.name}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
          <div className="panel mcp main" data-ui inert>
            <div className="mcp-head">
              <span className="mcp-agents">
                {(["Claude Code", "Cursor", "Codex", "Gemini CLI", "GitHub Copilot"] as const).map((a) => (
                  <AgentLogo key={a} name={a} />
                ))}
              </span>
              <span className="mcp-arrow" aria-hidden="true" />
              <strong>locksmith MCP</strong>
              <Pill tone="live">Policy: Dana</Pill>
            </div>
            <ol className="mcp-calls">
              {CALLS.map((c) => (
                <li key={c.call} data-no={("no" in c && c.no) || undefined}>
                  <code>→ {c.call}</code>
                  <code>← {c.answer}</code>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
