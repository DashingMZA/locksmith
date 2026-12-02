import { ArrowRight, Check, LockOpen } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Pill } from "@locksmith-hq/ui/pill";
import { ACTION, PRICING, REPO } from "../content";

const [FREE, PAID] = PRICING.plans;

// The plans side by side: Free with its price and what it holds, the paid plans with what they will add and no
// price until one is set, and beside them the four operations no plan can ever gate.
export function Pricing() {
  return (
    <section id="pricing" aria-labelledby="pricing-h">
      <div className="wrap">
        <div className="head">
          <h2 id="pricing-h">{PRICING.title}</h2>
        </div>
        <ul className="plans">
          {[FREE, PAID].map((p, i) => (
            <li key={p.name} className="panel plan" data-paid={i === 1 || undefined}>
              <div className="plan-head">
                <h3>{p.name}</h3>
                {i === 1 ? <Pill tone="warning">Planned</Pill> : <Pill tone="live">Available</Pill>}
              </div>
              <p className="plan-price">{p.price}</p>
              <p className="tier-text">{p.note}</p>
              <ul className="tier-items">
                {p.items.map((x) => (
                  <li key={x}>
                    <Check aria-hidden="true" />
                    <span>{x}</span>
                  </li>
                ))}
              </ul>
              <Button variant={i === 0 ? "default" : "outline"} size="lg" asChild className="btn plan-action">
                {i === 0 ? (
                  <a href={REPO} target="_blank" rel="noreferrer">
                    Get the code
                    <ArrowRight />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  <a href="#join">
                    {ACTION}
                    <ArrowRight />
                  </a>
                )}
              </Button>
            </li>
          ))}
          <li className="plan plan-never">
            <LockOpen aria-hidden="true" className="plan-never-icon" />
            <h3>{PRICING.never.name}</h3>
            <p className="tier-text">{PRICING.never.text}</p>
            <ul className="plan-ops">
              {PRICING.never.items.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </li>
        </ul>
      </div>
    </section>
  );
}
