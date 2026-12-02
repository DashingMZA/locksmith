import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { AppearanceToggle } from "../appearance";
import { ACTION } from "../content";

const LINKS = [
  ["Why", "why"],
  ["Sessions", "product"],
  ["How agents act", "ways"],
  ["Platform", "platform"],
  ["Security", "security"],
  ["Questions", "questions"],
  ["Open source", "open"],
] as const;

/** The email field of the hero's form: the page's one action leads to it. */
export const FIELD = "waitlist-email";

export function Nav() {
  // The section under the middle of the screen, so its link can be marked.
  const [here, setHere] = useState("");
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setHere(e.target.id);
      },
      { rootMargin: "-50% 0px -50% 0px" },
    );
    for (const el of document.querySelectorAll("main > section, footer")) seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <header className="nav">
      <div className="wrap nav-row">
        <a href="#top" aria-label="Locksmith, back to the top" className="nav-logo">
          <Wordmark mark="left" size={16} />
        </a>
        <nav aria-label="Sections" className="nav-links">
          {LINKS.map(([label, id]) => (
            <Button key={id} variant="ghost" size="sm" asChild>
              <a href={`#${id}`} aria-current={here === id ? "location" : undefined}>
                {label}
              </a>
            </Button>
          ))}
        </nav>
        <div className="nav-end">
          <div className="nav-appearance">
            <AppearanceToggle />
          </div>
          <Button size="sm" asChild className="btn max-[559px]:hidden">
            <a
              href="#top"
              onClick={(e) => {
                // The form is in the first screen: go there and put the caret in its field.
                e.preventDefault();
                window.scrollTo({ top: 0 });
                document.getElementById(FIELD)?.focus({ preventScroll: true });
              }}
            >
              {ACTION}
              <ArrowRight />
            </a>
          </Button>
        </div>
      </div>
    </header>
  );
}
