import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import { useInView, useReducedMotion } from "motion/react";
import { Button } from "@locksmith-hq/ui/button";
import { Combination } from "@locksmith-hq/ui/combination";
import { LEAK } from "../content";
import { Decode } from "../Decode";

const SIDES = [LEAK.without, LEAK.with] as const;
const LINES = LEAK.without.lines.length;
const STEP = 300;

// The problem and the answer in one picture: the same Stripe call made twice, once with the key in the agent's
// environment and once through Locksmith, each ending with a count of the live key in the agent's transcripts.
// The moment: when the section comes into view the two terminals run in step, a line at a time, and the lit
// lines (the key, the count) resolve out of ciphertext. It plays once in about three seconds, "Run again"
// replays it, and under reduced motion both terminals stand complete.
export function Leak() {
  const root = useRef<HTMLDivElement>(null);
  const seen = useInView(root, { once: true, amount: 0.45 });
  const still = useReducedMotion();
  const [run, setRun] = useState(0);
  const [step, setStep] = useState<number>(LINES);

  useEffect(() => {
    if (still || (!seen && run === 0)) return;
    setStep(0);
    const t = window.setInterval(() => setStep((s) => (s >= LINES ? (window.clearInterval(t), s) : s + 1)), STEP);
    return () => window.clearInterval(t);
  }, [seen, run, still]);

  // Before the section is seen the lines wait hidden; they never hide when the moment cannot play.
  const waiting = !still && !seen;
  return (
    <section id="why" className="ground-surface" aria-labelledby="why-h">
      <div className="wrap">
        <div className="head">
          <h2 id="why-h">{LEAK.title}</h2>
        </div>
        <div className="leak" ref={root}>
          {SIDES.map((side, i) => {
            const safe = i === 1;
            return (
              <div key={side.name} className="leak-side" data-safe={safe || undefined}>
                <div className="leak-term" data-ui>
                  <p className="leak-term-head">
                    <span>{side.name}</span>
                    {safe && !still ? (
                      <Button variant="ghost" size="xs" onClick={() => setRun((r) => r + 1)} className="leak-replay">
                        <RotateCcw />
                        Run again
                      </Button>
                    ) : (
                      <span aria-hidden="true">agent shell</span>
                    )}
                  </p>
                  <p className="sr-only">{side.lines.join("\n")}</p>
                  <pre aria-hidden="true">
                    {side.lines.map((line, n) => {
                      const lit = (side.marks as readonly number[]).includes(n);
                      const shown = !waiting && n < step;
                      // The last line is the count, on the wheels of a combination lock: they roll to it.
                      const count = n === side.lines.length - 1;
                      return (
                        <span key={n} className="leak-line" data-hidden={!shown || undefined}>
                          <span data-key={lit || undefined}>
                            {count ? (
                              <Combination value={shown ? Number(line) : 0} digits={2} />
                            ) : lit ? (
                              <Decode text={line} run={shown && !still && step <= n + 3} />
                            ) : (
                              line || " "
                            )}
                          </span>
                          {step === n + 1 && step < LINES && !still && <span className="leak-caret" />}
                        </span>
                      );
                    })}
                  </pre>
                </div>
                <ul className="leak-facts">
                  {side.facts.map((f) => (
                    <li key={f}>
                      {safe ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
