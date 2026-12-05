// Gateway bindings (GW-1): which secret the cloud gateway may send to which upstream, and how it injects it.
// Owners and admins change them; the gateway reads a change within 10 seconds. A binding never holds a secret
// value: the value field says where `{secret}` goes.
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { Card } from "@locksmith-hq/ui/card";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import { Input } from "@locksmith-hq/ui/input";
import { Label } from "@locksmith-hq/ui/label";
import { RowActions } from "@locksmith-hq/ui/row-actions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { useState } from "react";
import { Dropdown, Option } from "../../Dropdown";
import { write } from "../live";
import { Empty, Head, Icon, NOW, Switch, ago, type PageProps, type Pages, warn } from "../kit";
import {
  type Binding,
  type BindingKind,
  type Fields,
  KINDS,
  blankFields,
  fieldsOf,
  kindLabel,
  problem,
  sourceLabel,
  specOf,
  targetOf,
  usageFrom,
  usageOf,
  useBindings,
} from "./bindings-data";
import { label, useReqs, useSecrets } from "./gateway-data";
import "./gateway.css";

const FIELD =
  "field flex flex-col items-stretch gap-1.5 text-[13px] leading-5 font-semibold text-foreground [&_[data-slot=select-trigger]]:w-full";

function Text({
  name,
  value,
  onChange,
  placeholder,
  mono = true,
}: {
  name: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
}) {
  return (
    <Label className={FIELD}>
      {name}
      <Input
        className={mono ? "mono w-full" : "w-full"}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </Label>
  );
}

/** The add and edit form. The kind is fixed once a binding exists. */
function BindingForm({
  start,
  editing,
  onSave,
  onCancel,
}: {
  start: Fields;
  editing: boolean;
  onSave: (f: Fields) => void;
  onCancel: () => void;
}) {
  const [secs] = useSecrets();
  const [f, setF] = useState(start);
  const [shown, setShown] = useState<string | null>(null);
  const set = (p: Partial<Fields>) => {
    setF((x) => ({ ...x, ...p }));
    setShown(null);
  };
  const title = editing ? `Edit ${start.name}` : "Add a binding";
  return (
    <Card variant="panel" className="panel form mb-4">
      <form
        className="contents"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          const why = problem(f);
          if (why) setShown(why);
          else onSave(f);
        }}
      >
        <h2>{title}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label className={FIELD}>
            Kind
            <Dropdown value={f.kind} disabled={editing} onChange={(v) => set({ kind: v as BindingKind })}>
              {KINDS.map(([k, l]) => (
                <Option key={k} value={k}>
                  {l}
                </Option>
              ))}
            </Dropdown>
          </Label>
          <Text name="Name" value={f.name} placeholder="stripe" onChange={(name) => set({ name })} />
          <Label className={`${FIELD} sm:col-span-2`}>
            Secret
            <Dropdown value={f.secretId || undefined} onChange={(secretId) => set({ secretId })}>
              {secs.map((s) => (
                <Option key={s.id} value={s.id}>
                  {label(s)}
                </Option>
              ))}
            </Dropdown>
          </Label>
          {f.kind === "http" && (
            <>
              <Text
                name="Origin"
                value={f.origin}
                placeholder="https://api.example.com"
                onChange={(origin) => set({ origin })}
              />
              <Text name="Header" value={f.header} onChange={(header) => set({ header })} />
              <Text name="Value" value={f.template} onChange={(template) => set({ template })} />
            </>
          )}
          {f.kind === "mcp" && (
            <>
              <Text
                name="URL"
                value={f.url}
                placeholder="https://mcp.example.com/mcp"
                onChange={(url) => set({ url })}
              />
              <Label className={FIELD}>
                Tools without a rule
                <Dropdown value={f.decision} onChange={(v) => set({ decision: v as Fields["decision"] })}>
                  <Option value="hide">Hidden</Option>
                  <Option value="allow">Allowed</Option>
                  <Option value="deny">Listed, calls refused</Option>
                  <Option value="hold">Need approval</Option>
                </Dropdown>
              </Label>
              <Text name="Header" value={f.header} onChange={(header) => set({ header })} />
              <Text name="Value" value={f.template} onChange={(template) => set({ template })} />
            </>
          )}
          {f.kind === "git" && (
            <>
              <Text name="Host" value={f.host} placeholder="github.com" onChange={(host) => set({ host })} />
              <Text
                name="Repositories"
                value={f.repoPrefix}
                placeholder="owner or owner/repo"
                onChange={(repoPrefix) => set({ repoPrefix })}
              />
              <div className="flex items-center gap-3 text-[13px]">
                <Switch label="Allow push" checked={f.push} onChange={(push) => set({ push })} />
                Allow push as well as clone and fetch
              </div>
            </>
          )}
          {f.kind === "aws" && (
            <>
              <Text
                name="Role ARN"
                value={f.roleArn}
                placeholder="arn:aws:iam::123456789012:role/deploy"
                onChange={(roleArn) => set({ roleArn })}
              />
              <Text name="Region" value={f.region} onChange={(region) => set({ region })} />
              <div className="flex items-center gap-3 text-[13px]">
                <Switch label="Hand credentials to the agent" checked={f.vend} onChange={(vend) => set({ vend })} />
                Hand short-lived credentials to the agent (off: the gateway signs its calls)
              </div>
            </>
          )}
        </div>
        <p className="hint">{KINDS.find(([k]) => k === f.kind)?.[2]} The value never leaves the gateway.</p>
        {shown && (
          <p className="gw-warn" role="alert">
            <Icon name="alert" />
            {shown}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit">{editing ? "Save" : "Add binding"}</Button>
          <Button variant="ghost" type="button" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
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
        <BindingForm
          start={blankFields(secs[0]?.id ?? "")}
          editing={false}
          onSave={add}
          onCancel={() => setOpen(null)}
        />
      )}
      {editing && (
        <BindingForm
          key={editing.id}
          start={fieldsOf(editing)}
          editing
          onSave={(f) => save(editing, f)}
          onCancel={() => setOpen(null)}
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
                      <Badge variant="secondary">{kindLabel(b.kind)}</Badge>
                    </TableCell>
                    <TableCell className="mono">{targetOf(b)}</TableCell>
                    <TableCell className="mono">{secretName(b.spec["secret_id"])}</TableCell>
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
