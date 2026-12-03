// Workspace settings. Kept to what an owner actually changes: the name and icon, how people sign in, getting data
// out, and deleting the workspace. On a control plane the name, the icon and the audit export are real; sign-in
// methods and the second step are set on the sign-in service for every workspace, so they are shown, not switched.
import { Alert, AlertDescription } from "@locksmith-hq/ui/alert";
import { Card } from "@locksmith-hq/ui/card";
import { Switch, warn } from "./kit";
import { Button } from "@locksmith-hq/ui/button";
import { Input } from "@locksmith-hq/ui/input";
import { useState } from "react";
import * as seed from "./data";
import { saveFile } from "./audit-export";
import { write } from "./live";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { FEATURES, GateBadge, useLocked, type Feature } from "./plans";
import "./settings.css";

const START = { name: "", password: true, google: true, github: true, twoStep: true };
type S = typeof START;
type Flag = { [K in keyof S]: S[K] extends boolean ? K : never }[keyof S];

// A setting that not every plan has: its switch or button when the plan includes it, and the way to get it
// when it does not. The row is always shown, so people can see the feature exists.
function Paid({ feature, action }: { feature: Feature; action: string }) {
  const f = FEATURES[feature];
  return useLocked(feature) ? (
    <Button asChild variant="outline" size="sm">
      {f.plan === "Enterprise" ? (
        <a href="mailto:sales@locksmith.example">Talk to us</a>
      ) : (
        <a href="#/upgrade">Upgrade</a>
      )}
    </Button>
  ) : (
    <Button variant="outline" size="sm" type="button">
      {action}
    </Button>
  );
}

const Row = ({
  title,
  about,
  needs,
  children,
}: {
  title: string;
  about?: string;
  /** The feature this row needs; its plan is shown beside the title while the plan lacks it. */
  needs?: Feature;
  children: React.ReactNode;
}) => (
  <div className="set-row">
    <div>
      <b>{title}</b> {needs && <GateBadge feature={needs} />}
      {about && <p>{about}</p>}
    </div>
    <div className="set-ctl min-w-0 flex-[0_1_auto] text-right">{children}</div>
  </div>
);

const ICON_TYPES = ["image/png", "image/jpeg", "image/svg+xml", "image/webp"];
// The control plane keeps the icon as a data URL on the workspace (migration 0033), so it stays small.
const ICON_MAX = 64 * 1024;
/** A region code as people read it. */
const REGIONS: Record<string, string> = {
  "us-east-1": "United States",
  "us-west-2": "United States (West)",
  "eu-west-1": "Ireland",
  "eu-central-1": "Germany",
  "il-central-1": "Israel",
};
const regionLabel = (code: string) => (REGIONS[code] ? `${REGIONS[code]} (${code})` : code);

export function Settings({ ws, say }: { ws: seed.Workspace; say: (note: string) => void }) {
  const { name, org } = ws;
  const first: S = { ...START, name };
  const [saved, setSaved] = useState(first);
  const [s, setS] = useState(first);
  const [confirm, setConfirm] = useState("");
  const [iconProblem, setIconProblem] = useState("");
  // The icon is kept as a data URL on the workspace; saying so redraws the console, so the selector shows it at once.
  const upload = (file: File | undefined) => {
    if (!file) return;
    if (!ICON_TYPES.includes(file.type)) return setIconProblem("Use a PNG, JPG, SVG or WebP image.");
    if (file.size > ICON_MAX) return setIconProblem("The image is over 64 KB.");
    const reader = new FileReader();
    reader.onload = () => {
      const icon = String(reader.result);
      write(
        (r) => r.setIcon(icon),
        () => {
          ws.icon = icon;
          setIconProblem("");
          say("Workspace icon updated");
        },
        setIconProblem,
      );
    };
    reader.readAsDataURL(file);
  };
  const removeIcon = () =>
    write(
      (r) => r.setIcon(null),
      () => {
        ws.icon = undefined;
        say("Workspace icon removed");
      },
      warn,
    );
  const [exporting, setExporting] = useState(false);
  const exportAudit = () => {
    setExporting(true);
    write(
      (r) => r.exportAudit(),
      (file) => {
        setExporting(false);
        if (!file) return say("The sample workspace has no audit ledger to export.");
        saveFile(file.name, file.text);
        say(
          file.broken === null
            ? `Exported ${file.events} audit events. Every event links to the one before it.`
            : `Exported ${file.events} audit events, but the chain does not link at event ${file.broken}. Tell your security team.`,
        );
      },
      (m) => {
        setExporting(false);
        warn(m);
      },
    );
  };
  // Sign-in methods live on the sign-in service, the same for every workspace: shown as they are, not switched.
  const fixed = seed.live.on;
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const set = <K extends keyof S>(k: K, v: S[K]) => setS((x) => ({ ...x, [k]: v }));
  const toggle = (k: Flag, label: string) => (
    <Switch label={label} checked={s[k]} disabled={fixed} onChange={(on) => set(k, on)} />
  );
  const noSignIn = !s.password && !s.google && !s.github;

  return (
    <form
      className="settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (noSignIn) return;
        // The control plane keeps the name only: with it, any other change here is refused, not half-saved.
        const beyondName = JSON.stringify({ ...s, name: saved.name }) !== JSON.stringify(saved);
        write(
          (r) => (beyondName ? r.unsupported("Saving these settings") : r.renameOrg(s.name.trim())),
          () => {
            setSaved(s);
            ws.name = s.name.trim() || ws.name;
            say("Settings saved");
          },
          warn,
        );
      }}
    >
      <div className="screen-head">
        <div>
          <h1>Settings</h1>
          <p className="lede">
            {org
              ? `The name of ${name} and how its people sign in.`
              : "Your personal workspace: its name and how you sign in."}
          </p>
        </div>
      </div>

      <Card variant="panel" className="panel block" role="region" aria-labelledby="set-general">
        <h2 id="set-general">General</h2>
        <Row
          title={org ? "Organization name" : "Workspace name"}
          about="Shown in the selector at the top right and on invoices."
        >
          <Input aria-label="Name" value={s.name} onChange={(e) => set("name", e.target.value)} required />
        </Row>
        <Row
          title="Icon"
          about="Your logo, shown beside the name in the workspace selector. PNG, JPG, SVG or WebP, up to 64 KB."
        >
          <span className="icon-ctl">
            <WorkspaceIcon w={{ name: s.name || name, icon: ws.icon }} />
            <Button asChild variant="outline" size="sm">
              <label>
                Upload
                <input
                  type="file"
                  accept={ICON_TYPES.join(",")}
                  className="sr-only"
                  aria-label="Upload a workspace icon"
                  onChange={(e) => upload(e.target.files?.[0])}
                />
              </label>
            </Button>
            {ws.icon && (
              <Button variant="ghost" size="sm" type="button" onClick={removeIcon}>
                Remove
              </Button>
            )}
            {iconProblem && (
              <span role="alert" className="icon-problem">
                {iconProblem}
              </span>
            )}
          </span>
        </Row>
        <Row
          title="Region"
          about="Where this workspace's data is stored. It is chosen when the workspace is created and cannot be changed."
        >
          <span className="set-fixed">{regionLabel(ws.region ?? "us-east-1")}</span>
        </Row>
      </Card>

      <Card variant="panel" className="panel block" role="region" aria-labelledby="set-signin">
        <h2 id="set-signin">Sign-in</h2>
        {fixed && (
          <p className="text-muted-foreground">
            These are set on the sign-in service for every workspace for now, so they cannot be changed here yet.
          </p>
        )}
        <Row title="Email and password">{toggle("password", "Allow email and password")}</Row>
        <Row title="Google">{toggle("google", "Allow Google sign-in")}</Row>
        <Row title="GitHub">{toggle("github", "Allow GitHub sign-in")}</Row>
        <Row
          title="Require a second step"
          about="A code from an authenticator app after the password. Google and GitHub sign-ins use their own second step."
        >
          {toggle("twoStep", "Require a second step")}
        </Row>
        <Row title="Single sign-on" about={FEATURES.sso.about} needs="sso">
          <Paid feature="sso" action="Set up" />
        </Row>
        <Row title="User provisioning" about={FEATURES.scim.about} needs="scim">
          <Paid feature="scim" action="Set up" />
        </Row>
        {noSignIn && (
          <Alert variant="destructive">
            <AlertDescription>Every sign-in method is off. Turn one on, or nobody can sign in.</AlertDescription>
          </Alert>
        )}
      </Card>

      <Card variant="panel" className="panel block" role="region" aria-labelledby="set-audit">
        <h2 id="set-audit">Audit</h2>
        <Row
          title="Audit file export"
          about="Export the audit ledger as a file, with its proof that nothing was changed. In every plan."
        >
          <Button variant="outline" size="sm" type="button" onClick={exportAudit} disabled={exporting}>
            {exporting ? "Exporting…" : "Export"}
          </Button>
        </Row>
        <Row title="Audit streaming" about={FEATURES.streaming.about} needs="streaming">
          <Paid feature="streaming" action="Set up" />
        </Row>
      </Card>

      <Card variant="panel" className="panel danger-zone block" role="region" aria-labelledby="set-danger">
        <h2 id="set-danger">Delete {org ? "this organization" : "this workspace"}</h2>
        <p className="text-muted-foreground">
          {seed.live.on
            ? `Deleting closes ${name} at once: nobody can open it and its agents stop. Its data is kept, then removed for good after the retention period that regulations require. It can be deleted once it holds no secrets, and your personal workspace cannot be deleted.`
            : `Deletes every project, secret, grant and connection in ${name}. Agents lose access at once. This cannot be undone, so export what you need first.`}
        </p>
        <div className="set-form flex flex-wrap items-center gap-2" style={{ marginTop: 12 }}>
          <Input
            aria-label={`Type ${name} to confirm`}
            placeholder={`Type ${name} to confirm`}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="off"
          />
          <Button
            variant="destructive"
            type="button"
            disabled={confirm !== name}
            onClick={() =>
              write(
                (r) => r.deleteOrg(),
                () => {}, // on sample data there is nothing to delete
                warn,
              )
            }
          >
            Delete {name}
          </Button>
        </div>
      </Card>

      {dirty && (
        <div className="savebar" role="status">
          <span>You have unsaved changes.</span>
          <Button variant="ghost" type="button" onClick={() => setS(saved)}>
            Discard
          </Button>
          <Button type="submit" disabled={noSignIn}>
            Save changes
          </Button>
        </div>
      )}
    </form>
  );
}
