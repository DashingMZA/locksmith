// The environments of one project. They are the project's own: copied from the workspace's default environments
// when the project was made, then added, removed and tagged here (Doppler's model). Any environment can be tagged
// production; production ones are marked wherever the console names them.
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { Card } from "@locksmith-hq/ui/card";
import { Input } from "@locksmith-hq/ui/input";
import { useState } from "react";
import { toast } from "sonner";
import * as seed from "./data";
import { write } from "./live";
import { RowActions } from "@locksmith-hq/ui/row-actions";
import { Head, warn } from "./kit";

const without = (xs: string[], x: string) => xs.filter((v) => v !== x);

export function ProjectEnvironments({ p }: { p: seed.Project }) {
  const [, redraw] = useState(0);
  const [gone, setGone] = useState<string | null>(null);
  // Taking the tag off a production environment asks first: its guards go with it.
  const [untag, setUntag] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const change = (f: () => void) => {
    f();
    redraw((n) => n + 1);
  };

  const remove = (e: string) =>
    write(
      (r) => r.deleteEnv(p.id, e),
      () =>
        change(() => {
          p.envs = without(p.envs, e);
          p.prod = without(p.prod, e);
          setGone(null);
          toast.success(`Removed ${e}`);
        }),
      warn,
    );
  const tag = (e: string, production: boolean) =>
    write(
      (r) => r.setProduction(p.id, e, production),
      () =>
        change(() => {
          p.prod = production ? [...p.prod, e] : without(p.prod, e);
          setUntag(null);
          toast.success(production ? `${e} is tagged production` : `${e} is no longer production`);
        }),
      warn,
    );
  const add = () => {
    const v = draft
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-");
    if (v && p.envs.includes(v)) warn(`${p.id} already has ${v}`);
    else if (v)
      write(
        (r) => r.createEnv(p.id, v),
        () =>
          change(() => {
            p.envs = [...p.envs, v];
            toast.success(`Added ${v}`);
          }),
        warn,
      );
    setDraft("");
  };

  return (
    <section>
      <Head
        title="Environments"
        sub={`What ${p.id} can keep secrets in. It started with the workspace's default environments; changes here are ${p.id}'s alone.`}
      />
      <Card variant="panel" className="panel form">
        <h2>Environments</h2>
        <p className="muted">
          Each environment holds its own set of secrets. Tag the ones that are production: they are marked everywhere,
          and access to them can be made to need a second person.
        </p>
        <ul className="plain my-4 flex flex-col gap-2.5 [&>li]:flex [&>li]:items-center [&>li]:gap-2.5">
          {p.envs.map((e) => {
            const prod = p.prod.includes(e);
            return (
              <li key={e}>
                <a className="mono ls-link" href={`#/secrets/${p.id}/secrets/${encodeURIComponent(e)}`}>
                  {e}
                </a>
                {prod && <Badge className="tag-prod">Production</Badge>}
                <span className="ml-auto" />
                <RowActions
                  name={e}
                  actions={[
                    {
                      label: "Open secrets",
                      run: () => (location.hash = `#/secrets/${p.id}/secrets/${encodeURIComponent(e)}`),
                    },
                    prod
                      ? { label: "Remove production tag", run: () => setUntag(e) }
                      : { label: "Tag as production", run: () => tag(e, true) },
                    ...(p.envs.length > 1 ? [{ label: "Remove", danger: true, run: () => setGone(e) }] : []),
                  ]}
                />
              </li>
            );
          })}
        </ul>
        {untag && (
          <Alert>
            <AlertDescription>
              Take the production tag off {untag}? It stops being marked as production, and the second-person rule for
              production no longer covers it.
              <Button size="sm" type="button" style={{ marginLeft: "auto" }} onClick={() => tag(untag, false)}>
                Remove tag
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => setUntag(null)}>
                Keep it production
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {gone && (
          <Alert variant="destructive">
            <AlertDescription>
              Removing {gone} deletes every secret in it and the access agents have to them.
              <Button
                variant="destructive"
                size="sm"
                type="button"
                style={{ marginLeft: "auto" }}
                onClick={() => remove(gone)}
              >
                Remove {gone}
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => setGone(null)}>
                Keep
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-2 [&_[data-slot=input]]:max-w-xs">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            aria-label="New environment name"
            placeholder="preview"
            autoComplete="off"
            spellCheck={false}
          />
          <Button variant="outline" size="sm" type="button" onClick={add}>
            Add environment
          </Button>
        </div>
      </Card>
    </section>
  );
}
