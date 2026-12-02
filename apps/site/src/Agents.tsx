import type { CSSProperties } from "react";
import { AGENTS } from "./content";

type AgentName = (typeof AGENTS)[number]["name"];

/**
 * One coding agent's own mark. A one-colour mark is drawn as a mask in the text colour, so it reads on the light
 * and the dark ground; a colour mark keeps its owner's colours. With `label`, it is the agent's name for a reader;
 * without, it sits beside the written name and is hidden.
 */
export function AgentLogo({ name, label }: { name: AgentName; label?: boolean }) {
  const a = AGENTS.find((x) => x.name === name)!;
  const src = `/agents/${a.logo}.svg`;
  return "ink" in a ? (
    <span
      className="agent-ink"
      {...(label ? { role: "img", "aria-label": name } : { "aria-hidden": true })}
      style={{ "--src": `url(${src})` } as CSSProperties}
    />
  ) : (
    <img className="agent-img" src={src} alt={label ? name : ""} width={24} height={24} />
  );
}

// The coding agents Locksmith has a plugin for, by their own marks.
export function Agents() {
  return (
    <div className="agents">
      <p className="agents-label">Plugins for</p>
      <ul>
        {AGENTS.map((a) => (
          <li key={a.name} title={a.name}>
            <AgentLogo name={a.name} label />
          </li>
        ))}
      </ul>
    </div>
  );
}
