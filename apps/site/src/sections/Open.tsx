import { ArrowRight } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Pill } from "@locksmith-hq/ui/pill";
import { OPEN, REPO } from "../content";

const TONE = { Done: "live", "In progress": "warning", Planned: undefined } as const;

// Open source and plans in two columns, then where the build stands as one track across the page, from the
// first phase on the left to general availability on the right.
export function Open() {
  return (
    <section id="open" className="ground-surface" aria-labelledby="open-h">
      <div className="wrap">
        <div className="head">
          <h2 id="open-h">{OPEN.title}</h2>
          <p>{OPEN.lead}</p>
        </div>
        <div className="open-top">
          <dl className="points points-row">
            {OPEN.items.map((x) => (
              <div key={x.name}>
                <dt>{x.name}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
          <div className="open-actions">
            <Button variant="outline" size="lg" asChild className="btn">
              <a href={REPO} target="_blank" rel="noreferrer">
                {OPEN.source}
                <ArrowRight />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
            <Button variant="ghost" size="lg" asChild className="btn">
              <a href="/pricing/">
                See pricing
                <ArrowRight />
              </a>
            </Button>
          </div>
        </div>
        <ol className="track" aria-label="Where the build stands">
          {OPEN.phases.map((p) => (
            <li key={p.name} data-state={p.state}>
              <Pill tone={TONE[p.state]}>{p.state}</Pill>
              <strong>{p.name}</strong>
              <span>{p.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
