// The audit file export: every event of the workspace's ledger as JSON Lines, oldest first, with what proves it was
// not changed. Each event carries its own chain digest and the previous one; the header line carries the newest
// signed checkpoint. Lines hold what the API returns (ids, codes, hosts, numbers), never a secret value.
import type { AuditEvent, AuditStatus } from "@locksmith/control-plane-client";

/** The digest before the first event (`prev_digest` of seq 1). */
export const GENESIS = "0".repeat(64);

/** Where the chain first fails to link, or null when every event links to the one before it. */
export function chainBreak(events: readonly AuditEvent[]): number | null {
  let prev: AuditEvent | undefined;
  for (const e of events) {
    const want = prev ? prev.digest : GENESIS;
    const seqOk = prev ? e.seq === prev.seq + 1 : e.seq === 1;
    if (!seqOk || e.prev_digest !== want) return e.seq;
    prev = e;
  }
  return null;
}

export interface AuditExport {
  /** The file name to save, e.g. `locksmith-audit-<org>-2026-12-03.jsonl`. */
  name: string;
  text: string;
  events: number;
  /** The first seq whose link to the previous event does not hold, or null. */
  broken: number | null;
}

/** Builds the export from all events (any order) and the chain status. */
export function buildAuditExport(
  orgId: string,
  events: readonly AuditEvent[],
  status: AuditStatus | null,
  now: Date,
): AuditExport {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  const broken = chainBreak(sorted);
  const head = {
    type: "locksmith.audit-export",
    version: 1,
    org_id: orgId,
    exported_at: now.toISOString(),
    events: sorted.length,
    head_seq: status?.head_seq ?? sorted.at(-1)?.seq ?? 0,
    latest_checkpoint: status?.latest_checkpoint ?? null,
    chain_links_ok: broken === null,
  };
  const lines = [head, ...sorted.map((e) => ({ type: "event", ...e }))].map((l) => JSON.stringify(l));
  return {
    name: `locksmith-audit-${orgId || "sample"}-${now.toISOString().slice(0, 10)}.jsonl`,
    text: `${lines.join("\n")}\n`,
    events: sorted.length,
    broken,
  };
}

/** Saves text as a file through the browser's download. */
export function saveFile(name: string, text: string, type = "application/x-ndjson") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
