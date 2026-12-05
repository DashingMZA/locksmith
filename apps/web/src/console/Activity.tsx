// The Activity pages: the audit ledger with filters. Connected to the API, every filter runs on the server
// (`GET /v1/audit/events`), so a filter reaches the whole ledger and not only the page loaded. On sample data the same
// picks filter the sample events in the browser.
import { AGENT_TYPE } from "./agentName";
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { AuditFilter } from "@locksmith/control-plane-client";
import { Button } from "@locksmith-hq/ui/button";
import { EmptyState } from "@locksmith-hq/ui/empty-state";
import { FilterBar, type Filter, type FilterValue } from "@locksmith-hq/ui/filter-bar";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@locksmith-hq/ui/input-group";
import type { Agent, Event, Member, Secret } from "./data";
import * as seed from "./data";
import { Head, warn } from "./kit";
import { auditIds, isLive, refName, remote } from "./live";
import { personOf } from "./Sessions";
import { NOW } from "./time";

/** What a ledger code means, in words. A code missing here is shown as it is. */
const KIND_LABEL: Record<string, string> = {
  "relay.attempt": "Secret use started",
  "relay.outcome": "Secret used",
  "relay.denied": "Secret use refused",
  "credential.issued": "Short-lived credential issued",
  "mcp.call": "MCP tool called",
  "mcp.upstream_call": "Upstream MCP tool called",
  "mcp.upstream_outcome": "Upstream MCP tool answered",
  "secret.version_created": "Secret value saved",
  "grant.created": "Access granted",
  "grant.revoked": "Access revoked",
  "agent.created": "Agent created",
  "agent.deleted": "Agent deleted",
  "agent.rotated": "Agent credential rotated",
  "agent.blocked": "Agent blocked",
  "agent.unblocked": "Agent unblocked",
  "agent.refused": "Agent refused while paused",
  "agents.paused": "Agents paused",
  "agents.resumed": "Agents resumed",
  "session.revoked": "Session ended",
  "auth.sign_in": "Signed in",
  "auth.sign_out": "Signed out",
  "auth.verify_failed": "Sign-in refused",
  "member.invited": "Member invited",
  "member.role_changed": "Member role changed",
  "member.removed": "Member removed",
  "member.agents_blocked": "Member's agents blocked",
  "member.agents_unblocked": "Member's agents unblocked",
  "member.left": "Member left",
  "invite.accepted": "Invite accepted",
  "invite.revoked": "Invite cancelled",
  "org.created": "Workspace created",
  "org.renamed": "Workspace renamed",
  "org.deleted": "Workspace deleted",
  "binding.created": "Binding added",
  "binding.updated": "Binding changed",
  "binding.deleted": "Binding removed",
  "binding.pinned": "Binding set on first use",
  "workload.login": "Machine signed in",
};

/** The Event filter: a group of codes each. `relay.*` is every code under `relay.`. */
const EVENT_GROUPS: [label: string, kinds: string[]][] = [
  ["Secret use (gateway)", ["relay.*", "credential.*", "git.*", "aws.*", "db.*"]],
  ["MCP tool calls", ["mcp.*"]],
  ["Secret changes", ["secret.*"]],
  ["Grants", ["grant.*"]],
  ["Agents", ["agent.*", "agents.*"]],
  ["Sessions", ["session.*"]],
  ["Sign-ins", ["auth.*"]],
  ["Members and invites", ["member.*", "invite.*"]],
  ["Groups and roles", ["group.*", "project_role.*"]],
  ["Bindings", ["binding.*"]],
  ["Machines", ["workload.*"]],
  ["Workspace", ["org.*", "notification.*"]],
];

const OUTCOMES: [label: string, result: "ok" | "failed" | "pending"][] = [
  ["Allowed", "ok"],
  ["Refused or failed", "failed"],
  ["In progress", "pending"],
];
const ACTOR_TYPES: [label: string, type: "user" | "agent" | "service"][] = [
  ["Users", "user"],
  ["Agents", "agent"],
  ["Locksmith", "service"],
];
const AGENT_TYPES = AGENT_TYPE;
/** The When filter: a window ending now, in seconds. */
const WINDOWS: [label: string, secs: number][] = [
  ["Last hour", 3600],
  ["Last 24 hours", 86_400],
  ["Last 7 days", 7 * 86_400],
  ["Last 30 days", 30 * 86_400],
];

/** What the console knows to turn picked names into ledger ids. */
export interface Lookup {
  agents: Agent[];
  members: Member[];
  secrets: Secret[];
  agentIds: (name: string) => string[];
  memberIds: (email: string) => string[];
  projectIds: (name: string) => string[];
  envIds: (name: string, projects: readonly string[]) => string[];
}

/** What is picked: the filter bar's value, the search text, and the projects the page is limited to. */
export interface Picks {
  f: FilterValue;
  q: string;
  /** The projects in scope: one inside a project, the ones a person can open in Secret Management. Empty: all. */
  scope?: string[];
}

const typeOf = (a: Agent) => a.profile?.type ?? (a.icon === "s_claude" ? "person" : "service");
const clientOf = (a: Agent) => a.profile?.product || "Unknown";
const pick = (f: FilterValue, k: string) => f[k] ?? [];
const intersect = (a: Set<string> | null, b: Set<string>) => (a ? new Set([...a].filter((x) => b.has(x))) : b);

/**
 * The server filter for the picks, or `null` when nothing can match (two filters on who acted that share nobody).
 * Filters on who acted (person, agent, agent type, client) each name a set of actors, and an event's actor must be in
 * all of them; a person's set is the person and the agents they connected.
 */
export function auditFilterOf(p: Picks, l: Lookup, now = Date.now() / 1000): AuditFilter | null {
  const { f } = p;
  let actors: Set<string> | null = null;
  const agentRefs = (as: Agent[]) => as.flatMap((a) => l.agentIds(a.name).map((id) => `agent:${id}`));
  if (pick(f, "person").length)
    actors = intersect(
      actors,
      new Set(
        pick(f, "person").flatMap((email) => [
          ...l.memberIds(email).map((id) => `user:${id}`),
          ...agentRefs(l.agents.filter((a) => personOf(a) === email)),
        ]),
      ),
    );
  if (pick(f, "agent").length)
    actors = intersect(actors, new Set(agentRefs(l.agents.filter((a) => pick(f, "agent").includes(a.name)))));
  if (pick(f, "agentType").length)
    actors = intersect(
      actors,
      new Set(agentRefs(l.agents.filter((a) => pick(f, "agentType").includes(AGENT_TYPES[typeOf(a)])))),
    );
  if (pick(f, "client").length)
    actors = intersect(actors, new Set(agentRefs(l.agents.filter((a) => pick(f, "client").includes(clientOf(a))))));
  if (actors && actors.size === 0) return null;

  const scope = p.scope ?? [];
  const picked = pick(f, "project").filter((x) => !scope.length || scope.includes(x));
  if (pick(f, "project").length && !picked.length) return null;
  const projects = picked.length ? picked : scope;
  const projectIds = projects.flatMap(l.projectIds);
  if (projects.length && !projectIds.length) return null;
  const envIds = pick(f, "env").flatMap((e) => l.envIds(e, projects));
  if (pick(f, "env").length && !envIds.length) return null;
  const targets = pick(f, "secret").flatMap((name) =>
    l.secrets
      .filter((s) => s.name === name && (!projects.length || projects.includes(s.project)))
      .map((s) => `secret:${s.id}`),
  );
  if (pick(f, "secret").length && !targets.length) return null;
  const win = WINDOWS.find(([w]) => w === pick(f, "when")[0])?.[1];

  const out: AuditFilter = {};
  if (actors) out.actor = [...actors].sort();
  const kinds = EVENT_GROUPS.filter(([g]) => pick(f, "event").includes(g)).flatMap(([, k]) => k);
  if (kinds.length) out.kind = kinds;
  const types = ACTOR_TYPES.filter(([t]) => pick(f, "by").includes(t)).map(([, v]) => v);
  if (types.length) out.actor_type = types;
  const results = OUTCOMES.filter(([o]) => pick(f, "outcome").includes(o)).map(([, v]) => v);
  if (results.length) out.result = results;
  if (projectIds.length) out.project = projectIds;
  if (envIds.length) out.environment = envIds;
  if (targets.length) out.target = targets;
  if (win) out.from = new Date((now - win) * 1000).toISOString();
  const q = p.q.trim();
  if (q) out.q = q;
  return out;
}

// Sample events say what happened in words; these are the words of each group.
const SAMPLE_GROUP: Record<string, string> = {
  "Secret used": "Secret use (gateway)",
  Blocked: "Secret use (gateway)",
  "Redaction failed": "Secret use (gateway)",
  "Session started": "Sessions",
  "Session revoked": "Sessions",
  "Access granted": "Grants",
};

/** The same picks on a sample event (sample events carry names, not ids). */
export function matchesSample(e: Event, p: Picks, l: Pick<Lookup, "agents" | "members">, now = NOW): boolean {
  const { f } = p;
  const [proj, env, rest] = e.target.split("/");
  const agent = l.agents.find((a) => a.name === e.actor);
  const person = l.members.find((m) => m.email.split("@")[0] === e.actor);
  const has = (k: string, v: string | undefined) => !pick(f, k).length || (v !== undefined && pick(f, k).includes(v));
  const scope = p.scope ?? [];
  if (scope.length && !scope.includes(proj!)) return false;
  if (!has("project", proj) || !has("env", env)) return false;
  if (pick(f, "secret").length && !pick(f, "secret").some((s) => rest?.startsWith(s))) return false;
  if (!has("agent", agent?.name)) return false;
  if (pick(f, "person").length && !pick(f, "person").includes(person?.email ?? (agent ? personOf(agent) : "")))
    return false;
  if (!has("agentType", agent && AGENT_TYPES[typeOf(agent)])) return false;
  if (!has("client", agent && clientOf(agent))) return false;
  if (!has("by", person ? "Users" : agent ? "Agents" : "Locksmith")) return false;
  if (!has("event", SAMPLE_GROUP[e.label])) return false;
  const result = e.outcome === "ok" ? "Allowed" : e.outcome === "pending" ? "In progress" : "Refused or failed";
  if (!has("outcome", result)) return false;
  const win = WINDOWS.find(([w]) => w === pick(f, "when")[0])?.[1];
  if (win && e.at < now - win) return false;
  const q = p.q.trim().toLowerCase();
  return !q || [e.label, e.target, e.actor].join(" ").toLowerCase().includes(q);
}

const LOG_KIND = {
  allowed: { mk: "size-[7px] rounded-full bg-(--live) opacity-80", what: "font-medium", tgt: "text-muted-foreground" },
  pending: {
    mk: "size-[7px] rounded-full border-[1.5px] border-muted-foreground",
    what: "font-medium",
    tgt: "text-muted-foreground",
  },
  blocked: {
    mk: "size-2 rotate-45 rounded-[1px] border-[1.5px] border-(--warning)",
    what: "font-semibold text-(--warning-text)",
    tgt: "text-(--warning-text)",
  },
  revoked: {
    mk: "h-0.5 w-2 rounded-[1px] bg-(--destructive)",
    what: "font-medium text-(--destructive-text)",
    tgt: "text-muted-foreground",
  },
} as const;

const pad = (n: number) => String(n).padStart(2, "0");
/** The time of an event: the clock today, with the date before that. */
function when(ts: number) {
  const d = new Date(ts * 1000);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

/** The ledger rows, newest first, with the names the console knows in place of ids. */
const Log = ({ events, empty = "Nothing in the ledger yet." }: { events: Event[]; empty?: string }) =>
  events.length === 0 ? (
    <p className="m-0 border-t border-border px-2.5 py-3 text-muted-foreground">{empty}</p>
  ) : (
    <ol className="m-0 list-none p-0" aria-label="Activity">
      {events.map((e) => {
        const label = KIND_LABEL[e.label] ?? e.label;
        const kind =
          e.outcome === "pending"
            ? "pending"
            : e.outcome === "ok"
              ? /revoked|removed|deleted|blocked/i.test(label)
                ? "revoked"
                : "allowed"
              : "blocked";
        const k = LOG_KIND[kind];
        const target = [e.target && refName(e.target), e.host].filter(Boolean).join(" → ");
        return (
          <li
            key={e.seq}
            data-kind={kind}
            className="grid min-h-[34px] grid-cols-[92px_8px_190px_minmax(0,1fr)_minmax(0,190px)] items-center gap-x-3 border-t border-border px-2.5 text-[13px] last:border-b hover:bg-accent max-[1100px]:grid-cols-[92px_8px_170px_minmax(0,1fr)_minmax(0,150px)] max-[860px]:grid-cols-[92px_8px_minmax(0,1fr)]"
          >
            <time className="mono text-muted-foreground" dateTime={new Date(e.at * 1000).toISOString()}>
              {when(e.at)}
            </time>
            <span className={k.mk} aria-hidden="true" />
            <span className={`truncate ${k.what}`} title={e.label}>
              {label}
            </span>
            <span className={`mono min-w-0 truncate max-[860px]:hidden ${k.tgt}`} title={e.target}>
              {target}
            </span>
            <span
              className="min-w-0 truncate text-right text-[12.5px] text-muted-foreground max-[860px]:hidden"
              title={e.actor}
            >
              {refName(e.actor)}
            </span>
          </li>
        );
      })}
    </ol>
  );

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** The live lookup: the names on screen and the ids the control plane gave them. */
const lookup = (): Lookup => ({
  agents: seed.agents,
  members: seed.members.filter((m) => !m.invited),
  secrets: seed.secrets,
  agentIds: auditIds.agent,
  memberIds: auditIds.member,
  projectIds: auditIds.project,
  envIds: auditIds.env,
});

/**
 * The ledger with a search, filter chips and a time window. `scope` limits it to some projects (one inside a project);
 * the Project filter is then offered only when there is more than one to choose from.
 */
export function ActivityLog({ scope, session, start }: { scope?: string[]; session?: string; start?: FilterValue }) {
  const [f, setF] = useState<FilterValue>(start ?? {});
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // The search runs once typing stops for a moment, so each key press is not a request.
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const l = useMemo(lookup, []);
  const picks: Picks = { f, q, ...(scope ? { scope } : {}) };
  const live = isLive();
  const picked = live ? auditFilterOf(picks, l) : null;
  // From a session page: only that session's gateway events.
  const server = picked && session ? { ...picked, session: [session] } : picked;
  const key = JSON.stringify(server);

  const [rows, setRows] = useState<{ key: string; events: Event[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  useEffect(() => {
    if (!live) return;
    const n = ++asked.current;
    if (server === null) {
      setRows({ key, events: [], next: null });
      return;
    }
    setBusy(true);
    remote
      .auditPage(server, null)
      .then(
        (page) => {
          if (n === asked.current) setRows({ key, ...page });
        },
        (e: unknown) => warn(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => n === asked.current && setBusy(false));
    // `key` is the server filter: a new one is a new query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, key]);

  const older = () => {
    if (!rows?.next || !server) return;
    const at = rows;
    setBusy(true);
    remote
      .auditPage(server, at.next)
      .then(
        (page) =>
          setRows((r) => (r === at ? { key: at.key, events: [...at.events, ...page.events], next: page.next } : r)),
        (e: unknown) => warn(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => setBusy(false));
  };

  const projects = uniq(seed.projects.map((p) => p.id)).filter((p) => !scope?.length || scope.includes(p));
  const inScope = (s: Secret) => !scope?.length || scope.includes(s.project);
  const filters: Filter[] = [
    { key: "event", label: "Event", options: EVENT_GROUPS.map(([g]) => g) },
    { key: "outcome", label: "Outcome", options: OUTCOMES.map(([o]) => o) },
    { key: "by", label: "Actor", options: ACTOR_TYPES.map(([t]) => t) },
    { key: "person", label: "User", options: uniq(l.members.map((m) => m.email)) },
    { key: "agent", label: "Agent", options: uniq(l.agents.map((a) => a.name)) },
    { key: "agentType", label: "Agent type", options: [AGENT_TYPES.person, AGENT_TYPES.service] },
    { key: "client", label: "Client", options: uniq(l.agents.map(clientOf)) },
    ...(projects.length > 1 ? [{ key: "project", label: "Project", options: projects }] : []),
    { key: "env", label: "Environment", options: uniq(l.secrets.filter(inScope).map((s) => s.env)) },
    { key: "secret", label: "Secret", options: uniq(l.secrets.filter(inScope).map((s) => s.name)) },
    { key: "when", label: "When", options: WINDOWS.map(([w]) => w), single: true },
  ].filter((x) => x.options.length > 0);

  const events = live
    ? rows?.key === key
      ? rows.events
      : []
    : session
      ? []
      : seed.events.filter((e) => matchesSample(e, picks, l));
  const loading = live && (rows?.key !== key || (busy && !rows?.events.length));
  const filtered = Object.keys(f).length > 0 || q.trim() !== "";

  return (
    <>
      {session && (
        <p className="m-0 mb-3 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          Showing one session&apos;s actions.
          <a href={`#/access/sessions/${encodeURIComponent(session)}`}>Open the session</a>
          <a href="#/access/activity">Show all activity</a>
        </p>
      )}
      <FilterBar className="mb-4" filters={filters} defaultValue={f} onChange={setF}>
        <InputGroup className="h-8 w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search activity"
            placeholder="Agent, secret, user or host"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </InputGroup>
      </FilterBar>
      {loading ? (
        <p className="m-0 border-t border-border px-2.5 py-3 text-muted-foreground" role="status">
          Loading activity…
        </p>
      ) : events.length === 0 && filtered ? (
        <EmptyState kind="no-results" size="compact" title="No activity matches">
          Clear the filters or the search to see everything.
        </EmptyState>
      ) : (
        <Log events={events} />
      )}
      {live && rows?.key === key && rows.next && (
        <Button variant="outline" size="sm" type="button" className="mt-3" disabled={busy} onClick={older}>
          Load older
        </Button>
      )}
    </>
  );
}

/** The picks behind `#/access/activity/blocked`: every secret use the gateway refused (it was Allowed hosts' list). */
const BLOCKED: FilterValue = { event: ["Secret use (gateway)"], outcome: ["Refused or failed"] };

/** The workspace's Activity page in the Agent Gateway space. `blocked` opens it on the gateway's refused calls. */
export function Activity({ session, blocked }: { session?: string; blocked?: boolean }) {
  return (
    <section>
      <Head
        title="Activity"
        sub="What agents and users did in this workspace: gateway requests, sign-ins and changes. Filters search the whole ledger."
      />
      <ActivityLog
        key={`${session ?? ""}${blocked ? ":blocked" : ""}`}
        {...(session ? { session } : {})}
        {...(blocked ? { start: BLOCKED } : {})}
      />
    </section>
  );
}
