import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@locksmith-hq/ui/accordion";
import { Button } from "@locksmith-hq/ui/button";
import { Facts } from "@locksmith-hq/ui/facts";
import { RelayPath } from "@locksmith-hq/ui/relay-path";
import { ScopeChip } from "@locksmith-hq/ui/scope-chip";
import { WAYS } from "../content";

const PIN = "(min-width: 1024px) and (min-height: 720px)";

// How an agent acts without the key, in three steps. On a desktop the section holds the screen for one extra
// screen of scroll while the steps open one at a time and the picture changes to each; scrolling back runs it
// back. Anywhere else, and from the keyboard, the steps open on a click.
export function Ways() {
  const root = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const [pinned, setPinned] = useState(false);
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(PIN);
    const read = () => setPinned(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);

  // The scroll through the section, from 0 to 1, read once a frame.
  useEffect(() => {
    if (!pinned) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const box = root.current?.getBoundingClientRect();
      if (!box) return;
      const span = box.height - window.innerHeight;
      const done = span > 0 ? Math.min(1, Math.max(0, -box.top / span)) : 0;
      setAt(Math.min(WAYS.items.length - 1, Math.floor(done * WAYS.items.length)));
    };
    const ask = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", ask);
      window.removeEventListener("resize", ask);
    };
  }, [pinned]);

  const go = (i: number) => {
    const el = root.current;
    if (!pinned || !el) return setAt(i);
    // Pinned, the scroll decides the step: go to the middle of that step's stretch.
    const span = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: el.offsetTop + (span * (i + 0.5)) / WAYS.items.length });
  };

  const way = WAYS.items[at]!;
  return (
    <section
      id="ways"
      ref={root}

      data-pinned={pinned || undefined}
      aria-labelledby="ways-h"
    >
      <div className="wrap pin">
        <div className="head">
          <h2 id="ways-h">{WAYS.title}</h2>
        </div>
        <div className="cols">
          <Accordion type="single" value={String(at)} onValueChange={(v) => v && go(Number(v))} className="side ways">
            {WAYS.items.map((w, i) => (
              <AccordionItem key={w.name} value={String(i)}>
                <AccordionTrigger className="py-4 text-xl font-medium">{w.name}</AccordionTrigger>
                <AccordionContent>
                  <p>{w.text}</p>
                  <p className="chips">
                    {w.scopes.map((s) => (
                      <ScopeChip key={s}>{s}</ScopeChip>
                    ))}
                  </p>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <div className="main panel ways-frame" data-ui>
            <RelayPath service={way.service} request={way.request} paused={paused} />
            <Facts
              items={[
                { label: "The agent holds", value: way.holds },
                { label: "The key", value: way.key },
              ]}
            />
            {still ? null : (
              <Button
                variant="outline"
                size="icon-sm"
                className="panel-pause"
                aria-label={paused ? "Play the picture" : "Pause the picture"}
                onClick={() => setPaused(!paused)}
              >
                {paused ? <Play /> : <Pause />}
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
