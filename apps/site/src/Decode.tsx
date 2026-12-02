import { useEffect, useState } from "react";

const GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789+/=";

/**
 * Text that resolves out of ciphertext, left to right, once `run` turns true. Characters that are not letters
 * or digits (spaces, punctuation, the bullets of a masked key) stand from the start, so the line keeps its shape.
 * Without `run` it shows the text as it is: under reduced motion, and before the moment plays.
 */
export function Decode({ text, run, ms = 700 }: { text: string; run: boolean; ms?: number }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (!run) return setShown(text);
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const done = Math.min(1, (now - start) / ms);
      const fixed = Math.floor(done * text.length);
      setShown(
        [...text]
          .map((c, i) => (i < fixed || !/[a-z0-9]/i.test(c) ? c : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]))
          .join(""),
      );
      if (done < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [text, run, ms]);
  return <>{shown}</>;
}
