// Secret sharing: links that hand one secret to someone outside the workspace (owner decision 2026-12-06).
//
// A link holds a key after `#` that no server sees. A pasted value is sealed to it in this browser. A saved secret is
// shared as it is stored: the gateway seals its data key to the link, so the value never comes to this page either.
// The person who opens the link gets the value in their own browser (SharedLinkPage).
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@locksmith-hq/ui/alert";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { Card } from "@locksmith-hq/ui/card";
import { CopyButton } from "@locksmith-hq/ui/copy-button";
import { EmptyState } from "@locksmith-hq/ui/empty-state";
import { Field, FieldDescription, FieldLabel } from "@locksmith-hq/ui/field";
import { Input } from "@locksmith-hq/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@locksmith-hq/ui/input-group";
import { PasswordField } from "@locksmith-hq/ui/password-field";
import { RowActions } from "@locksmith-hq/ui/row-actions";
import { Secret as SecretValue } from "@locksmith-hq/ui/secret";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@locksmith-hq/ui/sheet";
import { Spinner } from "@locksmith-hq/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";
import { Wordmark } from "@locksmith-hq/ui/wordmark";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import type { Client } from "@locksmith/control-plane-client";
import { toast } from "sonner";
import { Dropdown, Option } from "../Dropdown";
import * as seed from "./data";
import { Head, Icon, NOW, ago, inTime } from "./kit";
import { isLive, linkFor, openSharedLink, send } from "./live";

const TTLS = [
  [3600, "1 hour"],
  [86400, "1 day"],
  [604800, "7 days"],
] as const;
const VIEWS = [
  [1, "Once"],
  [5, "5 times"],
  [10, "10 times"],
] as const;

/** Where a share stands now. Sample rows have no state: work it out from the times and views. */
const stateOf = (s: seed.Share) =>
  s.state ?? (s.expires <= NOW ? "expired" : s.views >= s.maxViews ? "used" : "active");

const STATE: Record<NonNullable<seed.Share["state"]>, [label: string, variant: "secondary" | "outline"]> = {
  active: ["Active", "secondary"],
  expired: ["Expired", "outline"],
  used: ["Opened", "outline"],
  revoked: ["Revoked", "outline"],
};

/** A random link key for sample data: it opens nothing. */
const sampleLink = () =>
  linkFor(
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
  );

const ref = (s: seed.Secret) => `${s.project} / ${s.env} / ${s.name}`;

/**
 * Make a share link: for `secret` when it is given (a secret's row), otherwise for a pasted value or a saved secret
 * picked here. The link is shown once, in this panel, and kept nowhere.
 */
export function ShareSheet({
  open,
  onClose,
  secrets,
  secret,
  onMade,
}: {
  open: boolean;
  onClose: () => void;
  /** The saved secrets the viewer can pick from. */
  secrets: seed.Secret[];
  /** Share this saved secret (from its row). */
  secret?: seed.Secret;
  onMade?: (s: seed.Share) => void;
}) {
  const [what, setWhat] = useState<"secret" | "value">(secret || secrets.length ? "secret" : "value");
  const [picked, setPicked] = useState(secret?.id ?? secrets[0]?.id ?? "");
  const [ttl, setTtl] = useState("86400");
  const [views, setViews] = useState("1");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string | null>(null);
  const s = secret ?? (what === "secret" ? secrets.find((x) => x.id === picked) : undefined);
  const prod = !!s && seed.isProd(s.project, s.env);
  const close = () => {
    setLink(null);
    setError(undefined);
    setTyped("");
    onClose();
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const label = String(data.get("label") ?? "").trim();
    const field = form.querySelector<HTMLInputElement>("input[name=value]");
    // Read once and cleared now: the console never keeps a typed value.
    const value = field?.value ?? "";
    if (field) field.value = "";
    if (!label) return setError("Say what it is, for the list.");
    if (what === "value" && !s && !value) return setError("Paste the value to share.");
    if (s && prod && typed !== s.name) return setError(`Type ${s.name} to share a production secret.`);
    setError(undefined);
    setBusy(true);
    const base = { label, ttl: Number(ttl), views: Number(views) };
    const made = s
      ? send((r) => r.shareSecret({ ...base, secretId: s.id, project: s.project, env: s.env, confirmProduction: prod }))
      : send((r) => r.shareValue({ ...base, value }));
    made.then(
      (r) => {
        setBusy(false);
        const share: seed.Share = r?.share ?? {
          id: `shr_new${NOW}${Math.random().toString(36).slice(2, 6)}`,
          label,
          by: seed.members[0]?.name ?? "You",
          created: NOW,
          expires: NOW + Number(ttl),
          views: 0,
          maxViews: Number(views),
          ...(s ? { secret: { project: s.project, env: s.env, name: s.name }, version: s.version } : {}),
        };
        setLink(r?.link ?? sampleLink());
        onMade?.(share);
      },
      (err: Error) => {
        setBusy(false);
        setError(err.message);
      },
    );
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && !busy && close()}>
      <SheetContent className="data-[side=right]:sm:max-w-md">
        {link ? (
          <div className="flex h-full min-h-0 flex-col">
            <SheetHeader>
              <SheetTitle>Copy the link now</SheetTitle>
              <SheetDescription>
                It is shown once and kept nowhere, not even by Locksmith. Anyone with it can open the secret until it
                expires or runs out of views, so send it the way you would send the secret.
              </SheetDescription>
            </SheetHeader>
            <div className="grid content-start gap-4 px-4">
              <InputGroup>
                <InputGroupInput readOnly value={link} aria-label="Share link" className="font-mono text-xs" />
                <InputGroupAddon align="inline-end">
                  <CopyButton value={link} label="link" />
                </InputGroupAddon>
              </InputGroup>
              {!isLive() && (
                <p className="m-0 text-[13px] text-muted-foreground">This is sample data: the link opens nothing.</p>
              )}
            </div>
            <SheetFooter>
              <Button type="button" onClick={close}>
                I have copied it
              </Button>
            </SheetFooter>
          </div>
        ) : (
          <form className="flex h-full min-h-0 flex-col" onSubmit={submit} aria-label="Share a secret" aria-busy={busy}>
            <SheetHeader>
              <SheetTitle>{secret ? `Share ${secret.name}` : "Share a secret"}</SheetTitle>
              <SheetDescription>
                Make a link for someone outside this workspace. It expires and counts its views. Agents never get these
                links.
              </SheetDescription>
            </SheetHeader>
            <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-4 pb-2">
              {!secret && (
                <Field>
                  <FieldLabel id="share-what">What to share</FieldLabel>
                  <ToggleGroup
                    type="single"
                    value={what}
                    onValueChange={(v) => v && setWhat(v as typeof what)}
                    aria-labelledby="share-what"
                    size="sm"
                    className="w-fit"
                  >
                    <ToggleGroupItem value="secret" disabled={!secrets.length}>
                      A saved secret
                    </ToggleGroupItem>
                    <ToggleGroupItem value="value">A new value</ToggleGroupItem>
                  </ToggleGroup>
                </Field>
              )}
              {secret ? (
                <Card variant="panel" className="gap-1 p-4">
                  <span className="mono text-[13px] font-semibold">{secret.name}</span>
                  <span className="text-[13px] text-muted-foreground">
                    v{secret.version} in {secret.project} / {secret.env}
                  </span>
                </Card>
              ) : what === "secret" ? (
                <Field>
                  <FieldLabel htmlFor="share-secret">Secret</FieldLabel>
                  <Dropdown id="share-secret" value={picked} onChange={setPicked} aria-label="Secret">
                    {secrets.map((x) => (
                      <Option key={x.id} value={x.id}>
                        {ref(x)}
                      </Option>
                    ))}
                  </Dropdown>
                  <FieldDescription>The link opens the version that is current now.</FieldDescription>
                </Field>
              ) : (
                <PasswordField
                  label="Value"
                  name="value"
                  required
                  disabled={busy}
                  placeholder="Paste the value"
                  autoComplete="off"
                  help="Encrypted in this browser. Locksmith cannot read it."
                />
              )}
              <Field>
                <FieldLabel htmlFor="share-label">What it is</FieldLabel>
                <Input
                  id="share-label"
                  name="label"
                  required
                  autoComplete="off"
                  maxLength={200}
                  disabled={busy}
                  placeholder={s ? `${s.name} for the agency` : "Staging DB password for Sam"}
                  key={s?.id ?? what}
                  defaultValue={s ? `${s.name} from ${s.env}` : ""}
                />
                <FieldDescription>For your list only: whoever opens the link sees it too.</FieldDescription>
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field>
                  <FieldLabel htmlFor="share-ttl">Expires after</FieldLabel>
                  <Dropdown id="share-ttl" value={ttl} onChange={setTtl} disabled={busy}>
                    {TTLS.map(([v, l]) => (
                      <Option key={v} value={v}>
                        {l}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Field>
                  <FieldLabel htmlFor="share-views">Can be opened</FieldLabel>
                  <Dropdown id="share-views" value={views} onChange={setViews} disabled={busy}>
                    {VIEWS.map(([v, l]) => (
                      <Option key={v} value={v}>
                        {l}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
              </div>
              {s && prod && (
                <Alert className="*:[svg]:text-(--warning-text)">
                  <Icon name="alert" />
                  <AlertTitle>{s.name} is a production secret</AlertTitle>
                  <AlertDescription>
                    <p className="m-0">Whoever opens the link can use it in production. Type its name to share it.</p>
                    <Input
                      aria-label={`Type ${s.name} to confirm`}
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      className="mono mt-2"
                      placeholder={s.name}
                    />
                  </AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <p className="m-0 flex gap-2 text-[13px] text-muted-foreground">
                <Icon name="lock" />
                {s
                  ? "The value never comes to this page: the gateway seals the secret's key to the link, and only the link opens it."
                  : "The key to the value travels only inside the link, so Locksmith cannot read it."}
              </p>
            </div>
            <SheetFooter className="flex-row gap-2">
              <Button type="submit" disabled={busy || (!!s && prod && typed !== s.name)}>
                {busy && <Spinner />}
                {busy ? "Making the link…" : "Create link"}
              </Button>
              <Button variant="ghost" type="button" disabled={busy} onClick={close}>
                Cancel
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The Secret sharing page: the links made in this workspace, and a new one for a saved secret or a new value. */
export function Sharing({ secrets }: { secrets: seed.Secret[] }) {
  const [rows, setRows] = useState(seed.shares);
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<seed.Share | null>(null);
  const revoke = (s: seed.Share) =>
    send((r) => r.revokeShare(s.id)).then(
      () => {
        setRows((rs) => rs.map((x) => (x.id === s.id ? { ...x, state: "revoked" } : x)));
        toast.success(`Revoked ${s.label}`, { description: "The link opens nothing from now on." });
      },
      (e: Error) => {
        toast.error("The link was not revoked", { description: e.message });
        throw e;
      },
    );
  return (
    <section>
      <Head
        title="Secret sharing"
        sub="Hand a saved secret, or a new value, to someone outside this workspace through a link that expires and counts its views. Agents never get these links."
      >
        <Button type="button" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Share a secret
        </Button>
      </Head>
      {rows.length === 0 ? (
        <EmptyState title="No links yet">
          Share a secret to send one to someone who is not in this workspace. You can also share any saved secret from
          its row.
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shared secret</TableHead>
                <TableHead>By</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Views</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => {
                const state = stateOf(s);
                const [label, variant] = STATE[state];
                return (
                  <TableRow key={s.id}>
                    <TableCell>
                      <span className="strong">{s.label}</span>
                      <br />
                      <span className="text-[13px] text-muted-foreground">
                        {s.secret ? (
                          <>
                            <span className="mono">{s.secret.name}</span>
                            {s.secret.project && ` v${s.version ?? 1} in ${s.secret.project} / ${s.secret.env}`}
                          </>
                        ) : (
                          "A new value"
                        )}
                      </span>
                    </TableCell>
                    <TableCell>{s.by}</TableCell>
                    <TableCell>{ago(s.created)}</TableCell>
                    <TableCell className={state === "active" ? undefined : "text-muted-foreground"}>
                      {state === "active" ? inTime(s.expires) : ago(s.expires)}
                    </TableCell>
                    <TableCell className="mono">
                      {s.views} of {s.maxViews}
                    </TableCell>
                    <TableCell>
                      <Badge variant={variant}>{label}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {state === "active" && (
                        <RowActions
                          name={s.label}
                          actions={[{ label: "Revoke", run: () => setRevoking(s), danger: true }]}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <ShareSheet
        open={adding}
        onClose={() => setAdding(false)}
        secrets={secrets}
        onMade={(s) => setRows((rs) => [s, ...rs])}
      />
      <ConfirmDialog
        danger
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={() => (revoking ? revoke(revoking) : undefined)}
        title={revoking ? `Revoke the link for ${revoking.label}?` : ""}
        confirmLabel="Revoke link"
      >
        Whoever has the link can no longer open it. Anyone who already opened it may still have the value: rotate the
        secret if that matters.
      </ConfirmDialog>
    </section>
  );
}

/**
 * The page a share link opens (`#/s/<key>`), signed in or not. The value is opened in this browser with the key from
 * the link; opening counts a view, so it waits for the person to ask.
 */
export function SharedLinkPage({ client, linkKey }: { client?: Client; linkKey: string }) {
  const [state, setState] = useState<
    | { at: "ready" }
    | { at: "opening" }
    | { at: "open"; label: string; value: string; expires: number; viewsLeft: number }
    | { at: "gone" }
  >({ at: "ready" });
  const reveal = () => {
    if (!client) return setState({ at: "gone" });
    setState({ at: "opening" });
    openSharedLink(client, linkKey).then(
      (r) => {
        // The key leaves the address bar: a reload or a shared screen cannot use the link again.
        history.replaceState(null, "", location.pathname);
        setState({ at: "open", ...r });
      },
      () => setState({ at: "gone" }),
    );
  };
  return (
    <main className="grid min-h-svh place-items-center bg-background p-6">
      <Card variant="panel" className="w-full max-w-lg gap-4 p-6">
        <Wordmark className="h-6 w-auto self-start" />
        {state.at === "open" ? (
          <>
            <div className="grid gap-1">
              <h1 className="m-0 text-lg font-semibold">{state.label}</h1>
              <p className="m-0 text-[13px] text-muted-foreground">
                {state.viewsLeft === 0
                  ? "This was its last view: the link opens nothing from now on."
                  : `The link opens ${state.viewsLeft} more ${state.viewsLeft === 1 ? "time" : "times"}, until ${new Date(state.expires * 1000).toLocaleString()}.`}
              </p>
            </div>
            <SecretValue value={state.value} label={state.label} className="w-full" />
            <p className="m-0 flex gap-2 text-[13px] text-muted-foreground">
              <Icon name="lock" />
              Opened in this browser with the key in your link. Locksmith never had it. Copy it somewhere safe now.
            </p>
          </>
        ) : state.at === "gone" ? (
          <EmptyState kind="no-results" title="This link opens nothing">
            It expired, ran out of views, was revoked, or is not a whole link. Ask whoever sent it for a new one.
          </EmptyState>
        ) : (
          <>
            <div className="grid gap-1">
              <h1 className="m-0 text-lg font-semibold">Someone shared a secret with you</h1>
              <p className="m-0 text-[13px] text-muted-foreground">
                The link may open only once. Show it when you are ready to copy it.
              </p>
            </div>
            <Button type="button" className="self-start" onClick={reveal} disabled={state.at === "opening"}>
              {state.at === "opening" && <Spinner />}
              {state.at === "opening" ? "Opening…" : "Show the secret"}
            </Button>
          </>
        )}
      </Card>
    </main>
  );
}
