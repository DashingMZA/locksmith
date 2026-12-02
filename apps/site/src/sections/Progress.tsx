import { Alert, AlertDescription, AlertTitle } from "@locksmith-hq/ui/alert";
import { Pill } from "@locksmith-hq/ui/pill";
import { TriangleAlert } from "lucide-react";
import { PHASES } from "../content";
import { Section } from "./Section";

export function Progress() {
  return (
    <Section
      id="progress"
      title="Where the work stands."
      lead="Locksmith is being built in the open, one thin slice at a time. This page will grow as the hosted service gets ready."
    >
      <ol className="site-phases">
        {PHASES.map((p) => (
          <li key={p.name} data-state={p.state}>
            <div>
              <h3>{p.name}</h3>
              <Pill tone={p.state === "Done" ? "live" : p.state === "In progress" ? "warning" : undefined}>
                {p.state}
              </Pill>
            </div>
            <p>{p.text}</p>
          </li>
        ))}
      </ol>
      <Alert className="site-warning">
        <TriangleAlert />
        <AlertTitle>Locksmith is pre-release software.</AlertTitle>
        <AlertDescription>Do not rely on it to protect production credentials yet.</AlertDescription>
      </Alert>
    </Section>
  );
}
