// The waiting list form, shown in the hero and again at the close. Both copies share one answer: join in one and
// the other shows the confirmation too.
import { useId, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@locksmith-hq/ui/button";
import { Input } from "@locksmith-hq/ui/input";
import { Label } from "@locksmith-hq/ui/label";
import { Mark } from "@locksmith-hq/ui/mark";
import { Spinner } from "@locksmith-hq/ui/spinner";
import { ACTION, HERO } from "./content";
import { join, MESSAGES } from "./waitlist";

export interface WaitlistProps {
  joined: string | null;
  onJoined: (email: string) => void;
  /** The id of the email field, when something outside the form needs to focus it. */
  field?: string;
  /** `stack` puts the button under the field (the hero's narrow column); `row` puts them side by side. */
  layout?: "stack" | "row";
  /** The close stands on the inverse ground, where the filled button would vanish. */
  inverse?: boolean;
}

export function Waitlist({ joined, onJoined, field, layout = "row", inverse }: WaitlistProps) {
  const own = useId();
  const id = field ?? `${own}-email`;
  const [email, setEmail] = useState("");
  const [trap, setTrap] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (joined)
    return (
      <div className="joined" role="status">
        <Mark small size={34} open />
        <p>
          <strong>You are on the waiting list.</strong>
          <span>We will email {joined} when Locksmith opens, and for nothing else.</span>
        </p>
      </div>
    );

  return (
    <form
      className="waitlist"
      data-layout={layout}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        const result = await join(email, trap);
        setBusy(false);
        if (result === "joined") onJoined(email.trim());
        else setError(MESSAGES[result]);
      }}
    >
      <Label htmlFor={id}>Email address</Label>
      <div className="waitlist-row">
        <Input
          id={id}
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-note`}
          required
          className="h-12 min-w-0 grow text-base"
        />
        <Button type="submit" size="lg" variant={inverse ? "secondary" : "default"} disabled={busy} className="btn">
          {ACTION}
          {busy ? <Spinner /> : <ArrowRight />}
        </Button>
      </div>
      {/* People never see or reach this field; a script that fills every input gives itself away. */}
      <input
        className="waitlist-trap"
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={trap}
        onChange={(e) => setTrap(e.target.value)}
      />
      <p
        id={`${id}-note`}
        className="waitlist-note"
        role={error ? "alert" : "status"}
        data-error={error ? true : undefined}
      >
        {error ?? HERO.note}
      </p>
    </form>
  );
}
