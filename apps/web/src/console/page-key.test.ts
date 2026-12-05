import { expect, test } from "vitest";
import { pageKey } from "./page-key";

const key = (hash: string) => pageKey(hash.split("/").filter(Boolean));

test("switching environments on a project's first tab is not a new page", () => {
  // A project opened from its card has no tab in the address; the environment toggle then adds tab and env.
  expect(key("secrets/acme")).toBe(key("secrets/acme/secrets/dev"));
  expect(key("secrets/acme/secrets/dev")).toBe(key("secrets/acme/secrets/prod"));
  expect(key("secrets/acme/secrets")).toBe(key("secrets/acme/secrets/prod"));
});

test("another tab or another project is a new page", () => {
  expect(key("secrets/acme")).not.toBe(key("secrets/acme/history"));
  expect(key("secrets/acme")).not.toBe(key("secrets/other"));
  expect(key("secrets")).not.toBe(key("secrets/acme"));
});

test("Agent Gateway without a tab is its first tab", () => {
  expect(key("access")).toBe(key("access/sessions"));
  expect(key("access/sessions")).toBe(key("access/sessions/abc"));
  expect(key("access/sessions")).not.toBe(key("access/agents"));
});

test("pages with tabs of their own keep one key across tabs", () => {
  expect(key("members")).toBe(key("members/teams"));
});
