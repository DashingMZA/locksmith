import { Link } from "@locksmith-hq/ui/link";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { CLOSE, REPO } from "../content";
import { Waitlist } from "../Waitlist";
import type { WaitlistProps } from "../Waitlist";

const LINKS = [
  ["GitHub", REPO],
  ["Licence", `${REPO}/blob/main/LICENSING.md`],
  ["Security policy", `${REPO}/blob/main/SECURITY.md`],
] as const;

// The close and the footer, one screen on the inverse ground: the action once more, the name set across the
// page, then the links.
export function Closing(props: Pick<WaitlistProps, "joined" | "onJoined">) {
  return (
    <footer className="closing" id="join" aria-labelledby="join-h">
      <div className="wrap">
        <div className="close">
          <div className="cols">
            <div className="close-text">
              <h2 id="join-h">{CLOSE.title}</h2>
              <p>{CLOSE.lead}</p>
            </div>
            <div className="close-action">
              <Waitlist {...props} inverse />
            </div>
          </div>
          <Wordmark variant="mono" aria-hidden="true" className="close-name" style={{ fontSize: undefined }} />
        </div>
        <div className="foot">
          <p>© 2026 Locksmith. Pre-release software.</p>
          <ul>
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
