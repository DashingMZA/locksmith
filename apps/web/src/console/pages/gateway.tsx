// Agent Gateway > Allowed hosts. Its state lives in ./gateway-data. Grants and Settings are ../Grants.tsx and
// ../GatewaySettings.tsx.
import { Badge } from "@locksmith-hq/ui/badge";
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Label } from "@locksmith-hq/ui/label";
import { Card } from "@locksmith-hq/ui/card";
import { Button } from "@locksmith-hq/ui/button";
import { Input } from "@locksmith-hq/ui/input";
import { Dropdown, Option } from "../../Dropdown";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { useState } from "react";
import {
  Crumbs,
  Empty,
  Head,
  Icon,
  ago,
  plural,
  secrets as seedSecrets,
  type PageProps,
  type Pages,
  SectionHead,
  warn,
} from "../kit";
import { lastCall, useHosts, useReqs, type Host } from "./gateway-data";
import { write } from "../live";
import "../settings.css";
import "./gateway.css";

const NAMES = [...new Set(seedSecrets.map((s) => s.name))].sort();
const HOST_RE = /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
type Say = PageProps["say"];

// Allowing a host for a secret adds the secret to an existing row rather than listing the host twice.
const withAllowed = (hs: Host[], host: string, name: string): Host[] =>
  hs.some((h) => h.host === host)
    ? hs.map((h) => (h.host === host && !h.names.includes(name) ? { ...h, names: [...h.names, name] } : h))
    : [...hs, { host, names: [name], week: 0 }];

function NotFound({ what, href, back }: { what: string; href: string; back: string }) {
  return (
    <section>
      <Crumbs trail={[[back, href], ["Not found"]]} />
      <Head title="Not found" sub={`There is no ${what} with that address. It may have been removed.`}>
        <Button asChild>
          <a href={href}>Back to {back.toLowerCase()}</a>
        </Button>
      </Head>
      <Empty icon="search">
        <b>Nothing here.</b> Check the address, or go back to the list.
      </Empty>
    </section>
  );
}

// ---------------------------------------------------------------- Hosts

function HostList({ say }: { say: Say }) {
  const [hosts, setHosts] = useHosts();
  const [reqs] = useReqs();
  const [adding, setAdding] = useState(false);
  const [bad, setBad] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const attempts = reqs
    .filter((r) => r.result === "Blocked" && !hosts.some((h) => h.host === r.host && h.names.includes(r.name)))
    .sort((a, b) => b.at - a.at);

  // The control plane has no endpoint that changes a binding yet: on real data these refuse rather than pretend.
  const allow = (host: string, name: string) =>
    write(
      (r) => r.unsupported("Allowing a host"),
      () => {
        setHosts((hs) => withAllowed(hs, host, name));
        say(`Allowed ${name} to go to ${host}`);
      },
      warn,
    );
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const host = String(f.get("host")).trim().toLowerCase();
    if (!HOST_RE.test(host)) return setBad(true);
    allow(host, String(f.get("name")));
    setAdding(false);
    setBad(false);
  };
  const remove = (h: Host) =>
    write(
      (r) => r.unsupported("Removing a host"),
      () => {
        setHosts((hs) => hs.filter((x) => x.host !== h.host));
        setRemoving(null);
        say(`Removed ${h.host}`);
      },
      warn,
    );

  return (
    <section>
      <Head
        title="Allowed hosts"
        sub="A secret is only ever added to a call to a host on this list. Anywhere else, the gateway refuses the call."
      >
        <Button type="button" onClick={() => setAdding(true)} disabled={adding}>
          <Icon name="plus" />
          Allow a host
        </Button>
      </Head>
      {adding && (
        <Card variant="panel" className="panel form mb-4">
          <form className="contents" onSubmit={submit} aria-label="Allow a host">
            <h2>Allow a host</h2>
            <div className="add grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-4">
              <Label className="field flex flex-col items-stretch gap-1.5 text-[13px] leading-5 font-semibold text-foreground [&_[data-slot=select-trigger]]:w-full">
                Host name
                <Input
                  name="host"
                  required
                  autoFocus
                  placeholder="api.example.com"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={bad}
                  onChange={() => setBad(false)}
                />
              </Label>
              <Label className="field flex flex-col items-stretch gap-1.5 text-[13px] leading-5 font-semibold text-foreground [&_[data-slot=select-trigger]]:w-full">
                Secret that may go there
                <Dropdown name="name">
                  {NAMES.map((n) => (
                    <Option key={n}>{n}</Option>
                  ))}
                </Dropdown>
              </Label>
              <Button type="submit">Allow host</Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  setAdding(false);
                  setBad(false);
                }}
              >
                Cancel
              </Button>
            </div>
            {bad && (
              <p className="gw-warn" role="alert">
                <Icon name="alert" />
                Enter a host name only, such as api.example.com. No https:// and no path.
              </p>
            )}
            <p className="hint">
              Only that secret goes to that host. Other secrets stay blocked there until you allow them too.
            </p>
          </form>
        </Card>
      )}
      {hosts.length === 0 ? (
        <Empty icon="http">
          <b>No hosts are allowed.</b> Agents can still run, but the gateway adds no secret to any call. Allow a host to
          start.
        </Empty>
      ) : (
        <div className="table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Host</TableHead>
                <TableHead>Secrets that may go there</TableHead>
                <TableHead>Last request</TableHead>
                <TableHead className="num">Last 7 days</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {hosts.flatMap((h) => [
                <TableRow key={h.host}>
                  <TableCell className="mono">
                    <a className="strong" href={`#/access/hosts/${encodeURIComponent(h.host)}`}>
                      {h.host}
                    </a>
                  </TableCell>
                  <TableCell>
                    <ul
                      className="mono m-0 flex list-none flex-nowrap overflow-hidden p-0 text-xs whitespace-nowrap text-(--chip-text) [&_li+li]:before:mx-[5px] [&_li+li]:before:text-muted-foreground [&_li+li]:before:content-['·']"
                      aria-label={`Secrets allowed at ${h.host}`}
                    >
                      {h.names.map((n) => (
                        <li key={n}>{n} </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {lastCall(reqs, h.host) === null ? "Never used" : ago(lastCall(reqs, h.host))}
                  </TableCell>
                  <TableCell className="num mono">{h.week.toLocaleString("en-US")}</TableCell>
                  <TableCell className="num">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-(--destructive-text)"
                      type="button"
                      aria-label={`Remove ${h.host}`}
                      onClick={() => (h.week > 0 ? setRemoving(h.host) : remove(h))}
                    >
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>,
                removing === h.host && (
                  <TableRow key={`${h.host}-x`} className="detail">
                    <TableCell colSpan={5}>
                      <Alert variant="destructive" style={{ margin: 0 }}>
                        <AlertDescription>
                          {plural(h.week, "call")} went to {h.host} in the last 7 days. After removal, the gateway
                          refuses them and agents see an error.
                          <Button variant="destructive" size="sm" type="button" onClick={() => remove(h)}>
                            Remove anyway
                          </Button>
                          <Button variant="ghost" size="sm" type="button" onClick={() => setRemoving(null)}>
                            Keep host
                          </Button>
                        </AlertDescription>
                      </Alert>
                    </TableCell>
                  </TableRow>
                ),
              ])}
            </TableBody>
          </Table>
        </div>
      )}

      <SectionHead top={28}>
        <h2>Recently blocked</h2>
        <span className="n">{plural(attempts.length, "attempt")}</span>
      </SectionHead>
      {attempts.length === 0 ? (
        <Empty icon="shield">
          <b>Nothing blocked lately.</b> When an agent tries to send a secret to a host that is not on the list, it
          shows up here.
        </Empty>
      ) : (
        <ul className="list m-0 list-none rounded-[14px] border border-border bg-card p-0 shadow-xs">
          {attempts.map((a) => (
            <li
              key={a.id}
              className="row grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3.5 px-4 py-3 not-first:border-t not-first:border-border"
            >
              <span className="grid size-8 place-items-center rounded-[9px] bg-muted text-[13px] text-muted-foreground">
                <Icon name="alert" />
              </span>
              <div>
                {a.host ? (
                  <a className="mono strong" href={`#/access/hosts/${encodeURIComponent(a.host)}`}>
                    {a.host}
                  </a>
                ) : (
                  // The ledger records a host only once it matched a binding, so a refused call's host is unknown.
                  <span className="strong">A host not on the list</span>
                )}{" "}
                <Badge variant="secondary" data-by="agent">
                  Blocked
                </Badge>
                <p>
                  <span className="mono">{a.agent}</span> tried to send <span className="mono">{a.name}</span> there{" "}
                  {ago(a.at)}. No credential left the gateway.
                </p>
              </div>
              <span className="meta">
                {a.host && (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    aria-label={`Allow ${a.name} at ${a.host}`}
                    onClick={() => allow(a.host, a.name)}
                  >
                    Allow this host
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HostDetail({ host, say }: { host: string; say: Say }) {
  const [hosts, setHosts] = useHosts();
  const [reqs] = useReqs();
  const [pick, setPick] = useState("");
  const h = hosts.find((x) => x.host === host);
  const mine = reqs.filter((r) => r.host === host).sort((a, b) => b.at - a.at);
  if (!h && mine.length === 0) return <NotFound what="host" href="#/access/hosts" back="Allowed hosts" />;

  const names = h?.names ?? [];
  const free = NAMES.filter((n) => !names.includes(n));
  const choice = free.includes(pick) ? pick : (free[0] ?? "");
  const first = mine.find((r) => r.result === "Blocked")?.name;
  const allow = (name: string) =>
    write(
      (r) => r.unsupported("Allowing a host"),
      () => {
        setHosts((hs) => withAllowed(hs, host, name));
        say(`Allowed ${name} to go to ${host}`);
      },
      warn,
    );
  const dropName = (name: string) =>
    write(
      (r) => r.unsupported("Removing a host"),
      () => {
        setHosts((hs) =>
          hs.flatMap((x) =>
            x.host !== host ? [x] : x.names.length > 1 ? [{ ...x, names: x.names.filter((n) => n !== name) }] : [],
          ),
        );
        say(names.length > 1 ? `${name} can no longer go to ${host}` : `Removed ${host}`);
      },
      warn,
    );

  return (
    <section>
      <Crumbs trail={[["Allowed hosts", "#/access/hosts"], [host]]} />
      <Head
        title={host}
        sub={
          h
            ? "The gateway adds the secrets below to calls to this host. Agents never see them."
            : "This host is not on the allowed list, so the gateway refuses every call to it."
        }
      >
        {!h && first && (
          <Button type="button" onClick={() => allow(first)}>
            <Icon name="unlock" />
            Allow {first} here
          </Button>
        )}
      </Head>
      <SectionHead>
        <h2>Secrets allowed here</h2>
        <span className="n">{names.length}</span>
      </SectionHead>
      {names.length === 0 ? (
        <Empty icon="lock">
          <b>No secret may go to this host.</b>{" "}
          {first ? `${first} was blocked here. Allow it with the button above.` : "Allow one below."}
        </Empty>
      ) : (
        <ul className="m-0 mb-2.5 p-0 list-none" aria-label={`Secrets allowed at ${host}`}>
          {names.map((n) => (
            <li key={n} className="flex min-h-[34px] items-center gap-2.5 border-t border-border first:border-t-0">
              <span className="mono strong">{n}</span>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto text-(--destructive-text)"
                type="button"
                aria-label={`Stop sending ${n} to ${host}`}
                onClick={() => dropName(n)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {h && free.length > 0 && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (choice) allow(choice);
          }}
        >
          <Dropdown aria-label="Secret to allow" value={choice} onChange={(e) => setPick(e)}>
            {free.map((n) => (
              <Option key={n}>{n}</Option>
            ))}
          </Dropdown>
          <Button variant="outline" size="sm" type="submit">
            <Icon name="plus" />
            Allow secret
          </Button>
        </form>
      )}

      <SectionHead top={28}>
        <h2>Recent requests</h2>
        <span className="n">{mine.length}</span>
      </SectionHead>
      {mine.length === 0 ? (
        <Empty icon="doc">
          <b>No requests yet.</b> Calls to this host appear here as they happen.
        </Empty>
      ) : (
        <div className="table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Agent</TableHead>
                <TableHead>Secret</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="text-muted-foreground">{ago(r.at)}</TableCell>
                  <TableCell className="mono">{r.agent}</TableCell>
                  <TableCell className="mono">{r.name}</TableCell>
                  <TableCell>
                    {r.result === "Allowed" ? (
                      <span className="gw-ok">Allowed</span>
                    ) : (
                      <span className="gw-bad">Blocked</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function Hosts({ sub, say }: PageProps) {
  return sub ? <HostDetail key={sub} host={decodeURIComponent(sub)} say={say} /> : <HostList say={say} />;
}

export const pages: Pages = { "access/hosts": Hosts };
