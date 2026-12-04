import { useState } from "react";
import { Ban, ChevronDown } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@locksmith-hq/ui/alert";
import { Button } from "@locksmith-hq/ui/button";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@locksmith-hq/ui/dropdown-menu";

/** How long a block lasts: an hour, a day, or until someone unblocks the agent. */
export type BlockDuration = "1h" | "24h" | "indefinite";

const DURATIONS: [BlockDuration, string, string][] = [
  ["1h", "For 1 hour", "for an hour"],
  ["24h", "For 24 hours", "for 24 hours"],
  ["indefinite", "Until I unblock it", "until someone unblocks it"],
];

/** An agent's block as the API reports it: `until` is null for a block with no end. */
export type Block = { until: string | null } | null | undefined;

/** An agent's block: from its profile when connected, else the sample row's own. */
export const blockOf = (a: { block?: Block; profile?: { block: Block } | undefined } | undefined): Block =>
  a?.profile ? a.profile.block : a?.block;

/** When a block chosen now ends, for sample data (the API answers its own). */
export const endOf = (d: BlockDuration): string | null =>
  d === "indefinite" ? null : new Date(Date.now() + (d === "1h" ? 1 : 24) * 3_600_000).toISOString();

/** "until 22:50", "until Fri 22:50" or "until unblocked". */
export function blockedUntil(block: NonNullable<Block>): string {
  if (!block.until) return "until unblocked";
  const d = new Date(block.until);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = d.toDateString() === new Date().toDateString();
  return `until ${today ? "" : `${d.toLocaleDateString([], { weekday: "short" })} `}${time}`;
}

/**
 * Block one agent. Blocked, the gateway refuses its every call within 10 seconds, the tokens it already has included;
 * it stays connected and signed in, and resumes on its own when the block ends. A choice of how long, then a confirmation.
 * Nothing while the agent is blocked: the BlockedNotice beside it carries the way out.
 */
export function AgentBlockButton({
  name,
  block,
  onBlock,
  size = "sm",
}: {
  name: string;
  block: Block;
  onBlock: (d: BlockDuration) => void;
  size?: "sm" | "default";
}) {
  const [asking, setAsking] = useState<BlockDuration | null>(null);
  if (block) return null;
  const pick = DURATIONS.find(([d]) => d === asking);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size={size} type="button" className="text-(--destructive-text)">
            <Ban />
            Block agent
            <ChevronDown className="opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Block {name}</DropdownMenuLabel>
          {DURATIONS.map(([d, label]) => (
            <DropdownMenuItem key={d} onSelect={() => setAsking(d)}>
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        danger
        open={asking !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => (asking ? onBlock(asking) : undefined)}
        title={`Block ${name} ${pick?.[2] ?? ""}?`}
        confirmLabel="Block agent"
      >
        Within 10 seconds the gateway refuses every call it makes, with any token. It stays connected and signed in:
        each call answers that it is blocked, and it works again{" "}
        {asking === "indefinite"
          ? "as soon as someone unblocks it"
          : "on its own when the block ends, or when you unblock it"}
        , with nothing to reconnect.
      </ConfirmDialog>
    </>
  );
}

/** The notice on a blocked agent, with the way out. */
export function BlockedNotice({ block, onUnblock }: { block: NonNullable<Block>; onUnblock: () => void }) {
  return (
    <Alert variant="destructive">
      <Ban />
      <AlertTitle>Blocked {blockedUntil(block)}</AlertTitle>
      <AlertDescription>
        The gateway refuses every call this agent makes and tells it why. It stays connected and signed in.
      </AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" type="button" onClick={onUnblock}>
          Unblock
        </Button>
      </AlertAction>
    </Alert>
  );
}
