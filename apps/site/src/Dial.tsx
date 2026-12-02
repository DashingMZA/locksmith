// The hero's one picture: the Locksmith mark as the face of a combination dial. On load the numbered ring spins
// to rest and the bolts throw home (locked). The ring then turns with the page as it scrolls. Pointing at the
// dial, or joining the waiting list, draws the bolts back.
import { useEffect, useState } from "react";
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { Mark } from "@locksmith-hq/ui/mark";

const C = 300;
const at = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};
const TICKS = Array.from({ length: 100 }, (_, i) => i);

export function Dial({ unlocked, className }: { unlocked: boolean; className?: string }) {
  const still = useReducedMotion();
  const [settled, setSettled] = useState(Boolean(still));
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 900);
    return () => clearTimeout(t);
  }, []);
  const { scrollY } = useScroll();
  const turn = useSpring(useTransform(scrollY, [0, 2400], [0, -120]), { stiffness: 60, damping: 20 });
  return (
    <div
      className={`site-dial ${className ?? ""}`}
      aria-hidden="true"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
    >
      <motion.div
        className="site-dial-ring"
        initial={still ? false : { rotate: 150, opacity: 0 }}
        animate={{ rotate: 0, opacity: 1 }}
        transition={{ duration: 1.8, ease: [0.16, 1, 0.3, 1] }}
      >
        <motion.svg viewBox="0 0 600 600" style={{ rotate: still ? 0 : turn }}>
          {TICKS.map((i) => {
            const long = i % 10 === 0,
              mid = i % 5 === 0;
            const [x1, y1] = at(292, i * 3.6);
            const [x2, y2] = at(long ? 268 : mid ? 276 : 282, i * 3.6);
            return (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} data-long={long || undefined} className="site-dial-tick" />
            );
          })}
          {TICKS.filter((i) => i % 10 === 0).map((i) => {
            const [x, y] = at(246, i * 3.6);
            return (
              <text
                key={i}
                x={x}
                y={y}
                className="site-dial-num"
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(${i * 3.6} ${x} ${y})`}
              >
                {i}
              </text>
            );
          })}
        </motion.svg>
      </motion.div>
      {/* the fixed index the numbers pass under */}
      <svg viewBox="0 0 600 600" className="site-dial-face">
        <path d="M300 2l9 16h-18z" className="site-dial-index" />
        <circle cx={C} cy={C} r="218" className="site-dial-plate" />
      </svg>
      <Mark size={320} open={!settled || held || unlocked} className="site-dial-mark" />
    </div>
  );
}
