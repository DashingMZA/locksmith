import type { CSSProperties } from "react";
import { ArrowUpRight } from "lucide-react";
import { QUANTUM } from "../content";

// A field of particles that flicker in and out, like states that are there and not there. Positions come from a
// fixed seed so the picture is the same on every load (and in the build).
const seeded = (n: number) => {
  let x = n * 9301 + 49297;
  return () => (x = (x * 9301 + 49297) % 233280) / 233280;
};
const rnd = seeded(7);
const DOTS = Array.from({ length: 72 }, () => ({ x: rnd() * 600, y: rnd() * 600, r: 0.8 + rnd() * 1.8, d: rnd() * 6 }));

// Three orbits around the lock, at 0, 60 and 120 degrees, each carrying a pair of particles on opposite sides:
// one post-quantum (brand), one classical (violet). Two locks on every key.
const ORBITS = [0, 60, 120];
const ORBIT = "M 80 300 A 220 84 0 1 1 520 300 A 220 84 0 1 1 80 300";

function Field() {
  return (
    <svg className="pq-field" viewBox="0 0 600 600" role="img" aria-label="A lock at the centre of three orbits">
      <defs>
        <radialGradient id="pq-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.55" />
          <stop offset="55%" stopColor="var(--brand)" stopOpacity="0.12" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </radialGradient>
        <filter id="pq-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g className="pq-dots">
        {DOTS.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r={d.r} style={{ "--d": `${d.d}s` } as CSSProperties} />
        ))}
      </g>
      <circle cx="300" cy="300" r="170" fill="url(#pq-core)" />
      <g className="pq-rings">
        <circle cx="300" cy="300" r="70" />
        <circle cx="300" cy="300" r="70" />
        <circle cx="300" cy="300" r="70" />
      </g>
      {ORBITS.map((a, i) => (
        <g key={a} transform={`rotate(${a} 300 300)`}>
          <path d={ORBIT} className="pq-orbit" />
          {[0, 1].map((k) => (
            <circle
              key={k}
              r={k ? 6 : 7}
              className={k ? "pq-electron pq-classical" : "pq-electron pq-quantum"}
              filter="url(#pq-glow)"
              style={{ "--t": `${7 + i * 1.6}s`, "--at": `${-(k * (7 + i * 1.6)) / 2 - i * 2}s` } as CSSProperties}
            />
          ))}
        </g>
      ))}
      <g className="pq-lock" transform="translate(300 300)">
        <circle r="54" />
        <path d="M -18 -6 V -18 A 18 18 0 0 1 18 -18 V -6" className="pq-shackle" />
        <rect x="-26" y="-6" width="52" height="40" rx="8" />
        <circle cy="10" r="6" className="pq-hole" />
        <rect x="-2.5" y="12" width="5" height="12" rx="2" className="pq-hole" />
      </g>
    </svg>
  );
}

// Post-quantum: the promise on the left with three short reasons, the lock in its orbits on the right.
export function Quantum() {
  return (
    <section id="quantum" className="ground-surface pq" aria-labelledby="quantum-h">
      <div className="wrap cols pq-cols">
        <div className="side pq-words">
          <p className="pq-kicker">
            {QUANTUM.algs.map((a) => (
              <code key={a}>{a}</code>
            ))}
          </p>
          <h2 id="quantum-h">{QUANTUM.title}</h2>
          <p className="pq-lead">{QUANTUM.lead}</p>
          <dl className="pq-points">
            {QUANTUM.points.map((x) => (
              <div key={x.name}>
                <dt>{x.name}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
          <p className="pq-why">
            {QUANTUM.why.text}{" "}
            {QUANTUM.why.links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                {l.name}
                <ArrowUpRight aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ))}
          </p>
        </div>
        <div className="main pq-stage">
          <Field />
        </div>
      </div>
    </section>
  );
}
