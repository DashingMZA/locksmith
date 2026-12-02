import { useState } from "react";
import { Link } from "@locksmith-hq/ui/link";
import { Mark } from "@locksmith-hq/ui/mark";
import { CLOSE, REPO } from "../content";
import { Waitlist } from "../Waitlist";
import type { WaitlistProps } from "../Waitlist";

const PAGES = [
  ["Products", "/products/"],
  ["Pricing", "/pricing/"],
] as const;

const LINKS = [
  ["GitHub", REPO],
  ["Licence", `${REPO}/blob/main/LICENSING.md`],
  ["Security policy", `${REPO}/blob/main/SECURITY.md`],
] as const;

// The close and the footer, one screen on the inverse ground: the promise set large beside the vault mark, the
// action once more, then the links.
export function Closing(props: Pick<WaitlistProps, "joined" | "onJoined">) {
  const [held, setHeld] = useState(false);
  return (
    <footer className="closing" id="join" aria-labelledby="join-h">
      <div className="wrap">
        <div className="close">
          <div className="close-top">
            <h2 id="join-h" className="close-title">
              {CLOSE.title}
            </h2>
            {/* The vault: it turns and draws its bolts under the pointer, and stays open once the visitor has joined. */}
            <Mark
              className="close-mark"
              open={Boolean(props.joined) || held}
              onPointerEnter={() => setHeld(true)}
              onPointerLeave={() => setHeld(false)}
              aria-hidden="true"
            />
          </div>
          <div className="cols">
            <p className="close-text">{CLOSE.lead}</p>
            <div className="close-action">
              <Waitlist {...props} inverse />
            </div>
          </div>
        </div>
        <div className="foot">
          <p>© 2026 Locksmith. Pre-release software.</p>
          <ul>
            {PAGES.map(([label, href]) => (
              <li key={label}>
                <Link href={href} className="text-current">
                  {label}
                </Link>
              </li>
            ))}
            {LINKS.map(([label, href]) => (
              <li key={label}>
                <Link href={href} external className="text-current">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
