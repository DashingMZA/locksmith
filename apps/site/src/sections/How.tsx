import { RelayPath } from "@locksmith-hq/ui/relay-path";
import { ScopeChip } from "@locksmith-hq/ui/scope-chip";
import { STEPS, WAYS } from "../content";
import { Section } from "./Section";

export function How() {
  return (
    <Section
      id="how"
      wide
      title="The agent asks. Locksmith acts."
      lead="Delegation instead of handover. The key never enters the agent's process, so there is nothing in its context, files or transcript to leak."
    >
      <div className="site-relay">
        <RelayPath />
      </div>
      <div className="site-how-grid">
        <ol className="site-steps">
          {STEPS.map((step, i) => (
            <li key={i}>
              <span aria-hidden="true">{i + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        <dl className="site-ways">
          {WAYS.map((way) => (
            <div key={way.name}>
              <dt>
                {way.name}
                <span className="site-scopes">
                  {way.scopes.map((s) => (
                    <ScopeChip key={s}>{s}</ScopeChip>
                  ))}
                </span>
              </dt>
              <dd>{way.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}
