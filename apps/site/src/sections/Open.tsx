import { Link } from "@locksmith-hq/ui/link";
import { OPEN, REPO } from "../content";
import { Section } from "./Section";

export function Open() {
  return (
    <Section
      id="open"
      title="Open by design."
      lead={
        <>
          Read the code, run it yourself, and check every claim on this page against it.{" "}
          <Link href={REPO} external>
            The repository on GitHub
          </Link>
        </>
      }
    >
      <dl className="site-open">
        {OPEN.map((o) => (
          <div key={o.name}>
            <dt>{o.name}</dt>
            <dd>{o.text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
