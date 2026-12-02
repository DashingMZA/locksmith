// The hero's picture: one call through Locksmith as three pieces of the product (the agent's terminal, the
// session it runs under and the ledger entry it leaves). The set changes every 2.8 s (Git, an HTTP API, AWS)
// and nothing moves inside a set. It rests on a phone, under reduced motion, off screen and when paused.
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { useInView, useReducedMotion } from "motion/react";
import { Button } from "@locksmith-hq/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@locksmith-hq/ui/card";
import { Facts } from "@locksmith-hq/ui/facts";
import { LeaseTimer } from "@locksmith-hq/ui/lease-timer";
import { Pill } from "@locksmith-hq/ui/pill";
import { ScopeChip } from "@locksmith-hq/ui/scope-chip";
import { Timeline } from "@locksmith-hq/ui/timeline";
import { CALLS } from "./content";

const HOUR = 60 * 60 * 1000;

export function Collage() {
  const root = useRef<HTMLDivElement>(null);
  const seen = useInView(root, { amount: 0.3 });
  const still = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [wide, setWide] = useState(false);
  const [at, setAt] = useState(0);
  // The leases count down from the moment the page opened.
  const [start] = useState(() => Date.now());

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const read = () => setWide(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);

  const loops = wide && !still;
  const run = loops && seen && !paused;
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setAt((n) => (n + 1) % CALLS.length), 2800);
    return () => clearInterval(t);
  }, [run]);

  return (
    <div className="collage ly-collage" ref={root} data-paused={paused || undefined}>
      {/* The vault dial, turning slowly behind the pieces: a hundred ticks, as on the mark's ring. */}
      <svg className="collage-dial" viewBox="-200 -200 400 400" aria-hidden="true">
        {Array.from({ length: 100 }, (_, i) => (
          <path key={i} d={i % 10 ? "M0 -188V-180" : "M0 -192V-174"} transform={`rotate(${i * 3.6})`} />
        ))}
        <circle r="150" />
      </svg>
      {CALLS.map((c, i) => (
        <div key={c.scope} className="collage-set" data-on={i === at || undefined} inert={i !== at}>
          <div className="piece piece-term" data-ui>
            <p>
              <b>{c.agent}</b>
              <span>{c.session}</span>
            </p>
            <pre>
              <span className="typed" style={{ "--n": c.lines[0].length } as CSSProperties}>
                {c.lines[0]}
              </span>
              {"\n" + c.lines.slice(1).join("\n")}
            </pre>
          </div>
          <Card className="piece piece-session max-sm:hidden" data-ui>
            <CardHeader>
              <CardTitle>Session</CardTitle>
              <Pill tone="live">Live</Pill>
            </CardHeader>
            <CardContent>
              <Facts
                items={[
                  { label: "Scope", value: <ScopeChip>{c.scope}</ScopeChip> },
                  { label: "Key", value: <code>{c.keyName}</code> },
                  { label: "Reaches", value: <code>{c.reach}</code> },
                  {
                    label: "Expires",
                    value: <LeaseTimer expiresAt={start + c.minutes * 60 * 1000} total={HOUR} label="Session" />,
                  },
                ]}
              />
            </CardContent>
          </Card>
          <Card className="piece piece-ledger" data-ui>
            <CardContent>
              <Timeline items={[{ title: c.event, when: "now", by: "agent", children: c.detail }]} />
            </CardContent>
          </Card>
        </div>
      ))}
      {loops ? (
        <Button
          variant="outline"
          size="icon-sm"
          className="collage-pause"
          aria-label={paused ? "Play the pictures" : "Pause the pictures"}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </Button>
      ) : null}
    </div>
  );
}
