import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { AppearanceToggle } from "../appearance";
import { ACTION } from "../content";

// Sections of the home page, then the pages of their own. Every link starts at the root so it works from any page.
const LINKS = [
  ["Why", "/#why"],
  ["How agents act", "/#ways"],
  ["Platform", "/#platform"],
  ["Security", "/#security"],
  ["Open source", "/#open"],
  ["Products", "/products/"],
  ["Pricing", "/pricing/"],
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
        <a href="/" aria-label="Locksmith, home" className="nav-logo">
          <Wordmark mark="left" size={16} />
        </a>
        <nav aria-label="Sections" className="nav-links">
          {LINKS.map(([label, href]) => (
            <Button key={href} variant="ghost" size="sm" asChild>
              <a
                href={href}
                aria-current={
                  href === `/#${here}` ? "location" : href === window.location.pathname ? "page" : undefined
                }
              >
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
              href="#join"
              onClick={(e) => {
                // On the home page the form is in the first screen: go there and put the caret in its field.
                // Elsewhere the link goes to the form in the footer.
                if (!document.getElementById(FIELD)) return;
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
