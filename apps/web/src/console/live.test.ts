import { expect, test } from "vitest";
import { renderHook } from "@testing-library/react";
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
    listMcpTools: async () => [
      {
        layer: "hub",
        tool: "list_projects",
        description: "Lists projects.",
        enabled: false,
        default_enabled: true,
        overridden: true,
      },
      {
        layer: "agent",
        tool: "brand_new",
        description: "Not in the catalog.",
        enabled: true,
        default_enabled: true,
        overridden: false,
      },
    ],
    listMcpClients: async () => [
      {
        id: "c1",
        client_id: "x",
        client_name: "Cursor",
        layer: "hub",
        principal: "dana",
        first_seen_at: at,
        last_seen_at: at,
      },
      {
        id: "c2",
        client_id: "y",
        client_name: "Zed",
        layer: "agent",
        principal: "ci",
        first_seen_at: at,
        last_seen_at: at,
        revoked_at: at,
      },
    ],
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

  const platform = await import("./pages/platform-store");
  const { useHosts } = await import("./pages/gateway-data");
  const { result } = renderHook(
    () => [platform.useTools()[0], platform.useClients()[0], platform.useNotices()[0], useHosts()[0]] as const,
  );
  const [toolList, clientList, notices, hosts] = result.current;
  // The switch comes from the API, the kind from the catalog; the local layer's rows stay.
  expect(toolList.find((t) => t.id === "hub.list_projects")).toMatchObject({ on: false, kind: "read" });
  expect(toolList.find((t) => t.id === "agent.brand_new")).toMatchObject({ on: true, kind: "act" });
  expect(toolList.filter((t) => t.layer !== "local")).toHaveLength(2);
  expect(toolList.some((t) => t.layer === "local")).toBe(true);
  // A revoked client is not listed; an app the console does not know reads "Other".
  expect(clientList).toMatchObject([{ id: "c1", app: "Cursor", as: "dana" }]);
  expect([notices, hosts]).toEqual([[], []]);
});
