import { ArrowRight } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Pill } from "@locksmith-hq/ui/pill";
import { OPEN, REPO } from "../content";

const TONE = { Done: "live", "In progress": "warning", Planned: undefined } as const;

// Open source and plans, beside where the build stands today.
export function Open() {
  return (
    <section id="open" aria-labelledby="open-h">
      <div className="wrap">
        <div className="head">
          <h2 id="open-h">{OPEN.title}</h2>
        </div>
        <div className="cols">
          <div className="side">
            <dl className="points">
              {OPEN.items.map((x) => (
                <div key={x.name}>
                  <dt>{x.name}</dt>
                  <dd>{x.text}</dd>
                </div>
              ))}
            </dl>
            <Button variant="outline" size="lg" asChild className="btn source">
              <a href={REPO} target="_blank" rel="noreferrer">
                {OPEN.source}
                <ArrowRight />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
          </div>
          <div className="main panel phases" data-ui>
            <ol>
              {OPEN.phases.map((p) => (
                <li key={p.name}>
                  <p>
                    <strong>{p.name}</strong>
                    <span>{p.text}</span>
                  </p>
                  <Pill tone={TONE[p.state]}>{p.state}</Pill>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
