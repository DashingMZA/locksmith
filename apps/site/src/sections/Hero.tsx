import { Pill } from "@locksmith-hq/ui/pill";
import { INTRO, TAGLINE } from "../content";
import { Dial } from "../Dial";
import { Waitlist } from "../Waitlist";

export function Hero({ joined, onJoined }: { joined: string | null; onJoined: (email: string) => void }) {
  return (
    <section id="top" className="site-hero" aria-labelledby="hero-title">
      <div className="site-wrap site-hero-grid">
        <div className="site-hero-copy">
          <Pill tone="warning">In the process of development</Pill>
          {/* Two weights, as in the wordmark: the promise heavy, the limit light. */}
          <h1 id="hero-title">
            <b>{TAGLINE[0]}</b> <span>{TAGLINE[1]}</span>
          </h1>
          <p className="site-hero-intro">{INTRO}</p>
          <Waitlist joined={joined} onJoined={onJoined} />
        </div>
        <Dial unlocked={Boolean(joined)} />
      </div>
    </section>
  );
}
