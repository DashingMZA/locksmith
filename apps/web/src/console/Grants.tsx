// Agent Gateway > Grants: which agent may use which secret through the gateway, across the workspace. One row per
// grant, with search, filters, a kebab per row and bulk changes for the rows ticked. Reads and changes the console's
// one copy of secrets (Console.tsx), so the agent panel and the Secrets pages agree at once.
import { AGENT_TYPE } from "./agentName";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { ActionBar } from "@locksmith-hq/ui/action-bar";
import { AgentLogo, agentLabel } from "@locksmith-hq/ui/agent-logo";
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import { DataTable, type DataTableRow } from "@locksmith-hq/ui/data-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@locksmith-hq/ui/dialog";
import { EmptyState } from "@locksmith-hq/ui/empty-state";
import { FilterBar, type FilterValue } from "@locksmith-hq/ui/filter-bar";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@locksmith-hq/ui/input-group";
import { Label } from "@locksmith-hq/ui/label";
import { RowActions } from "@locksmith-hq/ui/row-actions";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@locksmith-hq/ui/sheet";
import { Dropdown, Option } from "../Dropdown";
import { projects, type Agent, type Grant, type Secret } from "./data";
import { DAY, HOUR, Head, Icon, NOW, ago, inTime, plural, warn } from "./kit";
import { send } from "./live";
import { personOf } from "./Sessions";

/** How long a grant lasts, as offered when giving or changing one. */
const EXPIRY: [label: string, secs: number | null][] = [
  ["1 hour", HOUR],
  ["8 hours", 8 * HOUR],
  ["1 day", DAY],
  ["7 days", 7 * DAY],
  ["30 days", 30 * DAY],
  ["No expiry", null],
];
const DEFAULT_EXPIRY = 3; // 7 days

export interface GrantsDb {
  secrets: Secret[];
  agents: Agent[];
  paused: boolean;
  setSecrets: React.Dispatch<React.SetStateAction<Secret[]>>;
  say: (note: string) => void;
}

/** One grant with the secret it is on and what is known about its agent. */
interface Row {
  id: string;
  s: Secret;
  g: Grant;
  agent: Agent | undefined;
  person: string;
  type: (typeof AGENT_TYPE)[keyof typeof AGENT_TYPE];
  expiry: "No expiry" | "Ends within a day" | "Has an end date" | "Expired";
  access: "Relay" | "Delegated credentials";
}

const expiryOf = (e: number | null): Row["expiry"] =>
  e === null ? "No expiry" : e <= NOW ? "Expired" : e - NOW <= DAY ? "Ends within a day" : "Has an end date";
const ends = (e: number | null) => (e === null ? "No expiry" : e <= NOW ? "Expired" : inTime(e));
const where = (r: Row) => `${r.s.name} in ${r.s.project}/${r.s.env}`;
const agentHref = (name: string) => `#/access/agents/${encodeURIComponent(name)}`;

/** The agent the page opens filtered to: `#/access/grants/<agent>`, from an agent's side panel. */
function agentFromHash(): string | null {
  try {
    return decodeURIComponent(location.hash.split("/")[3] ?? "") || null;
  } catch {
    return null;
  }
}

export function Grants({ db }: { db: GrantsDb }) {
  const [q, setQ] = useState("");
  const [start] = useState((): FilterValue => {
    const a = agentFromHash();
    return a ? { agent: [a] } : {};
  });
  const [filters, setFilters] = useState<FilterValue>(start);
  const [picked, setPicked] = useState<string[]>([]);
  // The grants a dialog acts on: one row's from its menu, or every ticked one from the action bar.
  const [revoking, setRevoking] = useState<Row[]>([]);
  const [changing, setChanging] = useState<Row[]>([]);
  const [pick, setPick] = useState(DEFAULT_EXPIRY);
  const [giving, setGiving] = useState(false);

  const all = useMemo<Row[]>(
    () =>
      db.secrets.flatMap((s) =>
        s.grants.map((g): Row => {
          const agent = db.agents.find((a) => a.name === g.agent);
          return {
            id: `${s.id}|${g.agent}`,
            s,
            g,
            agent,
            person: personOf(agent),
            type: agent?.profile?.type === "person" ? AGENT_TYPE.person : "Service",
            expiry: expiryOf(g.expires),
            access: g.mode === "delegate" ? "Delegated credentials" : "Relay",
          };
        }),
      ),
    [db.secrets, db.agents],
  );
  const options = (f: (r: Row) => string) => [...new Set(all.map(f))].sort();
  const needle = q.trim().toLowerCase();
  const shown = all.filter((r) => {
    const ok = (k: string, v: string) => !filters[k]?.length || filters[k]!.includes(v);
    return (
      ok("person", r.person) &&
      ok("agent", r.g.agent) &&
      ok("type", r.type) &&
      ok("project", r.s.project) &&
      ok("env", r.s.env) &&
      ok("secret", r.s.name) &&
      ok("expiry", r.expiry) &&
      ok("access", r.access) &&
      (!needle ||
        [r.g.agent, agentLabel(r.g.agent).name, r.person, r.s.name, r.s.project, r.s.env]
          .join(" ")
          .toLowerCase()
          .includes(needle))
    );
  });
  const byId = new Map(all.map((r) => [r.id, r]));
  const ticked = picked.flatMap((id) => byId.get(id) ?? []);

  /** Revoke these grants. Each one that the API refused stays, and the error says how many. */
  const revoke = async (rows: Row[]) => {
    const done = await Promise.allSettled(rows.map((r) => send((w) => w.revoke(r.s.id, r.g.agent))));
    const gone = new Set(rows.filter((_, i) => done[i]!.status === "fulfilled").map((r) => r.id));
    db.setSecrets((ss) => ss.map((s) => ({ ...s, grants: s.grants.filter((g) => !gone.has(`${s.id}|${g.agent}`)) })));
    setPicked((p) => p.filter((id) => !gone.has(id)));
    if (gone.size)
      db.say(
        rows.length === 1
          ? `Revoked ${rows[0]!.g.agent} on ${where(rows[0]!)}`
          : `Revoked ${plural(gone.size, "grant")}`,
      );
    if (gone.size < rows.length) throw new Error(`${plural(rows.length - gone.size, "grant")} could not be revoked`);
  };
  /** Give these grants a new end, counted from now. */
  const change = async (rows: Row[], secs: number | null) => {
    const expires = secs === null ? null : NOW + secs;
    const done = await Promise.allSettled(rows.map((r) => send((w) => w.regrant(r.s.id, r.g.agent, expires))));
    const moved = new Set(rows.filter((_, i) => done[i]!.status === "fulfilled").map((r) => r.id));
    db.setSecrets((ss) =>
      ss.map((s) => ({
        ...s,
        grants: s.grants.map((g) => (moved.has(`${s.id}|${g.agent}`) ? { ...g, expires, given: NOW } : g)),
      })),
    );
    const label = secs === null ? "until someone revokes it" : `for ${EXPIRY.find(([, v]) => v === secs)?.[0]}`;
    if (moved.size)
      db.say(
        rows.length === 1
          ? `${rows[0]!.g.agent} can use ${rows[0]!.s.name} ${label}`
          : `${plural(moved.size, "grant")} now last ${label}`,
      );
    if (moved.size < rows.length) throw new Error(`${plural(rows.length - moved.size, "grant")} could not be changed`);
  };

  const rows: DataTableRow[] = shown.map((r) => {
    const label = agentLabel(r.g.agent);
    const p = r.agent?.profile;
    return {
      id: r.id,
      agent: (
        <a href={agentHref(r.g.agent)} className="flex min-w-0 items-center gap-2.5 text-foreground no-underline">
          <AgentLogo
            logo={p?.logo ?? p?.product ?? (r.agent?.icon === "s_claude" ? "claude" : null)}
            name={r.g.agent}
            type={p?.type ?? "service"}
            size={28}
          />
          <span className="grid min-w-0 gap-0.5">
            <span className="truncate font-semibold" title={r.g.agent}>
              {label.name}
            </span>
            <span className="small truncate text-muted-foreground">{r.person}</span>
          </span>
        </a>
      ),
      secret: (
        <span className="grid min-w-0 gap-0.5">
          <a className="mono strong truncate" href={`#/secrets/${r.s.project}/secrets/${r.s.env}`} title={r.s.name}>
            {r.s.name}
          </a>
          <span className="small flex items-center gap-1.5 text-muted-foreground">
            {r.s.project} / {r.s.env}
            {projects.find((x) => x.id === r.s.project)?.prod.includes(r.s.env) && (
              <Badge className="tag-prod">Production</Badge>
            )}
          </span>
        </span>
      ),
      // A person's agent holds what its person may use now (GP-2); a service agent holds what it was given.
      access: (
        <span className="grid justify-items-start gap-0.5">
          <Badge variant="secondary">{r.access}</Badge>
          <span className="small text-muted-foreground">
            {r.agent?.profile?.type === "person" ? "From the person's access" : "Given"}
          </span>
        </span>
      ),
      given: <span className="text-muted-foreground">{r.g.given ? ago(r.g.given) : "Unknown"}</span>,
      expires: (
        <span
          className={
            r.expiry === "No expiry" || r.expiry === "Ends within a day" || r.expiry === "Expired"
              ? "text-(--warning-text)"
              : "text-muted-foreground"
          }
        >
          {ends(r.g.expires)}
        </span>
      ),
      actions: (
        <RowActions
          name={`${label.name} on ${where(r)}`}
          actions={[
            {
              label: "Change expiry",
              run: () => {
                setPick(DEFAULT_EXPIRY);
                setChanging([r]);
              },
            },
            { label: "Open agent", run: () => (location.hash = agentHref(r.g.agent)) },
            { label: "Open secret", run: () => (location.hash = `#/secrets/${r.s.project}/secrets/${r.s.env}`) },
            { label: "Revoke", run: () => setRevoking([r]), danger: true },
          ]}
        />
      ),
    };
  });
  const rowOf = (row: DataTableRow) => byId.get(row.id);

  return (
    <section>
      <Head
        title="Grants"
        sub="Which agent may use which secret through the gateway. A grant never lets the agent read the value."
      >
        <Button type="button" onClick={() => setGiving(true)} disabled={db.agents.length === 0}>
          <Icon name="plus" />
          Give access
        </Button>
      </Head>
      {db.paused && (
        <Alert className="mb-4">
          <AlertDescription>
            Agents are paused. Grants stay in place, but no agent can use them until you resume.{" "}
            <a href="#/access/settings">Open settings</a>
          </AlertDescription>
        </Alert>
      )}
      <FilterBar
        className="mb-4"
        defaultValue={start}
        onChange={(v) => {
          setFilters(v);
          setPicked([]);
        }}
        filters={[
          { key: "person", label: "Person", options: options((r) => r.person) },
          { key: "agent", label: "Agent", options: options((r) => r.g.agent) },
          { key: "type", label: "Agent type", options: [AGENT_TYPE.person, "Service"] },
          { key: "project", label: "Project", options: options((r) => r.s.project) },
          { key: "env", label: "Environment", options: options((r) => r.s.env) },
          { key: "secret", label: "Secret", options: options((r) => r.s.name) },
          { key: "expiry", label: "Expiry", options: ["No expiry", "Ends within a day", "Has an end date", "Expired"] },
          { key: "access", label: "Access", options: ["Relay", "Delegated credentials"] },
        ]}
      >
        <InputGroup className="h-8 w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search grants"
            placeholder="Agent, person, secret or project"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPicked([]);
            }}
          />
        </InputGroup>
      </FilterBar>
      <ActionBar count={ticked.length} noun="grants" onClear={() => setPicked([])} className="mb-3">
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={() => {
            setPick(DEFAULT_EXPIRY);
            setChanging(ticked);
          }}
        >
          Change expiry
        </Button>
        <Button variant="destructive" size="sm" type="button" onClick={() => setRevoking(ticked)}>
          Revoke
        </Button>
      </ActionBar>
      {all.length === 0 ? (
        <EmptyState
          kind="first-use"
          title="No agent has a grant yet"
          action={
            db.agents.length > 0 && (
              <Button type="button" onClick={() => setGiving(true)}>
                Give access
              </Button>
            )
          }
        >
          A user's agent can use what its user may use, through the user's projects. Give a service agent access to the
          secrets it needs here.
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <DataTable
            selectable
            selected={picked}
            onSelectionChange={setPicked}
            rowLabel={(row) => {
              const r = rowOf(row);
              return r ? `${agentLabel(r.g.agent).name} on ${where(r)}` : row.id;
            }}
            defaultSort={{ key: "expires", dir: "asc" }}
            columns={[
              { key: "agent", label: "Agent", sortable: true, sortBy: (row) => rowOf(row)?.g.agent },
              {
                key: "secret",
                label: "Secret",
                sortable: true,
                sortBy: (row) => {
                  const r = rowOf(row);
                  return r && `${r.s.project}/${r.s.env}/${r.s.name}`;
                },
              },
              { key: "access", label: "Access" },
              { key: "given", label: "Given", sortable: true, sortBy: (row) => rowOf(row)?.g.given ?? 0 },
              {
                key: "expires",
                label: "Expires",
                sortable: true,
                sortBy: (row) => rowOf(row)?.g.expires ?? Number.MAX_SAFE_INTEGER,
              },
              { key: "actions", label: "", num: true },
            ]}
            rows={rows}
            empty={
              <EmptyState kind="no-results" size="compact" title="No grant matches">
                Clear the filters or the search to see every grant.
              </EmptyState>
            }
          />
        </div>
      )}

      <ConfirmDialog
        danger
        open={revoking.length > 0}
        onClose={() => setRevoking([])}
        onConfirm={() => revoke(revoking).catch((e: Error) => warn(e.message))}
        title={
          revoking.length === 1
            ? `Revoke ${agentLabel(revoking[0]!.g.agent).name} on ${revoking[0]!.s.name}?`
            : `Revoke ${plural(revoking.length, "grant")}?`
        }
        confirmLabel="Revoke"
      >
        {revoking.length === 1
          ? `The agent can no longer use ${where(revoking[0]!)} through the gateway, from its next call. You can give it again later.`
          : "Each agent loses access to these secrets from its next call. You can give access again later."}
      </ConfirmDialog>

      <ChangeExpiry
        rows={changing}
        pick={pick}
        setPick={setPick}
        onClose={() => setChanging([])}
        onSave={(secs) => change(changing, secs)}
      />
      <GiveAccess open={giving} onClose={() => setGiving(false)} db={db} />
    </section>
  );
}

function ChangeExpiry({
  rows,
  pick,
  setPick,
  onClose,
  onSave,
}: {
  rows: Row[];
  pick: number;
  setPick: (i: number) => void;
  onClose: () => void;
  onSave: (secs: number | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const one = rows.length === 1 ? rows[0]! : null;
  return (
    <Dialog
      open={rows.length > 0}
      onOpenChange={(o) => {
        if (!o && !busy) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            onSave(EXPIRY[pick]?.[1] ?? null)
              .then(onClose, (err: Error) => setError(err.message))
              .finally(() => setBusy(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {one
                ? `Change expiry of ${agentLabel(one.g.agent).name} on ${one.s.name}`
                : `Change expiry of ${plural(rows.length, "grant")}`}
            </DialogTitle>
            <DialogDescription>
              {one ? `Now: ${ends(one.g.expires)}.` : "Every selected grant gets the same end."} The new end is counted
              from now.
            </DialogDescription>
          </DialogHeader>
          <Label className="grid gap-1.5">
            Lasts for
            <Dropdown value={pick} onChange={(v) => setPick(Number(v))} aria-label="Lasts for" className="w-full">
              {EXPIRY.map(([l], i) => (
                <Option key={l} value={i}>
                  {l}
                </Option>
              ))}
            </Dropdown>
          </Label>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Give an agent access to a secret: chiefly for service agents, whose grants are all they can use. */
function GiveAccess({ open, onClose, db }: { open: boolean; onClose: () => void; db: GrantsDb }) {
  const services = db.agents.filter((a) => a.profile?.type !== "person");
  const choices = services.length ? services : db.agents;
  const [agent, setAgent] = useState("");
  const [secret, setSecret] = useState("");
  const [expiry, setExpiry] = useState(DEFAULT_EXPIRY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = agent || choices[0]?.name || "";
  const free = db.secrets
    .filter((s) => !s.grants.some((g) => g.agent === who))
    .sort((x, y) => `${x.project}/${x.env}/${x.name}`.localeCompare(`${y.project}/${y.env}/${y.name}`));
  const chosen = free.find((s) => s.id === secret) ?? free[0];
  const close = () => {
    if (busy) return;
    setError(null);
    setSecret("");
    onClose();
  };
  const give = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen || !who) return;
    const secs = EXPIRY[expiry]?.[1] ?? null;
    const expires = secs === null ? null : NOW + secs;
    setBusy(true);
    setError(null);
    send((w) => w.grant(chosen.id, who, expires))
      .then(() => {
        db.setSecrets((ss) =>
          ss.map((s) =>
            s.id === chosen.id
              ? { ...s, grants: [...s.grants, { agent: who, expires, mode: "relay", given: NOW }] }
              : s,
          ),
        );
        db.say(`${agentLabel(who).name} can now use ${chosen.name} in ${chosen.project}/${chosen.env}`);
        setBusy(false);
        setSecret("");
        onClose();
      })
      .catch((err: Error) => {
        setBusy(false);
        setError(err.message);
      });
  };
  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent>
        <form className="flex h-full flex-col" onSubmit={give}>
          <SheetHeader>
            <SheetTitle>Give access</SheetTitle>
            <SheetDescription>
              The agent can ask the gateway to use the secret. It is never handed the value. A user's agent already has
              its user's access, so this is mostly for service agents.
            </SheetDescription>
          </SheetHeader>
          <div className="grid gap-4 px-4">
            <Label className="grid gap-1.5">
              Agent
              <Dropdown value={who} onChange={setAgent} aria-label="Agent" className="w-full">
                {choices.map((a) => (
                  <Option key={a.name} value={a.name}>
                    {agentLabel(a.name).name}
                  </Option>
                ))}
              </Dropdown>
            </Label>
            <Label className="grid gap-1.5">
              Secret
              <Dropdown
                value={chosen?.id ?? "none"}
                onChange={setSecret}
                aria-label="Secret"
                className="w-full"
                disabled={free.length === 0}
              >
                {free.length === 0 ? (
                  <Option value="none">No secret left to give</Option>
                ) : (
                  free.map((s) => (
                    <Option key={s.id} value={s.id}>
                      {`${s.project} / ${s.env} / ${s.name}`}
                    </Option>
                  ))
                )}
              </Dropdown>
            </Label>
            <Label className="grid gap-1.5">
              Lasts for
              <Dropdown value={expiry} onChange={(v) => setExpiry(Number(v))} aria-label="Lasts for" className="w-full">
                {EXPIRY.map(([l], i) => (
                  <Option key={l} value={i}>
                    {l}
                  </Option>
                ))}
              </Dropdown>
            </Label>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
          <SheetFooter>
            <Button type="submit" disabled={busy || !chosen || !who}>
              Give access
            </Button>
            <Button variant="outline" type="button" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
