// Agent Gateway > Settings: only what the gateway really does, so nothing here is a switch that changes nothing.
// Pausing is real (the control plane's agent pause); token length and response redaction are fixed by the gateway;
// how access is decided is shown with a way to where it is changed.
import { useState } from "react";
import { Badge } from "@locksmith-hq/ui/badge";
import { Button } from "@locksmith-hq/ui/button";
import { Card } from "@locksmith-hq/ui/card";
import { ConfirmDialog } from "@locksmith-hq/ui/confirm-dialog";
import { SettingRow } from "@locksmith-hq/ui/setting-row";
import { blockOf } from "./AgentBlock";
import type { Agent, Secret } from "./data";
import { Head, Icon, plural } from "./kit";
import "./settings.css";

export interface GatewaySettingsDb {
  agents: Agent[];
  secrets: Secret[];
  paused: boolean;
  pause: () => void;
  resume: () => void;
}

export function GatewaySettings({ db }: { db: GatewaySettingsDb }) {
  const [asking, setAsking] = useState(false);
  const isPerson = (name: string) => db.agents.find((a) => a.name === name)?.profile?.type === "person";
  const people = db.agents.filter((a) => isPerson(a.name)).length;
  const services = db.agents.length - people;
  const blocked = db.agents.filter((a) => blockOf(a)).length;
  // Grants given to service agents: a person's agent mostly uses its person's access instead.
  const grants = db.secrets.reduce((n, s) => n + s.grants.filter((g) => !isPerson(g.agent)).length, 0);
  return (
    <section className="settings">
      <Head
        title="Settings"
        sub="How the gateway treats agents in this workspace, and the switch that stops them all."
      />

      <Card variant="panel" className="panel block" role="region" aria-labelledby="gw-access">
        <h2 id="gw-access">Who can use what</h2>
        <SettingRow
          title="A person's agent"
          about="Claude Code, Cursor and other tools a person connects use what that person may use, through their projects and role. A viewer's agent sees secret names only."
        >
          <Button asChild variant="outline" size="sm">
            <a href="#/access/agents">{plural(people, "agent")}</a>
          </Button>
        </SettingRow>
        <SettingRow
          title="A service agent"
          about="CI jobs and services you enroll use only the secrets they are given on the Grants page."
        >
          <Button asChild variant="outline" size="sm">
            <a href="#/access/grants">
              {plural(services, "agent")}, {plural(grants, "grant")}
            </a>
          </Button>
        </SettingRow>
        <SettingRow
          title="Blocked agents"
          about="Block one agent from its menu on the Agents page, for a while or until you unblock it. It stays signed in."
        >
          {blocked ? <Badge variant="destructive">{blocked} blocked</Badge> : <span className="set-fixed">None</span>}
        </SettingRow>
      </Card>

      <Card variant="panel" className="panel block" role="region" aria-labelledby="gw-tokens">
        <h2 id="gw-tokens">Tokens and responses</h2>
        <SettingRow
          title="Session length"
          about="An agent's token lasts 15 minutes. A short token limits what a stolen one can do, and the agent gets a new one with no extra step."
        >
          <span className="set-fixed">15 minutes, fixed</span>
        </SettingRow>
        <SettingRow
          title="Remove the credential from responses"
          about="The gateway strips the credential and its common encodings from every response before the agent sees it. If it cannot be sure, it withholds the response."
        >
          <span className="set-fixed">Always on</span>
        </SettingRow>
        <SettingRow title="Values" about="No agent is ever handed a secret value, whatever its grant.">
          <span className="set-fixed">Never sent</span>
        </SettingRow>
      </Card>

      <Card variant="panel" className="panel danger-zone block" role="region" aria-labelledby="gw-pause">
        <h2 id="gw-pause">Pause all agents</h2>
        <SettingRow
          title={db.paused ? "Agents are paused" : "Stop every agent at once"}
          about={
            db.paused
              ? "No agent can use the gateway until you resume. Grants and sign-ins are kept."
              : "Use it if you think an agent is doing something it should not. Within 10 seconds every agent is refused until you resume. Secrets, grants and sign-ins are kept, and people can still unlock and export."
          }
        >
          {db.paused ? (
            <Button type="button" onClick={db.resume}>
              <Icon name="unlock" />
              Resume agents
            </Button>
          ) : (
            <Button variant="destructive" type="button" onClick={() => setAsking(true)}>
              <Icon name="lock" />
              Pause all agents
            </Button>
          )}
        </SettingRow>
      </Card>

      <ConfirmDialog
        danger
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={db.pause}
        title="Pause every agent?"
        confirmLabel="Pause agents"
      >
        Within 10 seconds every agent in this workspace is refused, including new ones and live database sessions, until
        you resume. Unlocking and exporting your own secrets is not affected.
      </ConfirmDialog>
    </section>
  );
}
