import { Fragment } from "react";
import type { CSSProperties } from "react";
import { Pill } from "@locksmith-hq/ui/pill";
import { Collage } from "../Collage";
import { HERO } from "../content";
import { Waitlist } from "../Waitlist";
import type { WaitlistProps } from "../Waitlist";
import { FIELD } from "./Nav";

const at = (i: number) => ({ "--i": i }) as CSSProperties;

// The first screen, alone: what Locksmith is on the left, the product at work in the middle, the one action on
// the right. On load the headline rises word by word, the rest follows, and the pictures settle; then it stands.
export function Hero(props: Pick<WaitlistProps, "joined" | "onJoined">) {
  return (
    <section className="hero" id="top" data-enter aria-labelledby="hero-h">
      <div className="wrap">
        <div className="hero-text hero-grid">
          <div className="hero-words">
            <Pill tone="warning" className="enter">
              {HERO.status}
            </Pill>
            <h1 id="hero-h" aria-label={HERO.title}>
              {HERO.title.split(" ").map((word, i) => (
                <Fragment key={i}>
                  <span className="word" aria-hidden="true">
                    <span style={at(i)}>{word}</span>
                  </span>{" "}
                </Fragment>
              ))}
            </h1>
            <p className="hero-lead enter" style={at(1)}>
              {HERO.lead}
            </p>
          </div>
          <div className="hero-action enter" style={at(2)}>
            <Waitlist {...props} field={FIELD} layout="stack" />
          </div>
          <Collage unlocked={Boolean(props.joined)} />
        </div>
      </div>
    </section>
  );
}
