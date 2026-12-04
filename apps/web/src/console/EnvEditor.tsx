import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { Card } from "@locksmith-hq/ui/card";
import { Input } from "@locksmith-hq/ui/input";
import { useState } from "react";
import type { DefaultEnv } from "./data";
import { RowActions } from "@locksmith-hq/ui/row-actions";

/**
 * The workspace's default environments: the list a new project starts with. Add, remove, reorder and tag production.
 * Each change is handed to `save` as the whole new list; the list keeps at least one environment.
 */
export function EnvEditor({
  envs,
  save,
  href,
}: {
  envs: DefaultEnv[];
  save: (next: DefaultEnv[]) => void;
  /** Makes each environment a link to its own page. */
  href?: (env: string) => string;
}) {
  const [gone, setGone] = useState<string | null>(null);
  // The add row is not a <form>: the page this can sit in may be one, and forms cannot nest.
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-");
    if (v && !envs.some((e) => e.name === v)) save([...envs, { name: v, production: false }]);
    setDraft("");
  };
  const move = (i: number, by: number) => {
    const next = [...envs];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    save(next);
  };
  return (
    <Card variant="panel" className="panel form mb-4">
      <h2>Default environments</h2>
      <p className="text-muted-foreground">
        Every new project starts with these, in this order. Changing the list does not change projects that already
        exist: each project keeps its own environments.
      </p>
      <ul className="my-3 p-0 list-none">
        {envs.map((e, i) => (
          <li key={e.name} className="flex min-h-[34px] items-center gap-2.5 border-t border-border first:border-t-0">
            {href ? (
              <a className="mono ls-link" href={href(e.name)}>
                {e.name}
              </a>
            ) : (
              <span className="mono">{e.name}</span>
            )}
            {e.production && <Badge className="tag-prod">Production</Badge>}
            <span className="ml-auto" />
            <RowActions
              name={e.name}
              actions={[
                ...(href ? [{ label: "Open page", run: () => (location.hash = href(e.name)) }] : []),
                {
                  label: e.production ? "Remove production tag" : "Tag as production",
                  run: () => save(envs.map((x) => (x === e ? { ...x, production: !x.production } : x))),
                },
                ...(i > 0 ? [{ label: "Move up", run: () => move(i, -1) }] : []),
                ...(i < envs.length - 1 ? [{ label: "Move down", run: () => move(i, 1) }] : []),
                ...(envs.length > 1 ? [{ label: "Remove", danger: true, run: () => setGone(e.name) }] : []),
              ]}
            />
          </li>
        ))}
      </ul>
      {gone && (
        <Alert variant="destructive">
          <AlertDescription>
            New projects will not get {gone}. Projects that have it keep it, with its secrets.
            <Button
              variant="destructive"
              size="sm"
              type="button"
              style={{ marginLeft: "auto" }}
              onClick={() => {
                save(envs.filter((e) => e.name !== gone));
                setGone(null);
              }}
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
  );
}
