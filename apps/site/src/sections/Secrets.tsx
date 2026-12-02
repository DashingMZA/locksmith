import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Pill } from "@locksmith-hq/ui/pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { SECRETS } from "../content";

const ROWS = [
  ["STRIPE_SECRET_KEY", 4, "2 days ago"],
  ["DATABASE_URL", 2, "3 weeks ago"],
  ["GITHUB_DEPLOY_KEY", 7, "yesterday"],
  ["OPENAI_API_KEY", 1, "1 hour ago"],
  ["AWS_DEPLOY_ROLE", 3, "5 days ago"],
  ["SENTRY_DSN", 1, "2 months ago"],
] as const;

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const cipher = () => Array.from({ length: 16 }, () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join("");

// One sealed value. A press tries to read it: ciphertext runs through the cell for a moment, since that is all
// Locksmith holds, and the cell locks again.
function Sealed({ name }: { name: string }) {
  const still = useReducedMotion();
  const [text, setText] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const trying = text !== null;
  useEffect(() => {
    if (!trying) return;
    const run = still ? undefined : setInterval(() => setText(cipher()), 70);
    const end = setTimeout(() => {
      setText(null);
      setTried(true);
    }, 1100);
    return () => {
      clearInterval(run);
      clearTimeout(end);
    };
  }, [trying, still]);
  return (
    <button
      type="button"
      className="sealed"
      data-trying={trying || undefined}
      data-tried={tried || undefined}
      aria-label={`Try to read ${name}`}
      onClick={() => {
        setTried(false);
        setText(cipher());
      }}
    >
      <Lock />
      <span aria-live="polite">{trying ? <code>{text}</code> : tried ? "Still sealed" : "Sealed"}</span>
    </button>
  );
}

// Secrets management: the console's list of one environment across the full width, with what is built in a row
// above it. The list shows names and versions; the values are sealed, here as in the product.
export function Secrets() {
  return (
    <section id="secrets" className="ground-surface" aria-labelledby="secrets-h">
      <div className="wrap">
        <div className="head">
          <h2 id="secrets-h">{SECRETS.title}</h2>
        </div>
        <dl className="points points-row">
          {SECRETS.items.map((x) => (
            <div key={x.name}>
              <dt>{x.name}</dt>
              <dd>{x.text}</dd>
            </div>
          ))}
        </dl>
        <div className="panel sheet" data-ui>
          <div className="sheet-head">
            <span>
              <code>payments-api</code> / <code>production</code>
            </span>
            <Pill>{ROWS.length} secrets</Pill>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Value</TableHead>
                <TableHead className="max-sm:hidden">Changed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ROWS.map(([name, version, changed]) => (
                <TableRow key={name}>
                  <TableCell>
                    <code>{name}</code>
                  </TableCell>
                  <TableCell>v{version}</TableCell>
                  <TableCell>
                    <Sealed name={name} />
                  </TableCell>
                  <TableCell className="max-sm:hidden">{changed}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="sheet-foot">
            {SECRETS.hint} {SECRETS.next}
          </div>
        </div>
      </div>
    </section>
  );
}
