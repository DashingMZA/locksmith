import { describe, expect, it } from "vitest";
import { inProjectScope } from "./Sessions";

describe("inProjectScope", () => {
  it("keeps every session when all projects are in scope", () => {
    expect(inProjectScope({ project: "acme-api" }, undefined)).toBe(true);
  });
  it("keeps the picked project's sessions and drops another project's", () => {
    expect(inProjectScope({ project: "acme-api" }, "acme-api")).toBe(true);
    expect(inProjectScope({ project: "acme-web" }, "acme-api")).toBe(false);
  });
  it("keeps a session with no project (the agent MCP endpoint) in every project", () => {
    expect(inProjectScope({ project: "" }, "acme-api")).toBe(true);
  });
});
