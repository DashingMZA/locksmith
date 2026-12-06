// Gateway bindings (GW-1): which secret the cloud gateway may send to which upstream, and how it injects it.
// Owners and admins change them; the gateway reads a change within 10 seconds. A binding never holds a secret
// value: the value field says where `{secret}` goes.
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockTitle } from "@locksmith-hq/ui/code-block";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@locksmith-hq/ui/command";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@locksmith-hq/ui/field";
import { Input } from "@locksmith-hq/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@locksmith-hq/ui/input-group";
import { Item, ItemActions } from "@locksmith-hq/ui/item";
import { RadioGroup, RadioGroupItem } from "@locksmith-hq/ui/radio-group";
import { RowActions } from "@locksmith-hq/ui/row-actions";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@locksmith-hq/ui/sheet";
import { Switch } from "@locksmith-hq/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";
import { KeyRound, ShieldCheck, Sparkles } from "lucide-react";
import { KIND_ICONS, KindIcon, type KindIconComponent } from "@locksmith-hq/ui/kind-icon";
import { useState } from "react";
import { Dropdown, Option } from "../../Dropdown";
import { write } from "../live";
import { Empty, Head, Icon, NOW, ago, type PageProps, type Pages, warn } from "../kit";
import {
  AUTH,
  type Binding,
  type BindingKind,
  type FieldName,
  type Fields,
  type Guess,
  blankFields,
  fieldsOf,
  guessFor,
  kindLabel,
  nameFromHost,
  pairFor,
  problems,
  HEADER_AUTH,
  secretsOf,
  sourceLabel,
  specOf,
  targetOf,
  uniqueName,
  usageFrom,
  usageOf,
  useBindings,
  withAuth,
} from "./bindings-data";
import { type Secret, label, useReqs, useSecrets } from "./gateway-data";
import "./gateway.css";

const ORDER: BindingKind[] = ["http", "mcp", "git", "aws"];
const KIND_ICON = KIND_ICONS as Record<BindingKind, KindIconComponent>;
const KIND_ABOUT: Record<BindingKind, string> = {
  http: "Any https API, like Stripe or Jira.",
  mcp: "A remote MCP server agents use as tools.",
  git: "Clone, fetch or push repositories.",
  aws: "Short-lived credentials from a role.",
};

/** The secret as one row: icon, name and where it lives. */
function SecretRow({ s }: { s: Secret }) {
  return (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <KeyRound className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="mono truncate text-sm font-medium">{s.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {s.project} · {s.env}
        </span>
      </span>
    </>
  );
}

/** A binding's kind as one row, for editing, where the kind cannot change. */
function KindRow({ kind }: { kind: BindingKind }) {
  const I = KIND_ICON[kind];
  return (
    <Item variant="outline" className="flex-nowrap gap-3 px-3 py-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <I className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm font-medium">{kindLabel(kind)}</span>
        <span className="truncate text-xs text-muted-foreground">
          {KIND_ABOUT[kind]} Set when the binding was made.
        </span>
      </span>
    </Item>
  );
}

/** A username or client id: typed in, from another secret, or (username) from the key itself. */
function PartField<T extends string>({
  id,
  label: name,
  from,
  froms,
  onFrom,
  value,
  onValue,
  placeholder,
  secretId,
  onSecret,
  secrets,
  error,
  hint,
}: {
  id: string;
  label: string;
  from: T;
  froms: [T, string][];
  onFrom: (v: T) => void;
  value: string;
  onValue: (v: string) => void;
  placeholder: string;
  secretId: string;
  onSecret: (id: string) => void;
  secrets: Secret[];
  error?: string;
  hint?: string;
}) {
  return (
    <Field data-invalid={!!error || undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel htmlFor={id} id={`${id}-label`}>
          {name}
        </FieldLabel>
        <ToggleGroup
          type="single"
          size="sm"
          value={from}
          onValueChange={(v) => {
            if (!v) return;
            onFrom(v as T);
            if (v === "secret" && !secretId && secrets[0]) onSecret(secrets[0].id);
          }}
          aria-label={`${name} comes from`}
        >
          {froms.map(([v, l]) => (
            <ToggleGroupItem key={v} value={v}>
              {l}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {from === "value" && (
        <Input
          id={id}
          className="mono"
          value={value}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!!error || undefined}
          onChange={(e) => onValue(e.target.value)}
        />
      )}
      {from === "secret" && (
        <Dropdown id={id} aria-label={name} value={secretId || undefined} onChange={onSecret}>
          {secrets.map((x) => (
            <Option key={x.id} value={x.id}>
              {`${x.name} · ${x.project}/${x.env}`}
            </Option>
          ))}
        </Dropdown>
      )}
      {error ? <FieldError>{error}</FieldError> : hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}

/** A text field with its label, an optional hint and its problem once the person tried to save. */
function TextField({
  id,
  label: name,
  hint,
  error,
  value,
  onChange,
  placeholder,
  mono = true,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
}) {
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id}>{name}</FieldLabel>
      <Input
        id={id}
        className={mono ? "mono" : undefined}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={!!error || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? <FieldError>{error}</FieldError> : hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}

/** Choice cards: a radio per option, title and one line each. */
function Cards<T extends string>({
  name,
  value,
  onChange,
  options,
}: {
  name: string;
  value: T;
  onChange: (v: T) => void;
  options: { id: T; title: string; about: string; icon?: KindIconComponent; soon?: boolean }[];
}) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-label={name} className="grid-cols-2">
      {options.map((o) => {
        const off = o.soon;
        const I = o.icon;
        return (
          <FieldLabel key={o.id} htmlFor={`${name}-${o.id}`}>
            <Field orientation="horizontal" data-disabled={off || undefined}>
              <FieldContent>
                <FieldTitle>
                  {I && <I className="size-4 text-muted-foreground" />}
                  {o.title}
                  {o.soon && (
                    <Badge variant="outline" className="ml-auto">
                      Soon
                    </Badge>
                  )}
                </FieldTitle>
                <FieldDescription>{o.about}</FieldDescription>
              </FieldContent>
              <RadioGroupItem value={o.id} id={`${name}-${o.id}`} disabled={off} />
            </Field>
          </FieldLabel>
        );
      })}
    </RadioGroup>
  );
}

/** What the gateway will do with these fields, in a few sentences and the header the upstream receives. */
function Summary({ f, secret, nameOf }: { f: Fields; secret: string; nameOf: (id: string) => string }) {
  const shown = f.template.replace("{secret}", `‹${secret}›`);
  const lines: string[] = [];
  let request: string | null = null;
  if (f.kind === "http") {
    const o = f.origin.replace(/\/$/, "") || "https://…";
    const user =
      f.userFrom === "split"
        ? `‹user part of ${secret}›`
        : f.userFrom === "secret"
          ? `‹${nameOf(f.userSecretId)}›`
          : f.username.trim() || "username";
    const key = f.userFrom === "split" ? `‹password part of ${secret}›` : `‹${secret}›`;
    const client = f.clientFrom === "secret" ? `‹${nameOf(f.clientSecretId)}›` : f.clientId.trim() || "client id";
    let tokenHost = "the token endpoint";
    try {
      tokenHost = new URL(f.tokenUrl).host || tokenHost;
    } catch {
      // keep the words
    }
    request =
      f.auth === "basic"
        ? `GET ${o}/…\nAuthorization: Basic base64(${user}:${key})`
        : f.auth === "query"
          ? `GET ${o}/…?${f.param.trim() || "param"}=‹${secret}›`
          : f.auth === "oauth"
            ? `POST ${f.tokenUrl.trim() || "https://…/token"}\nAuthorization: Basic base64(${client}:‹${secret}›)\n\nGET ${o}/…\nAuthorization: Bearer ‹token from ${tokenHost}›`
            : `GET ${o}/…\n${f.header || "Header"}: ${shown}`;
    const others = [
      f.auth === "basic" && f.userFrom === "secret" && f.userSecretId ? nameOf(f.userSecretId) : null,
      f.auth === "oauth" && f.clientFrom === "secret" && f.clientSecretId ? nameOf(f.clientSecretId) : null,
    ].filter((x): x is string => !!x);
    lines.push(
      others.length
        ? `Agents with a grant on ${secret} and on ${others.join(" and ")} can call ${o} through the gateway.`
        : `Agents with a grant on ${secret} can call ${o} through the gateway.`,
    );
    if (f.auth === "oauth")
      lines.push(`The gateway gets a token from ${tokenHost} and reuses it until it is about to expire.`);
    lines.push("The gateway adds the key on the way out. The agent never sees it, and replies are checked for it.");
    lines.push("Calls with this key to any other address are refused.");
  } else if (f.kind === "mcp") {
    request = `POST ${f.url || "https://…"}\n${f.header || "Header"}: ${shown}`;
    lines.push(`Agents reach this server through the gateway at /mcp/upstream/${f.name || "<name>"}.`);
    lines.push(
      {
        hide: "Tools without a rule stay hidden until you allow them.",
        allow: "Every tool is allowed until you add a rule.",
        deny: "Tools are listed, but calls are refused until you allow them.",
        hold: "Each call to a tool without a rule waits for approval.",
      }[f.decision],
    );
  } else if (f.kind === "git") {
    const where = `${f.host || "host"}/${f.repoPrefix.replace(/^\/+|\/+$/g, "") || "owner"}`;
    lines.push(`Agents can clone and fetch ${where}${f.push ? ", and push to it" : ""}.`);
    lines.push(`The gateway sends ${secret} as the password over https. The agent never sees it.`);
    if (!f.push) lines.push("Pushing is refused.");
  } else {
    lines.push(
      `The gateway uses ${secret} to assume ${f.roleArn.trim() || "the role"} in ${f.region || "the region"}.`,
    );
    lines.push(
      f.vend
        ? "Agents get credentials that expire within the hour. The long-lived keys never leave the gateway."
        : "The gateway signs each AWS call for the agent. No AWS credential reaches the agent.",
    );
  }
  return (
    <section aria-label="What happens" className="grid gap-3 rounded-lg border bg-muted/40 p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className="size-4 text-primary" />
        What happens
      </h3>
      {request && (
        <CodeBlock size="sm" className="rounded-md border bg-background">
          <CodeBlockHeader>
            <CodeBlockTitle>The upstream receives</CodeBlockTitle>
          </CodeBlockHeader>
          <CodeBlockContent wrap>{request}</CodeBlockContent>
        </CodeBlock>
      )}
      <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
        {f.kind !== "http" && <li>Agents still need a grant on the secret.</li>}
      </ul>
    </section>
  );
}

/** The add and edit panel. The kind is fixed once a binding exists. */
function BindingPanel({
  start,
  editing,
  taken,
  onSave,
  onClose,
}: {
  start: Fields;
  editing: boolean;
  taken: string[];
  onSave: (f: Fields) => void;
  onClose: () => void;
}) {
  const [secs] = useSecrets();
  const [reqs] = useReqs();
  // Hosts each secret was sent to, for the guess: the gateway's request log, now that there is no hosts list.
  const sent = reqs.filter((r) => r.result === "Allowed" && r.host);
  const hosts = [...new Set(sent.map((r) => r.host))].map((host) => ({
    host,
    names: sent.filter((r) => r.host === host).map((r) => r.name),
  }));
  const [f, setF] = useState(start);
  const [tried, setTried] = useState(false);
  const [named, setNamed] = useState(editing);
  const [guess, setGuess] = useState<Guess | null>(null);
  const set = (p: Partial<Fields>) => setF((x) => ({ ...x, ...p }));
  const secret = secs.find((s) => s.id === f.secretId);
  const errs = tried ? problems(f) : {};
  const err = (k: FieldName) => errs[k];
  const title = editing ? `Edit ${start.name}` : "Add a binding";

  const nameOf = (id: string) => secs.find((x) => x.id === id)?.name ?? "a secret";
  const pick = (s: Secret) => {
    let g = guessFor(s.name, hosts);
    // A sibling saved apart (JIRA_TOKEN with JIRA_USER, X_CLIENT_SECRET with X_CLIENT_ID) means Basic or OAuth.
    const catalog = g?.patch.header !== undefined;
    const pair = catalog ? null : pairFor(s, secs);
    if (pair && !editing)
      g = {
        from: pair.other.name,
        kind: "http",
        name: g?.name ?? nameFromHost(pair.other.name.split("_")[0]?.toLowerCase() ?? ""),
        patch: {
          ...g?.patch,
          kind: "http",
          ...(pair.kind === "basic"
            ? { auth: "basic", userFrom: "secret", userSecretId: pair.other.id }
            : { auth: "oauth", clientFrom: "secret", clientSecretId: pair.other.id }),
        },
      };
    setGuess(g);
    setF((x) => {
      const next = { ...x, secretId: s.id, ...(g && !editing ? g.patch : {}) };
      if (!named) next.name = uniqueName(g?.name ?? next.name, taken);
      return next;
    });
  };
  const setOrigin = (rest: string) => {
    const v = rest.trim().replace(/^https?:\/\//i, "");
    const origin = `https://${v}`;
    setF((x) => {
      const auto = nameFromHost(v.split(/[/:]/)[0] ?? "");
      return { ...x, origin, ...(!named && auto ? { name: uniqueName(auto, taken) } : {}) };
    });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.keys(problems(f)).length === 0) onSave(f);
  };
  const authed = f.kind === "http" || f.kind === "mcp";

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <form className="flex h-full min-h-0 flex-col" onSubmit={submit} aria-label={title} noValidate>
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>
              Tell the gateway where a secret may go and how to sign in with it. Agents never see the value.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="grid grid-cols-[minmax(0,1fr)] content-start gap-6">
            <Field data-invalid={!!err("secret") || undefined}>
              <FieldLabel id="binding-secret">Secret</FieldLabel>
              {secret ? (
                <Item variant="outline" className="flex-nowrap gap-3 px-3 py-2.5">
                  <SecretRow s={secret} />
                  <ItemActions>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        set({ secretId: "" });
                        setGuess(null);
                      }}
                      aria-label={`Change secret: ${secret.name}`}
                    >
                      Change
                    </Button>
                  </ItemActions>
                </Item>
              ) : (
                <Command label="Search secrets" className="h-auto border shadow-none">
                  <CommandInput autoFocus placeholder="Search secrets" />
                  <CommandList className="max-h-72">
                    <CommandEmpty>No secret matches.</CommandEmpty>
                    <CommandGroup>
                      {secs.map((s) => (
                        <CommandItem
                          key={s.id}
                          value={s.id}
                          keywords={[s.name, s.project, s.env]}
                          onSelect={() => pick(s)}
                          className="gap-3"
                        >
                          <SecretRow s={s} />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              )}
              {err("secret") ? (
                <FieldError>{err("secret")}</FieldError>
              ) : (
                !secret && (
                  <FieldDescription>Pick the secret first. We fill in the rest when we can tell.</FieldDescription>
                )
              )}
              {guess && secret && !editing && (
                <FieldDescription className="flex items-center gap-1.5">
                  <Sparkles className="size-3.5 text-primary" />
                  Filled in from {guess.from}. Change anything below.
                </FieldDescription>
              )}
            </Field>

            {(secret || editing) && (
              <>
                {editing ? (
                  <Field>
                    <FieldLabel>Connects to</FieldLabel>
                    <KindRow kind={f.kind} />
                  </Field>
                ) : (
                  <FieldSet>
                    <FieldLegend variant="label">Connects to</FieldLegend>
                    <Cards
                      name="kind"
                      value={f.kind}
                      onChange={(kind) => set({ kind })}
                      options={ORDER.map((id) => ({
                        id,
                        title: kindLabel(id),
                        about: KIND_ABOUT[id],
                        icon: KIND_ICON[id],
                      }))}
                    />
                  </FieldSet>
                )}

                {f.kind === "http" && (
                  <Field data-invalid={!!err("origin") || undefined}>
                    <FieldLabel htmlFor="binding-origin">Address</FieldLabel>
                    <InputGroup>
                      <InputGroupAddon>
                        <InputGroupText>https://</InputGroupText>
                      </InputGroupAddon>
                      <InputGroupInput
                        id="binding-origin"
                        className="mono"
                        placeholder="api.example.com"
                        spellCheck={false}
                        autoComplete="off"
                        aria-invalid={!!err("origin") || undefined}
                        value={f.origin.replace(/^https:\/\//i, "")}
                        onChange={(e) => setOrigin(e.target.value)}
                      />
                    </InputGroup>
                    {err("origin") ? (
                      <FieldError>{err("origin")}</FieldError>
                    ) : (
                      <FieldDescription>The API host. Every path on it is covered.</FieldDescription>
                    )}
                  </Field>
                )}
                {f.kind === "mcp" && (
                  <TextField
                    id="binding-url"
                    label="Server URL"
                    placeholder="https://mcp.example.com/mcp"
                    value={f.url}
                    error={err("origin")}
                    onChange={(url) => set({ url })}
                  />
                )}
                {f.kind === "git" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="binding-host"
                      label="Host"
                      placeholder="github.com"
                      value={f.host}
                      error={err("host")}
                      onChange={(host) => set({ host })}
                    />
                    <TextField
                      id="binding-repos"
                      label="Repositories"
                      placeholder="owner or owner/repo"
                      value={f.repoPrefix}
                      error={err("repos")}
                      onChange={(repoPrefix) => set({ repoPrefix })}
                    />
                  </div>
                )}
                {f.kind === "aws" && (
                  <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
                    <TextField
                      id="binding-role"
                      label="Role ARN"
                      placeholder="arn:aws:iam::123456789012:role/deploy"
                      value={f.roleArn}
                      error={err("role")}
                      onChange={(roleArn) => set({ roleArn })}
                    />
                    <TextField
                      id="binding-region"
                      label="Region"
                      value={f.region}
                      error={err("region")}
                      onChange={(region) => set({ region })}
                    />
                  </div>
                )}

                {authed && (
                  <FieldSet>
                    <FieldLegend variant="label">How it signs in</FieldLegend>
                    <Cards
                      name="auth"
                      value={f.auth}
                      onChange={(auth) => setF((x) => withAuth(x, auth))}
                      options={AUTH.filter((a) => f.kind === "http" || HEADER_AUTH.includes(a.id)).map((a) => ({
                        id: a.id,
                        title: a.label,
                        about: a.about,
                        soon: !a.ready,
                      }))}
                    />
                    {f.auth === "header" && (
                      <TextField
                        id="binding-header"
                        label="Header name"
                        placeholder="X-API-Key"
                        value={f.header}
                        error={err("header")}
                        hint="Check the API's docs: often X-API-Key, Api-Key or PRIVATE-TOKEN."
                        onChange={(header) => set({ header })}
                      />
                    )}
                    {f.auth === "custom" && (
                      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
                        <TextField
                          id="binding-header"
                          label="Header"
                          value={f.header}
                          error={err("header")}
                          onChange={(header) => set({ header })}
                        />
                        <TextField
                          id="binding-template"
                          label="Value"
                          value={f.template}
                          error={err("template")}
                          hint="{secret} is where the key goes."
                          onChange={(template) => set({ template })}
                        />
                      </div>
                    )}
                    {f.auth === "basic" && (
                      <PartField
                        id="binding-username"
                        label="Username"
                        from={f.userFrom}
                        froms={[
                          ["value", "Type it"],
                          ["secret", "From a secret"],
                          ["split", "In the key (user:password)"],
                        ]}
                        onFrom={(userFrom) => set({ userFrom })}
                        value={f.username}
                        onValue={(username) => set({ username })}
                        placeholder="bot@acme.com"
                        secretId={f.userSecretId}
                        onSecret={(userSecretId) => set({ userSecretId })}
                        secrets={secs.filter((x) => x.id !== f.secretId)}
                        error={err("username")}
                        hint={
                          f.userFrom === "split"
                            ? `${secret?.name ?? "The key"} holds user:password; the gateway splits it at the first colon.`
                            : f.userFrom === "secret"
                              ? "Agents need a grant on this secret too."
                              : "Not a secret: shown here and in the binding."
                        }
                      />
                    )}
                    {f.auth === "query" && (
                      <TextField
                        id="binding-param"
                        label="Parameter name"
                        placeholder="api_key"
                        value={f.param}
                        error={err("param")}
                        hint="Check the API's docs: often api_key, key, token or access_token."
                        onChange={(param) => set({ param })}
                      />
                    )}
                    {f.auth === "oauth" && (
                      <>
                        <TextField
                          id="binding-token-url"
                          label="Token URL"
                          placeholder="https://auth.example.com/oauth/token"
                          value={f.tokenUrl}
                          error={err("tokenUrl")}
                          hint={`Where the gateway trades the client id and ${secret?.name ?? "the client secret"} for a token.`}
                          onChange={(tokenUrl) => set({ tokenUrl })}
                        />
                        <PartField
                          id="binding-client-id"
                          label="Client id"
                          from={f.clientFrom}
                          froms={[
                            ["value", "Type it"],
                            ["secret", "From a secret"],
                          ]}
                          onFrom={(clientFrom) => set({ clientFrom: clientFrom as Fields["clientFrom"] })}
                          value={f.clientId}
                          onValue={(clientId) => set({ clientId })}
                          placeholder="abc123"
                          secretId={f.clientSecretId}
                          onSecret={(clientSecretId) => set({ clientSecretId })}
                          secrets={secs.filter((x) => x.id !== f.secretId)}
                          error={err("client")}
                          hint={f.clientFrom === "secret" ? "Agents need a grant on this secret too." : undefined}
                        />
                        <TextField
                          id="binding-scope"
                          label="Scope (optional)"
                          placeholder="read write"
                          value={f.scope}
                          mono={false}
                          onChange={(scope) => set({ scope })}
                        />
                      </>
                    )}
                  </FieldSet>
                )}

                {f.kind === "mcp" && (
                  <Field>
                    <FieldLabel htmlFor="binding-decision">Tools without a rule</FieldLabel>
                    <Dropdown
                      id="binding-decision"
                      value={f.decision}
                      onChange={(v) => set({ decision: v as Fields["decision"] })}
                    >
                      <Option value="hide">Hidden</Option>
                      <Option value="allow">Allowed</Option>
                      <Option value="deny">Listed, calls refused</Option>
                      <Option value="hold">Need approval</Option>
                    </Dropdown>
                  </Field>
                )}
                {f.kind === "git" && (
                  <Field>
                    <FieldLabel id="binding-git-access">Agents can</FieldLabel>
                    <ToggleGroup
                      type="single"
                      value={f.push ? "push" : "fetch"}
                      onValueChange={(v) => v && set({ push: v === "push" })}
                      aria-labelledby="binding-git-access"
                      className="w-full"
                    >
                      <ToggleGroupItem value="fetch" className="flex-1">
                        Clone and fetch
                      </ToggleGroupItem>
                      <ToggleGroupItem value="push" className="flex-1">
                        Also push
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </Field>
                )}
                {f.kind === "aws" && (
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldLabel htmlFor="binding-vend">Hand credentials to the agent</FieldLabel>
                      <FieldDescription>
                        Off: the gateway signs each call. On: the agent gets credentials that expire within the hour.
                      </FieldDescription>
                    </FieldContent>
                    <Switch id="binding-vend" checked={f.vend} onCheckedChange={(vend) => set({ vend })} />
                  </Field>
                )}

                <TextField
                  id="binding-name"
                  label="Name"
                  value={f.name}
                  error={err("name")}
                  placeholder="stripe"
                  hint={
                    editing
                      ? "Shown in lists and the audit log."
                      : "Filled in for you. Shown in lists and the audit log."
                  }
                  onChange={(name) => {
                    setNamed(true);
                    set({ name });
                  }}
                />

                <Summary f={f} secret={secret?.name ?? "the secret"} nameOf={nameOf} />
              </>
            )}
            {tried && Object.keys(errs).length > 0 && (
              <Alert variant="destructive">
                <AlertDescription>Fix the fields marked above, then save again.</AlertDescription>
              </Alert>
            )}
          </SheetBody>
          <SheetFooter className="flex-row border-t">
            <Button type="submit">{editing ? "Save changes" : "Add binding"}</Button>
            <Button variant="outline" type="button" onClick={onClose}>
              Cancel
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Bindings({ say }: PageProps) {
  const [list, setList] = useBindings();
  const [secs] = useSecrets();
  const [reqs] = useReqs();
  const [open, setOpen] = useState<"new" | string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const secretName = (id: unknown) => {
    const s = secs.find((x) => x.id === id);
    return s ? label(s) : "A removed secret";
  };
  const usage = (b: Binding) => usageFrom(b, secs.find((x) => x.id === b.spec["secret_id"])?.name ?? "", reqs, NOW);
  const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name));
  const editing = open && open !== "new" ? list.find((b) => b.id === open) : undefined;
  const removing = confirming ? list.find((b) => b.id === confirming) : undefined;

  const add = (f: Fields) => {
    const spec = specOf(f);
    write(
      (r) => r.createBinding({ kind: f.kind, name: f.name, spec } as Parameters<typeof r.createBinding>[0]),
      (made) => {
        const b: Binding = made
          ? { id: made.id, kind: made.kind, name: made.name, spec: made.spec, source: "manual" }
          : { id: `local-${Date.now()}`, kind: f.kind, name: f.name, spec, source: "manual" };
        setList((l) => [...l, b]);
        setOpen(null);
        say(`The gateway can now use ${secretName(spec["secret_id"])} for ${f.name}`);
      },
      warn,
    );
  };
  const save = (old: Binding, f: Fields) => {
    const spec = specOf(f, old.spec);
    write(
      (r) => r.replaceBinding(old.id, { name: f.name, spec }),
      (made) => {
        setList((l) =>
          l.map((b) =>
            b.id === old.id ? { ...b, name: made?.name ?? f.name, spec: made?.spec ?? spec, source: "manual" } : b,
          ),
        );
        setOpen(null);
        say(`Saved ${f.name}`);
      },
      warn,
    );
  };
  const remove = (b: Binding) =>
    write(
      (r) => r.deleteBinding(b.id),
      () => {
        setList((l) => l.filter((x) => x.id !== b.id));
        if (open === b.id) setOpen(null);
        say(`Removed ${b.name}: the gateway stops using its secret within 10 seconds`);
      },
      warn,
    );

  return (
    <section>
      <Head
        title="Bindings"
        sub="Where the gateway may send each secret. A known service's key gets its binding when it is saved; any other secret is bound to the first https address an agent uses it with. Agents still need a grant."
      >
        <Button variant="outline" asChild>
          <a href="#/access/activity/blocked">
            <Icon name="shield" />
            Blocked attempts
          </a>
        </Button>
        <Button type="button" onClick={() => setOpen("new")} disabled={open === "new"}>
          <Icon name="plus" />
          Add a binding
        </Button>
      </Head>
      <ConfirmDialog
        danger
        open={!!removing}
        onClose={() => setConfirming(null)}
        onConfirm={() => removing && remove(removing)}
        title={`Remove ${removing?.name ?? "this binding"}?`}
        confirmLabel="Remove binding"
      >
        The gateway stops sending {removing ? secretName(removing.spec["secret_id"]) : "its secret"} to{" "}
        {removing ? targetOf(removing) : "this address"} within 10 seconds.
      </ConfirmDialog>
      {open === "new" && (
        <BindingPanel
          start={blankFields()}
          editing={false}
          taken={list.map((b) => b.name)}
          onSave={add}
          onClose={() => setOpen(null)}
        />
      )}
      {editing && (
        <BindingPanel
          key={editing.id}
          start={fieldsOf(editing)}
          editing
          taken={list.filter((b) => b.id !== editing.id).map((b) => b.name)}
          onSave={(f) => save(editing, f)}
          onClose={() => setOpen(null)}
        />
      )}
      {sorted.length === 0 ? (
        <Empty icon="http">
          <b>No bindings yet.</b> They appear as secrets are saved and used. Add one by hand for a Git host, AWS role or
          MCP server, or to choose the address yourself.
        </Empty>
      ) : (
        <div className="table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Goes to</TableHead>
                <TableHead>Secret</TableHead>
                <TableHead>How</TableHead>
                <TableHead>Set by</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead className="num">Calls (7d)</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((b) => {
                const u = usage(b);
                return (
                  <TableRow key={b.id}>
                    <TableCell className="mono strong">{b.name}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">
                        <KindIcon kind={b.kind} />
                        {kindLabel(b.kind)}
                      </Badge>
                    </TableCell>
                    <TableCell className="mono">{targetOf(b)}</TableCell>
                    <TableCell className="mono">{secretsOf(b).map(secretName).join(" + ")}</TableCell>
                    <TableCell className="text-muted-foreground small">{usageOf(b)}</TableCell>
                    <TableCell>
                      <Badge variant={b.source === "first_use" ? "outline" : "secondary"}>
                        {sourceLabel(b.source)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {!u ? "—" : u.last === null ? "Not used yet" : ago(u.last)}
                    </TableCell>
                    <TableCell className="num mono">{u ? u.week.toLocaleString("en-US") : "—"}</TableCell>
                    <TableCell className="num w-10">
                      <RowActions
                        name={b.name}
                        actions={[
                          { label: "Edit", run: () => setOpen(b.id) },
                          { label: "Remove", danger: true, run: () => setConfirming(b.id) },
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

// Allowed hosts was a view of the same bindings by host; its old address opens Bindings.
export const pages: Pages = { "access/bindings": Bindings, "access/hosts": Bindings };
