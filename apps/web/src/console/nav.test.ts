import { expect, test } from "vitest";
import { current, navModel, type NavInput } from "./nav";
import { products, spaces } from "./data";

const input = (over: Partial<NavInput> = {}): NavInput => ({
  spaces,
  products: products.map((p) => ({ ...p, planned: !p.href })),
  project: "acme-api",
  projectAdmin: true,
  isAdmin: true,
  ...over,
});
const at = (hash: string, over?: Partial<NavInput>) => current(navModel(input(over)), hash.split("/").filter(Boolean));
const where = (hash: string, over?: Partial<NavInput>) => {
  const h = at(hash, over);
  return h && [h.product?.name, h.page.label, h.section.label];
};
const tabs = (product: string, page: string, over?: Partial<NavInput>) => {
  const n = navModel(input(over));
  const p = [...n.products, ...n.planned, n.workspace].find((x) => x.id === product);
  return p?.pages.find((x) => x.label === page)?.sections.map((s) => s.href);
};

test("Agent Gateway: Sessions holds Sessions and Activity, the rest are one-section pages", () => {
  expect(tabs("access", "Sessions")).toEqual(["#/access/sessions", "#/access/activity"]);
  for (const p of ["Agents", "Grants", "Bindings", "Settings"]) expect(tabs("access", p)).toHaveLength(1);
  expect(where("access/activity")).toEqual(["Agent Gateway", "Sessions", "Activity"]);
  expect(where("access")).toEqual(["Agent Gateway", "Sessions", "Sessions"]);
  expect(where("access/sessions/s-1")).toEqual(["Agent Gateway", "Sessions", "Sessions"]);
  expect(where("access/activity/session/s-1")).toEqual(["Agent Gateway", "Sessions", "Activity"]);
  expect(where("access/agents/claude")).toEqual(["Agent Gateway", "Agents", "Agents"]);
});

test("a project in scope: its pages and their tabs keep today's addresses", () => {
  const p = (t: string) => `#/secrets/acme-api/${t}`;
  expect(tabs("secrets", "Secrets")).toEqual([p("secrets"), p("history"), p("activity")]);
  expect(tabs("secrets", "Lifecycle")).toEqual([p("rotation"), p("syncs"), p("dynamic")]);
  expect(tabs("secrets", "Secret sharing")).toEqual([p("sharing")]);
  expect(tabs("secrets", "Access")).toEqual([p("access"), p("members"), p("machines"), p("approvals")]);
  expect(navModel(input()).projectSettings?.sections.map((s) => s.href)).toEqual([
    "#/projects/acme-api/environments",
    "#/projects/acme-api/settings",
  ]);
  expect(where("secrets/acme-api/rotation")).toEqual(["Secret Management", "Lifecycle", "Rotation"]);
  expect(where("projects/acme-api/settings")).toEqual(["Administration", "Project settings", "Settings"]);
  expect(where("projects")).toEqual(["Administration", "Projects", "Projects"]);
  expect(where("secrets/acme-api/syncs")).toEqual(["Secret Management", "Lifecycle", "Syncs"]);
  expect(where("secrets/acme-api")).toEqual(["Secret Management", "Secrets", "Secrets"]);
  expect(where("secrets/acme-api/secrets/prod")).toEqual(["Secret Management", "Secrets", "Secrets"]);
});

test("not a project admin: no Project settings, and Access lists only what they open", () => {
  const dev = { projectAdmin: false };
  const pages = navModel(input(dev))
    .products.find((x) => x.id === "secrets")!
    .pages.map((p) => p.label);
  expect(pages).toEqual(["Secrets", "Lifecycle", "Secret sharing", "Access"]);
  expect(navModel(input(dev)).projectSettings).toBeUndefined();
  expect(tabs("secrets", "Access", dev)).toEqual(["#/secrets/acme-api/access", "#/secrets/acme-api/approvals"]);
});

test("all projects in scope: Secret Management lists only Secrets and Secret sharing", () => {
  const all = { project: undefined };
  const sm = navModel(input(all)).products.find((x) => x.id === "secrets")!;
  expect(sm.pages.map((p) => p.label)).toEqual(["Secrets", "Secret sharing"]);
  expect(tabs("secrets", "Secrets", all)).toEqual(["#/secrets", "#/sm/overview", "#/sm/activity"]);
  expect(where("secrets", all)).toEqual(["Secret Management", "Secrets", "Secrets"]);
  expect(where("sm/activity", all)).toEqual(["Secret Management", "Secrets", "Activity"]);
  expect(where("sharing", all)).toEqual(["Secret Management", "Secret sharing", "Secret sharing"]);
  expect(sm.href).toBe("#/secrets");
});

test("planned products: one page per section, under their own list", () => {
  const n = navModel(input());
  expect(n.products.map((p) => p.id)).toEqual(["access", "secrets"]);
  expect(n.planned.map((p) => p.id)).toEqual(["certs", "keys", "broker", "scan"]);
  expect(tabs("certs", "Authorities")).toEqual(["#/app/certs/authorities"]);
  expect(where("app/certs")).toEqual(["Certificates", "Certificates", "Certificates"]);
  expect(where("app/keys/clients")).toEqual(["KMS", "Clients", "Clients"]);
});

test("Administration: admin pages only for admins", () => {
  const labels = (isAdmin: boolean) => navModel(input({ isAdmin })).workspace.pages.map((p) => p.label);
  expect(labels(false)).toEqual(["Integrations", "MCP"]);
  expect(labels(true)).toEqual([
    "Integrations",
    "MCP",
    "User Management",
    "Projects",
    "Environments",
    "Plan and billing",
    "Activity",
    "Settings",
  ]);
  expect(where("members/user/bob%40example.com")).toEqual(["Administration", "User Management", "User Management"]);
  expect(where("projects/new")).toEqual(["Administration", "Projects", "Projects"]);
});

test("Home and Notifications have no product; pages outside the menu have no place", () => {
  expect(at("")?.section.id).toBe("home");
  expect(at("notifications")?.product).toBeUndefined();
  for (const h of ["account", "upgrade", "switch/1", "welcome", "hub-extension"]) expect(at(h)).toBeUndefined();
});

test("every section belongs to exactly one page", () => {
  const count = (pages: { sections: { id: string }[] }[]) => pages.flatMap((p) => p.sections.map((s) => s.id));
  const check = (space: string, pages: { sections: { id: string }[] }[]) => {
    const ids = count(pages);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(spaces[space]!.map(([t]) => t).sort());
  };
  const n = navModel(input());
  for (const p of [...n.products, ...n.planned])
    check(p.id, p.id === "secrets" ? [...p.pages, n.projectSettings!] : p.pages);
  check("secrets-lobby", navModel(input({ project: undefined })).products.find((x) => x.id === "secrets")!.pages);
});
