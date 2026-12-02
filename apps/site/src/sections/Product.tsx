import { Check, CircleDashed } from "lucide-react";
import { PARTS } from "../content";
import { Section } from "./Section";

export function Product() {
  return (
    <Section
      id="product"
      wide
      title="Three parts, and how far along each one is."
      lead="A line with a tick is in the open-source repository today. The rest says plainly whether it is in progress or only planned."
    >
      <div className="site-parts">
        {PARTS.map((part) => (
          <article key={part.name}>
            <h3>{part.name}</h3>
            <p>{part.text}</p>
            <ul aria-label="Built">
              {part.built.map((line) => (
                <li key={line} data-built>
                  <Check aria-hidden="true" />
                  <span>
                    {line}
                    <span className="sr-only"> (built)</span>
                  </span>
                </li>
              ))}
            </ul>
            <ul aria-label="Not built yet">
              {part.next.map((line) => (
                <li key={line.text}>
                  <CircleDashed aria-hidden="true" />
                  <span>
                    {line.text} <em>{line.stage}</em>
                  </span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Section>
  );
}
