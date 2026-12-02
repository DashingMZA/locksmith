// The waiting list form, shown in the hero and again at the end. Both copies share one answer: join in one and
// the other shows the confirmation too.
import { useId, useState } from "react";
import { Button } from "@locksmith-hq/ui/button";
import { Input } from "@locksmith-hq/ui/input";
import { Label } from "@locksmith-hq/ui/label";
import { Mark } from "@locksmith-hq/ui/mark";
import { Spinner } from "@locksmith-hq/ui/spinner";
import { join, MESSAGES } from "./waitlist";

export function Waitlist({ joined, onJoined }: { joined: string | null; onJoined: (email: string) => void }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [trap, setTrap] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (joined)
    return (
      <div className="site-joined" role="status">
        <Mark small size={34} open />
        <p>
          <strong>You are on the waiting list.</strong>
          <span>We will email {joined} when Locksmith is ready to try, and for nothing else.</span>
        </p>
      </div>
    );

  return (
    <form
      className="site-waitlist"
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
      <Label htmlFor={`${id}-email`} className="sr-only">
        Email address
      </Label>
      <div className="site-waitlist-row">
        <Input
          id={`${id}-email`}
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
          className="h-11 min-w-0 grow text-base"
        />
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? <Spinner /> : null}
          Join the waiting list
        </Button>
      </div>
      {/* People never see or reach this field; a script that fills every input gives itself away. */}
      <input
        className="site-trap"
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
        className="site-waitlist-note"
        role={error ? "alert" : undefined}
        data-error={error ? true : undefined}
      >
        {error ?? "One email when Locksmith is ready to try. Nothing else."}
      </p>
    </form>
  );
}
