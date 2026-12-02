import { Link } from "@locksmith-hq/ui/link";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { REPO } from "../content";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-wrap site-footer-row">
        <Wordmark variant="plain" size={13} />
        <span>Open source under AGPL-3.0 and Apache-2.0.</span>
        <nav aria-label="Elsewhere">
          <Link href={REPO} external>
            GitHub
          </Link>
          <Link href={`${REPO}/blob/main/SECURITY.md`} external>
            Report a vulnerability
          </Link>
        </nav>
      </div>
    </footer>
  );
}
