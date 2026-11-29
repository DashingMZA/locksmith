import { expect, test } from "vitest";
import type { Client } from "@locksmith/control-plane-client";
import * as seed from "./data";
import { load } from "./live";

const at = "2026-11-01T00:00:00Z";
const stamp = { created_at: at, updated_at: at };

test("load replaces the sample rows with the control plane's and drops what it cannot serve", async () => {
  const api = {
    getOrg: async () => ({ id: "o1", name: "Real Org", region: "eu", ...stamp }),
    listProjects: async () => [{ id: "p1", name: "shop", description: "The shop", ...stamp }],
    listEnvironments: async () => [{ id: "e1", project_id: "p1", name: "prod", description: "", ...stamp }],
    listSecrets: async () => [
      { id: "s1", project_id: "p1", environment_id: "e1", name: "DB_URL", description: "", version_count: 3, ...stamp },
    ],
    listAgents: async () => [{ id: "a1", name: "ci", description: "CI runner", ...stamp }],
    listGrants: async () => [
      { id: "g1", agent_id: "a1", secret_id: "s1", secret_name: "DB_URL", mode: "relay", created_at: at },
    ],
    listAuditEvents: async () => ({
      items: [
        {
          id: "1",
          seq: 7,
          at,
          kind: "relay.denied",
          actor: "ci",
          target: "shop/prod/DB_URL",
          outcome: "denied_policy",
          digest: "abcdef0123456789",
          prev_digest: "",
          attrs: {},
        },
      ],
    }),
  } as unknown as Client;

  await load(api, "o1");

  expect(seed.workspaces).toEqual([{ name: "Real Org", org: true, sub: "eu" }]);
  expect(seed.projects.map((p) => [p.id, p.description, p.envs])).toEqual([["shop", "The shop", ["prod"]]]);
  expect(seed.secrets).toEqual([
    {
      id: "s1",
      project: "shop",
      env: "prod",
      name: "DB_URL",
      version: 3,
      updated: 1793491200,
      lastUsed: null,
      grants: [{ agent: "ci", expires: null }],
    },
  ]);
  expect(seed.agents.map((a) => a.name)).toEqual(["ci"]);
  // An outcome the console does not know is shown as a denial, never as a success.
  expect(seed.events).toMatchObject([{ seq: 7, label: "relay.denied", outcome: "denied", digest: "abcdef01" }]);
  expect([seed.sessions, seed.shares, seed.connections, seed.groups, Object.keys(seed.projectMembers)]).toEqual([
    [],
    [],
    [],
    [],
    [],
  ]);
  expect(seed.members).toHaveLength(1);
});
