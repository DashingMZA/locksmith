// MCP: how AI tools connect to Locksmith, in three layers with very different risk. Sample data; nothing is served.
import { Tabs as KitTabs, TabsList, TabsTrigger } from "@locksmith-hq/ui/tabs";
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Label } from "@locksmith-hq/ui/label";
import { Card } from "@locksmith-hq/ui/card";
import { Button } from "@locksmith-hq/ui/button";
import { Dropdown, Option } from "../../Dropdown";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { Fragment, useState } from "react";
import { agents } from "../data";
import { Empty, Head, Icon, Switch, ago, plural, type PageProps, TabLoader, warn } from "../kit";
import { INTEGRATIONS, render, type Integration, type Rendered, type Server } from "@locksmith/integrations";
import { KIND_LABEL, useAgentAccess, useClients, useServers, useTools, type Layer, type Tool } from "./platform-store";
import { write } from "../live";
import "../settings.css";
import "./platform.css";

const HUB_URL = "https://mcp.locksmith.example/hub";
const AGENT_URL = "https://mcp.locksmith.example/agent";
const LAYERS: Layer[] = ["hub", "agent", "local"];
const NAME: Record<Layer, string> = { hub: "Hub MCP", agent: "Agent MCP", local: "Local MCP" };
const ADDRESS: Record<Layer, string> = { hub: HUB_URL, agent: AGENT_URL, local: "smith mcp" };
const LEDE: Record<Layer, string> = {
  hub: "Lets a person's AI assistant read and manage Locksmith with that person's own permissions. It never returns a secret value.",
  agent:
    "What a coding agent uses to do its job: use keys through the gateway, run commands through relays, ask for access. It never receives a stored secret value.",
  local:
    "The same agent tools on a developer's own machine, talking to the Locksmith desktop app. No cloud and no network address.",
};
const SIGNIN: Record<Layer, string> = {
  hub: "A person signs in with their Locksmith account in the browser the first time; the assistant then acts with that person's permissions and nothing more.",
  agent:
    "Each agent signs in with the token it was given when it was enrolled. The token names the agent, not a person.",
  local:
    "There is no network sign-in. The command is started on the developer's own machine and talks to the desktop app, which that person has already unlocked.",
};
const OFFING: Record<Layer, string> = {
  hub: "Every assistant using the Hub MCP is disconnected at once. People can still use the console.",
  agent:
    "Every agent loses its Locksmith tools at once. Jobs that reach keys through MCP fail until you turn it back on.",
  local:
    "Desktop apps in this organization refuse local MCP requests, and every developer's agent loses its Locksmith tools.",
};
const TABS: [string, string][] = [
  ["", "Overview"],
  ["hub", "Hub MCP"],
  ["agent", "Agent MCP"],
  ["local", "Local MCP"],
  ["clients", "Clients"],
];
const isLayer = (s: string | undefined): s is Layer => s === "hub" || s === "agent" || s === "local";

function Tabs({ at }: { at: string }) {
  const [clients] = useClients();
  return (
    <>
      <KitTabs value={at || "index"} className="mb-5">
        <TabsList variant="line" aria-label="MCP">
          {TABS.map(([k, label]) => (
            <TabsTrigger key={k} value={k || "index"} asChild>
              <a href={k ? `#/mcp/${k}` : "#/mcp"}>
                {label}
                {k === "clients" && <span className="n">{clients.length}</span>}
              </a>
            </TabsTrigger>
          ))}
        </TabsList>
      </KitTabs>
      <TabLoader />
    </>
  );
}

export function Mcp({ sub, say }: PageProps) {
  const at = sub && TABS.some(([k]) => k === sub) ? sub : "";
  return (
    <section>
      {at === "" && <Overview />}
      {isLayer(at) && <LayerTab key={at} layer={at} say={say} />}
      {at === "clients" && <Clients say={say} />}
    </section>
  );
}

/* ---------- Overview ---------- */

function Overview() {
  const [servers] = useServers();
  const [clients] = useClients();
  const [tools] = useTools();
  const onOf = (l: Layer) => {
    const ts = tools.filter((t) => t.layer === l);
    return `${ts.filter((t) => t.on).length} of ${ts.length} tools on`;
  };
  const rows: [string, (l: Layer) => React.ReactNode][] = [
    [
      "Who signs in",
      (l) =>
        ({
          hub: "A person, with their own Locksmith account",
          agent: "An enrolled agent, with the token it was given",
          local: "Nobody separately: the developer on their own machine",
        })[l],
    ],
    [
      "Address",
      (l) =>
        l === "local" ? (
          <>
            On the developer's machine: <code>smith mcp</code>
          </>
        ) : (
          <code className="pf-wrap">{ADDRESS[l]}</code>
        ),
    ],
    ["Clients connected", (l) => plural(clients.filter((c) => c.layer === l).length, "client")],
    [
      "Status",
      (l) => (
        <>
          <span className="pf-st" data-s={servers[l] ? "connected" : "off"}>
            {servers[l] ? "On" : "Off"}
          </span>{" "}
          · {onOf(l)} · <a href={`#/mcp/${l}`}>Manage</a>
        </>
      ),
    ],
  ];
  return (
    <>
      <Head
        title="MCP"
        sub="MCP (the Model Context Protocol) is the standard way an AI tool asks another program to do things; here it is how assistants and agents talk to Locksmith."
      />
      <Tabs at="" />
      <div className="table-wrap pf-scroll">
        <Table className="pf-compare">
          <TableHeader>
            <TableRow>
              <TableHead>
                <span className="sr-only">Question</span>
              </TableHead>
              {LAYERS.map((l) => (
                <TableHead key={l} scope="col">
                  <a href={`#/mcp/${l}`}>{NAME[l]}</a>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(([q, f]) => (
              <TableRow key={q}>
                <TableHead scope="row">{q}</TableHead>
                {LAYERS.map((l) => (
                  <TableCell key={l}>{f(l)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="hint">
        Use the Hub MCP for your own assistant to ask about Locksmith, the Agent MCP for coding agents doing a job, and
        the Local MCP when one developer works on a laptop without the cloud.
      </p>
      <Card variant="panel" className="panel pf-rule block">
        <h2>
          <Icon name="shield" /> An agent never receives a stored secret value
        </h2>
        <p>
          Through the Agent MCP and the Local MCP, an agent gets the <b>result</b> of using a key, such as an API
          response or a command's output, and never the key itself. The one exception is{" "}
          <b>issue a short-lived credential</b>: a dynamic secret that lives minutes and works for one job. It is one
          switch on the Agent MCP and the Local MCP, off by default. See <a href="#/mcp/agent">Agent MCP</a>.
        </p>
      </Card>
    </>
  );
}

/* ---------- One layer ---------- */

function LayerTab({ layer, say }: { layer: Layer; say: PageProps["say"] }) {
  const [servers, setServers] = useServers();
  const [tools, setTools] = useTools();
  const [clients, setClients] = useClients();
  const [ask, setAsk] = useState<string | null>(null);
  const [offAsk, setOffAsk] = useState(false);
  const mine = tools.filter((t) => t.layer === layer);
  const live = clients.filter((c) => c.layer === layer).length;
  const on = servers[layer];
  const setTool = (id: string, v: boolean) =>
    write(
      (r) => r.setTool(id, v),
      () => setTools((ts) => ts.map((t) => (t.id === id ? { ...t, on: v } : t))),
      warn,
    );
  const flip = (t: Tool, v: boolean) => {
    if (v && (t.kind === "change" || t.kind === "credential")) setAsk(t.id);
    else {
      setTool(t.id, v);
      setAsk(null);
    }
  };
  const turnOff = () =>
    write(
      (r) => r.unsupported("Turning a whole MCP layer off"),
      () => {
        setServers((s) => ({ ...s, [layer]: false }));
        setClients((cs) => cs.filter((c) => c.layer !== layer));
        setOffAsk(false);
        say(`${NAME[layer]} is off`);
      },
      warn,
    );
  return (
    <>
      <Head title={NAME[layer]} sub={LEDE[layer]} />
      <Tabs at={layer} />

      <Card variant="panel" className="panel pf-block block">
        <h2>Server</h2>
        <div className="set-row">
          <div>
            <b>{layer === "local" ? "Command" : "Address"}</b>
            <p className="pf-wrap">
              <code>{ADDRESS[layer]}</code>
              {layer === "local"
                ? " starts on the developer's machine and talks to the desktop app."
                : " Clients connect here over HTTPS."}
            </p>
          </div>
        </div>
        <div className="set-row">
          <div>
            <b>How sign-in works</b>
            <p>{SIGNIN[layer]}</p>
          </div>
        </div>
        <div className="set-row">
          <div>
            <b>
              {NAME[layer]} is {on ? "on" : "off"}
            </b>
            <p>
              {on
                ? `Turning it off: ${OFFING[layer]}`
                : "Nothing can connect. Tool settings below are kept. Clients have to connect again after you turn it on."}
            </p>
          </div>
          <div className="set-ctl min-w-0 flex-[0_1_auto] text-right">
            <Switch
              label={`${NAME[layer]} server`}
              checked={on}
              onChange={(v) => (v ? setServers((s) => ({ ...s, [layer]: true })) : setOffAsk(true))}
            />
          </div>
        </div>
        {offAsk && (
          <Alert variant="destructive">
            <AlertDescription>
              This disconnects {plural(live, "client")} now. {OFFING[layer]}
              <Button variant="destructive" size="sm" type="button" onClick={turnOff}>
                Turn off {NAME[layer]}
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => setOffAsk(false)}>
                Keep it on
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </Card>

      <h2 className="pf-h">
        Tools{" "}
        <span className="n">
          {mine.filter((t) => t.on).length} of {mine.length} on
        </span>
      </h2>
      {layer !== "hub" && (
        <p className="pf-lead">
          Every tool here uses a key on the agent's behalf; none returns a stored value. <b>{KIND_LABEL.act}</b> means
          the gateway uses the key for the agent, and only where a grant and a policy allow it.{" "}
          <b>{KIND_LABEL.credential}</b> is the only kind that puts a credential in the agent's hands.
        </p>
      )}
      {layer === "hub" && (
        <p className="pf-lead">
          These run with the signed-in person's permissions. Tools that change things are off by default.
        </p>
      )}
      <div className="table-wrap pf-scroll" data-dim={!on}>
        <Table className="pf-tools">
          <TableHeader>
            <TableRow>
              <TableHead>Tool</TableHead>
              <TableHead>What it does</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>On</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mine.map((t) => (
              <Fragment key={t.id}>
                <TableRow data-risk={t.kind === "credential" ? "credential" : undefined}>
                  <TableCell>
                    <code>{t.name}</code>
                  </TableCell>
                  <TableCell className="wrap">{t.about}</TableCell>
                  <TableCell>
                    <span className="pf-kind" data-k={t.kind}>
                      {KIND_LABEL[t.kind]}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Switch label={t.name} checked={t.on} onChange={(v) => flip(t, v)} />
                  </TableCell>
                </TableRow>
                {ask === t.id && (
                  <TableRow className="detail">
                    <TableCell colSpan={4}>
                      <Alert variant="destructive">
                        <AlertDescription>
                          <span>
                            <b>Turn on {t.name}?</b> {t.risk}
                          </span>
                          <Button
                            variant="destructive"
                            size="sm"
                            type="button"
                            onClick={() => {
                              setTool(t.id, true);
                              setAsk(null);
                            }}
                          >
                            Turn on {t.name}
                          </Button>
                          <Button variant="ghost" size="sm" type="button" onClick={() => setAsk(null)}>
                            Keep it off
                          </Button>
                        </AlertDescription>
                      </Alert>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
      {!on && <p className="hint">The server is off, so no client can call any of these.</p>}

      {layer === "agent" && <AgentTable />}
      <Connect layer={layer} />
    </>
  );
}

function AgentTable() {
  const [access, setAccess] = useAgentAccess();
  return (
    <>
      <h2 className="pf-h">
        Agents <span className="n">{agents.length}</span>
      </h2>
      <p className="pf-lead">
        Which enrolled agents may connect to the Agent MCP. An agent that may not connect gets no Locksmith tools at
        all.
      </p>
      <div className="table-wrap pf-scroll">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Agent</TableHead>
              <TableHead>Machine</TableHead>
              <TableHead>May connect</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {agents.map((a) => (
              <TableRow key={a.name}>
                <TableCell>
                  <span className="strong">{a.name}</span>
                  <br />
                  <span className="text-muted-foreground">{a.description}</span>
                </TableCell>
                <TableCell className="mono">{a.machine}</TableCell>
                <TableCell>
                  <Switch
                    label={`${a.name} may connect`}
                    checked={access[a.name] ?? false}
                    onChange={(v) => setAccess((s) => ({ ...s, [a.name]: v }))}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/* ---------- Connect a client ---------- */

// Every client comes from the integrations catalog (`@locksmith/integrations`): adding one there adds it here.
const TOKEN_ENV = "LOCKSMITH_MCP_TOKEN";

/** The server a client connects to on this layer. IDEs and apps sign in as the person; framework code uses a token. */
function serverFor(layer: Layer, kind: Integration["kind"]): Server {
  if (layer === "local") return { transport: "stdio", name: "locksmith", command: "smith", args: ["mcp"] };
  const auth = layer === "hub" || kind !== "framework" ? "oauth" : "token";
  return {
    transport: "http",
    name: layer === "hub" ? "locksmith-hub" : "locksmith",
    url: ADDRESS[layer],
    auth,
    tokenEnv: TOKEN_ENV,
  };
}

function Method({ r, client }: { r: Rendered; client: string }) {
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.text ?? "");
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
  };
  return (
    <div className="pf-method">
      <h3>
        {r.label}
        {r.file && <span className="text-muted-foreground mono"> {r.file}</span>}
      </h3>
      {r.note && <p className="pf-when">{r.note}</p>}
      {r.href ? (
        <div className="pf-btns">
          <Button asChild size="sm">
            <a href={r.href}>{r.label}</a>
          </Button>
        </div>
      ) : (
        <>
          <pre className="pf-code" tabIndex={0} aria-label={`${r.label} for ${client}`}>
            <code>{r.text}</code>
          </pre>
          <div className="pf-btns">
            <Button variant="outline" size="sm" type="button" onClick={copy}>
              {copied === "ok" ? "Copied" : "Copy"}
            </Button>
            <span role="status" className="pf-when">
              {copied === "ok"
                ? "Copied to your clipboard."
                : copied === "fail"
                  ? "Could not copy here. Select the text and copy it yourself."
                  : ""}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function Connect({ layer }: { layer: Layer }) {
  const usable = INTEGRATIONS.map((i) => ({ i, methods: render(i, serverFor(layer, i.kind)) })).filter(
    (x) => x.methods.length > 0,
  );
  const [id, setId] = useState(usable[0]?.i.id ?? "");
  const chosen = usable.find((x) => x.i.id === id) ?? usable[0];
  const server = chosen && serverFor(layer, chosen.i.kind);
  return (
    <Card variant="panel" className="panel pf-block pf-top block">
      <h2>Connect a client</h2>
      <p className="text-muted-foreground">
        {layer === "local"
          ? "Nothing to sign in to: the client starts the command itself."
          : layer === "hub"
            ? "Add the Hub MCP to your assistant, then sign in as yourself."
            : "Coding tools sign in as you and get the secrets you may use. Agent code uses the token given when the agent was enrolled."}
      </p>
      <Label className="field flex flex-col items-stretch gap-1.5 text-[13px] leading-5 font-semibold text-foreground [&_[data-slot=select-trigger]]:w-full pf-client">
        Client
        <Dropdown value={chosen?.i.id ?? ""} onChange={setId}>
          {usable.map(({ i }) => (
            <Option key={i.id} value={i.id}>
              {i.name}
            </Option>
          ))}
        </Dropdown>
      </Label>
      {chosen && (
        <>
          {chosen.methods.map((r, n) => (
            <Method key={`${chosen.i.id}-${n}`} r={r} client={chosen.i.name} />
          ))}
          <p className="hint">
            <a href={chosen.i.docs} target="_blank" rel="noreferrer">
              {chosen.i.name} documentation
            </a>
            {server?.transport === "http" && server.auth === "token" && (
              <>
                . Put the agent's token in <code>{TOKEN_ENV}</code>; it is shown once, when the agent is enrolled.
              </>
            )}
          </p>
        </>
      )}
    </Card>
  );
}

/* ---------- Clients ---------- */

function Clients({ say }: { say: PageProps["say"] }) {
  const [clients, setClients] = useClients();
  const [note, setNote] = useState("");
  const drop = (id: string) => {
    const c = clients.find((x) => x.id === id);
    if (!c) return;
    write(
      (r) => r.revokeClient(id),
      () => {
        setClients((cs) => cs.filter((x) => x.id !== id));
        say(`Disconnected ${c.app} on ${c.host}`);
        setNote(
          `${c.app} on ${c.host} is disconnected. Its next call fails with "session ended" and it has to sign in again.`,
        );
      },
      warn,
    );
  };
  return (
    <>
      <Head
        title="MCP clients"
        sub="Every AI tool connected to Locksmith right now, across the three layers. Disconnecting one ends it at once."
      />
      <Tabs at="clients" />
      {note && (
        <p className="pf-note" role="status">
          <Icon name="clock" />
          {note}
        </p>
      )}
      {clients.length === 0 ? (
        <Empty icon="s_terminal">
          <b>No clients connected.</b> Add one from the <a href="#/mcp/hub">Hub</a>, <a href="#/mcp/agent">Agent</a> or{" "}
          <a href="#/mcp/local">Local</a> tab.
        </Empty>
      ) : (
        <div className="table-wrap pf-scroll">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead>Layer</TableHead>
                <TableHead>Signed in as</TableHead>
                <TableHead>Last call</TableHead>
                <TableHead>
                  <span className="sr-only">Disconnect</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <span className="strong">{c.app}</span> <span className="text-muted-foreground">on {c.host}</span>
                  </TableCell>
                  <TableCell>{NAME[c.layer]}</TableCell>
                  <TableCell>{c.as}</TableCell>
                  <TableCell>{ago(c.last)}</TableCell>
                  <TableCell className="num">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-(--destructive-text)"
                      type="button"
                      aria-label={`Disconnect ${c.app} on ${c.host} (${NAME[c.layer]})`}
                      onClick={() => drop(c.id)}
                    >
                      Disconnect
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
