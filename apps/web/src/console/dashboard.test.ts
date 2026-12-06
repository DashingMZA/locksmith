import { expect, test } from "vitest";
import { dashboardOf } from "./Dashboard";
import type { Secret, Session } from "./data";

const now = 1_800_000_000;
const h = 3600;
const d = 24 * h;
const session = (agent: string, started: number, state: Session["state"] = "active"): Session => ({
  id: `${agent}-${started}`,
  agent,
  project: "p",
  env: "prod",
  secrets: [],
  started,
  expires: started + 900,
  state,
});
const secret = (project: string, updated: number, lastUsed: number | null, grants: Secret["grants"] = []): Secret => ({
  id: `${project}-${updated}`,
  project,
  env: "prod",
  name: "K",
  version: 1,
  updated,
  lastUsed,
  grants,
});

const data = dashboardOf({
  now,
  agents: [],
  sessions: [session("a", now - 60), session("a", now - 2 * h, "expired"), session("b", now - 30 * h, "revoked")],
  secrets: [
    secret("api", now - 2 * d, now - h, [
      { agent: "a", expires: now + 2 * h },
      { agent: "b", expires: null },
    ]),
    secret("api", now - 40 * d, null, [{ agent: "a", expires: now + 3 * d }]),
    secret("web", now - 100 * d, now - 31 * d),
  ],
});

test("counts what is live, today and idle", () => {
  expect(data.live).toBe(1);
  expect(data.agentsLive).toBe(1);
  expect(data.today).toBe(2);
  expect(data.secrets).toBe(3);
  expect(data.projects).toBe(2);
  expect(data.grants).toBe(3);
  expect(data.expiringSoon).toBe(1);
  expect(data.idle).toBe(2);
});

test("sessions per hour: 24 bars, newest last, only the last day", () => {
  expect(data.perHour).toHaveLength(24);
  expect(data.perHour.at(-1)!.count).toBe(1);
  expect(data.perHour.at(-3)!.count).toBe(1);
  expect(data.perHour.reduce((n, x) => n + x.count, 0)).toBe(2);
});

test("ranked and aged series", () => {
  expect(data.byProject).toEqual([
    { name: "api", count: 2 },
    { name: "web", count: 1 },
  ]);
  expect(data.byAgent).toEqual([
    { name: "a", count: 2 },
    { name: "b", count: 1 },
  ]);
  expect(data.ages.map((a) => a.count)).toEqual([1, 0, 1, 1]);
});
