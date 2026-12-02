import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Button } from "@locksmith-hq/ui/button";
import { Facts } from "@locksmith-hq/ui/facts";
import { RelayPath } from "@locksmith-hq/ui/relay-path";
import { ScopeChip } from "@locksmith-hq/ui/scope-chip";
import { WAYS } from "../content";

const PIN = "(min-width: 1024px) and (min-height: 720px)";
const N = WAYS.items.length;

// How an agent acts without the key, as one stage: the three ways in a row across the top, the relay drawn
// large across the page under them, and what the agent holds and where the key goes along its foot. On a
// desktop the section holds the screen for one extra screen of scroll: the bar over each way fills as the
// page moves through it, and the stage changes to the next way when a bar is full; scrolling back runs it
// back. Anywhere else, and from the keyboard, a way is chosen with a press.
export function Ways() {
  const root = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const [pinned, setPinned] = useState(false);
  // The scroll through the section, from 0 to N: the whole part is the way on stage, the rest its bar.
  const [pos, setPos] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(PIN);
    const read = () => setPinned(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);

  useEffect(() => {
    if (!pinned) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const box = root.current?.getBoundingClientRect();
      if (!box) return;
      const span = box.height - window.innerHeight;
      setPos(span > 0 ? Math.min(N - 0.0001, Math.max(0, (-box.top / span) * N)) : 0);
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

  const at = Math.floor(pos);
  const go = (i: number) => {
    const el = root.current;
    if (!pinned || !el) return setPos(i);
    // Pinned, the scroll decides the way: go to the start of that way's stretch, just past its bar's start.
    const span = el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: el.offsetTop + (span * (i + 0.05)) / N, behavior: still ? "auto" : "smooth" });
  };

  const way = WAYS.items[at]!;
  return (
    <section id="ways" ref={root} data-pinned={pinned || undefined} aria-labelledby="ways-h">
      <div className="wrap pin">
        <div className="head">
          <h2 id="ways-h">{WAYS.title}</h2>
          <p>{WAYS.lead}</p>
        </div>
        <ol className="ways-pick">
          {WAYS.items.map((w, i) => {
            // How full this way's bar is: full behind the way on stage, filling on it, empty ahead of it.
            const fill = pinned ? Math.min(1, Math.max(0, pos - i)) : i === at ? 1 : 0;
            return (
              <li key={w.name} data-on={i === at || undefined}>
                <button type="button" aria-pressed={i === at} onClick={() => go(i)}>
                  <span className="ways-bar" style={{ "--fill": fill } as CSSProperties} />
                  <strong>{w.name}</strong>
                  <span className="ways-text">{w.text}</span>
                  <span className="chips">
                    {w.scopes.map((s) => (
                      <ScopeChip key={s}>{s}</ScopeChip>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="panel ways-stage" data-ui>
          <RelayPath key={at} service={way.service} request={way.request} paused={paused} className="ways-path" />
          <div className="ways-foot">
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
