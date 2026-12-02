import { FileKey2, MessagesSquare, ScrollText, SquareTerminal } from "lucide-react";
import { LEAKS } from "../content";
import { Section } from "./Section";

const ICONS = [FileKey2, SquareTerminal, MessagesSquare, ScrollText];

export function Problem() {
  return (
    <Section
      id="problem"
      title="Every credential you hand an agent can leak."
      lead="Agents now write, ship and operate software, and every action needs a credential. Today that is a token pasted into a .env file. Secrets managers were built for people and servers, not for a process that reads everything it can reach and can be talked into printing it."
    >
      <ul className="site-leaks">
        {LEAKS.map((leak, i) => {
          const Icon = ICONS[i]!;
          return (
            <li key={leak.place}>
              <Icon aria-hidden="true" />
              <strong>{leak.place}</strong>
              <span>{leak.text}</span>
            </li>
          );
        })}
      </ul>
      <p className="site-aside">And the token stays valid until someone notices.</p>
    </Section>
  );
}
