import { Button } from "@locksmith-hq/ui/button";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { AppearanceToggle } from "../appearance";

const NAV = [
  ["How it works", "#how"],
  ["What is in it", "#product"],
  ["Security", "#security"],
  ["Open source", "#open"],
  ["Progress", "#progress"],
] as const;

export function Header() {
  return (
    <header className="site-header">
      <div className="site-wrap site-header-row">
        <a href="#top" aria-label="Locksmith, back to the top" className="site-logo">
          <Wordmark mark="left" size={16} />
        </a>
        <nav aria-label="Sections" className="site-nav">
          {NAV.map(([label, href]) => (
            <Button key={href} variant="ghost" size="sm" asChild>
              <a href={href}>{label}</a>
            </Button>
          ))}
        </nav>
        <div className="site-header-end">
          <div className="site-appearance">
            <AppearanceToggle />
          </div>
          <Button size="sm" asChild>
            <a href="#join">Join the waiting list</a>
          </Button>
        </div>
      </div>
    </header>
  );
}
