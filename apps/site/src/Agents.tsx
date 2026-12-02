import type { CSSProperties } from "react";
import { AGENTS } from "./content";

// The coding agents Locksmith has a plugin for, by their own marks. A one-colour mark is drawn as a mask in the
// text colour, so it reads on the light and the dark ground; a colour mark keeps its owner's colours.
export function Agents() {
  return (
    <div className="agents">
      <p className="agents-label">Plugins for</p>
      <ul>
        {AGENTS.map((a) => {
          const src = `/agents/${a.logo}.svg`;
          return (
            <li key={a.name} title={a.name}>
              {"ink" in a ? (
                <span
                  className="agent-ink"
                  role="img"
                  aria-label={a.name}
                  style={{ "--src": `url(${src})` } as CSSProperties}
                />
              ) : (
                <img src={src} alt={a.name} width={24} height={24} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
