// The hero's picture: the Locksmith vault mark as the face of a combination dial, as large as the screen
// allows. The numbered ring turns slowly around it under a fixed index. Two pieces of the product stand at its
// corners, the agent's terminal and the ledger entry the call leaves, and change every 2.8 s (Git, an HTTP API,
// AWS); with each change the vault draws its bolts back and throws them home again. Pointing at the dial, or
// joining the waiting list, holds it open. The loop rests on a phone, under reduced motion, off screen and
// when paused.
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { useInView, useReducedMotion } from "motion/react";
import { Button } from "@locksmith-hq/ui/button";
import { Card, CardContent } from "@locksmith-hq/ui/card";
import { Mark } from "@locksmith-hq/ui/mark";
import { Timeline } from "@locksmith-hq/ui/timeline";
import { CALLS } from "./content";

const TICKS = Array.from({ length: 100 }, (_, i) => i);
const tick = (i: number) => (i % 10 === 0 ? "M0 -292V-266" : i % 5 === 0 ? "M0 -292V-276" : "M0 -292V-282");

export function Collage({ unlocked = false }: { unlocked?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const seen = useInView(root, { amount: 0.3 });
  const still = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [wide, setWide] = useState(false);
  const [at, setAt] = useState(0);
  const [used, setUsed] = useState(false);
  const [held, setHeld] = useState(false);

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

  // Each call uses a key inside the vault: the bolts draw back, then throw home. The first is the page opening.
  useEffect(() => {
    if (still) return;
    setUsed(true);
    const t = setTimeout(() => setUsed(false), 1100);
    return () => clearTimeout(t);
  }, [at, still]);

  return (
    <div className="collage ly-collage" ref={root} data-paused={paused || undefined}>
      <div
        className="collage-vault"
        aria-hidden="true"
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
      >
        <svg className="collage-dial" viewBox="-300 -300 600 600">
          {TICKS.map((i) => (
            <path key={i} d={tick(i)} data-long={i % 10 === 0 || undefined} transform={`rotate(${i * 3.6})`} />
          ))}
          {TICKS.filter((i) => i % 10 === 0).map((i) => (
            <text key={i} y="-244" textAnchor="middle" dominantBaseline="central" transform={`rotate(${i * 3.6})`}>
              {i}
            </text>
          ))}
        </svg>
        {/* The fixed index the numbers pass under, and the plate the mark sits on. */}
        <svg className="collage-face" viewBox="-300 -300 600 600">
          <path d="M0 -298l9 16h-18z" />
          <circle r="226" />
        </svg>
        <Mark size={320} open={used || held || unlocked} className="collage-mark" />
      </div>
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
