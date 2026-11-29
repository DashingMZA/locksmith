// Real data for the console. `load` reads the control plane once, before the first render, and replaces the sample
// rows in ./data with what it returns; the pages keep reading ./data. Sample rows for things the API cannot serve
// yet (sessions, members, groups, sharing, integrations) are removed, so nothing invented sits next to real data.
// shortcut: reads only, once per page load: creating or changing something in the console still changes only the
// page's own copy. Upgrade when the pages call the client themselves.
import type { Client } from "@locksmith/control-plane-client";
import * as seed from "./data";
import { NOW } from "./time";

const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const put = <T>(into: T[], rows: T[]) => void into.splice(0, into.length, ...rows);

export async function load(api: Client, orgId: string): Promise<void> {
  const [org, projects, agents, audit] = await Promise.all([
    api.getOrg(orgId),
    api.listProjects(),
    api.listAgents(),
    api.listAuditEvents({ limit: 100 }),
  ]);
  const envs = await Promise.all(projects.map((p) => api.listEnvironments(p.id)));
  const grants = (await Promise.all(agents.map((a) => api.listGrants(a.id)))).flat();
  const agentName = new Map(agents.map((a) => [a.id, a.name]));
  const secrets = await Promise.all(
    projects.flatMap((p, i) =>
      envs[i]!.map(async (e) =>
        (await api.listSecrets(p.id, e.id)).map((s): seed.Secret => ({
          id: s.id,
          project: p.name,
          env: e.name,
          name: s.name,
          version: s.version_count,
          updated: secs(s.updated_at),
          lastUsed: null, // the API does not report it
          grants: grants
            .filter((g) => g.secret_id === s.id)
            .map((g) => ({
              agent: agentName.get(g.agent_id) ?? g.agent_id,
              expires: g.expires_at ? secs(g.expires_at) : null,
            })),
        })),
      ),
    ),
  );

  // The API has no organization-wide environments: every environment belongs to its project.
  put(seed.defaults.envs, []);
  put(
    seed.projects,
    projects.map((p, i) =>
      Object.assign(seed.newProject(p.name), { description: p.description, own: envs[i]!.map((e) => e.name) }),
    ),
  );
  put(seed.secrets, secrets.flat());
  put(
    seed.agents,
    agents.map((a) => ({
      name: a.name,
      description: a.description,
      icon: "s_claude" as const,
      machine: "",
      enrolled: secs(a.created_at),
      lastSeen: secs(a.updated_at), // shortcut: the API has no last-seen time; this is the last change to the agent
    })),
  );
  put(
    seed.events,
    audit.items.map((e) => ({
      seq: e.seq,
      at: secs(e.at),
      label: e.kind,
      target: e.target ?? "",
      actor: e.actor,
      // Anything that is not a plain success reads as a denial, never as a success.
      outcome: e.outcome === "ok" ? "ok" : e.outcome === "redaction_failed" ? "redaction_failed" : "denied",
      digest: e.digest.slice(0, 8),
    })),
  );
  put(seed.workspaces, [{ name: org.name, org: true, sub: org.region }]);
  // shortcut: with the dev org header there is no signed-in user, so the one member is a placeholder for the viewer.
  put(seed.members, [{ name: "You", email: "", role: "Owner", team: "", seen: NOW }]);
  put(seed.sessions, []);
  put(seed.shares, []);
  put(seed.connections, []);
  put(seed.groups, []);
  for (const k of Object.keys(seed.projectMembers)) delete seed.projectMembers[k];
}
