import { afterEach, describe, expect, it } from "vitest";
import { lacks, livePlan, setLivePlan } from "./plans";

const entitlements = (id: string, features: string[]) => ({
  plan: { id },
  features,
  limits: { users: null, projects: null },
});

describe("lacks", () => {
  afterEach(() => setLivePlan(null));

  it("follows the catalog's order without an answer from the API", () => {
    expect(lacks("Free", "groups")).toBe(true);
    expect(lacks("Team", "groups")).toBe(false);
    expect(lacks("Team", "dynamic")).toBe(true);
  });

  it("follows the features the API reports for the workspace's plan", () => {
    setLivePlan(entitlements("team", ["groups", "notification_channels"]));
    expect(livePlan.id).toBe("Team");
    expect(lacks("Team", "groups")).toBe(false);
    expect(lacks("Team", "channels")).toBe(false);
    // The catalog puts rotation in Team, but this workspace's plan does not include it: the API would refuse it.
    expect(lacks("Team", "rotation")).toBe(true);
  });

  it("keeps a Free workspace locked", () => {
    setLivePlan(entitlements("free", []));
    expect(lacks("Free", "groups")).toBe(true);
    expect(lacks("Free", "approvals")).toBe(true);
  });
});
