import { expect, open, reload, signIn, stamp, test } from "./fixtures";

test("sign in lands on the personal workspace, read from the API", async ({ page, calls }) => {
  await signIn(page);
  await expect(page.getByText("Your home")).toBeVisible();
  await expect(page.getByText("alice@locksmith.test")).toBeVisible();
  // The console read the real organization, not sample data.
  expect(calls).toContain("200 GET /v1/orgs");
  expect(calls).toContain("200 GET /v1/projects");
  await expect(page.getByText("acme", { exact: false })).toHaveCount(0);
});

test("a project, its environment and an agent are saved and still there after a reload", async ({ page, calls }) => {
  const project = `shop-${stamp}`;
  const agent = `ci-${stamp}`;
  await signIn(page);

  await open(page, "#/projects");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project name").fill(project);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText(project)).toBeVisible();
  expect(calls).toContain("201 POST /v1/projects");

  await open(page, `#/secrets/${project}/environments`);
  await page.getByLabel("New environment name").fill("prod");
  await page.getByRole("button", { name: "Add environment" }).click();
  await expect(page.getByText("prod", { exact: true }).first()).toBeVisible();
  await expect.poll(() => calls.some((c) => /^201 POST \/v1\/projects\/[^/]+\/environments$/.test(c))).toBe(true);

  await open(page, "#/access/agents");
  await page
    .getByRole("button", { name: /New agent|Add agent/ })
    .first()
    .click();
  await page.getByPlaceholder("claude-laptop").fill(agent);
  await page.getByRole("button", { name: "Create agent" }).click();
  // The enrollment secret is the API's, shown once: never the sample placeholder.
  await expect(page.getByRole("heading", { name: `Enroll ${agent} now` })).toBeVisible();
  await expect(page.getByText(/smith agent enroll/)).not.toContainText("sample");

  await reload(page);
  await open(page, "#/projects");
  await expect(page.getByText(project)).toBeVisible();
  await open(page, `#/secrets/${project}/environments`);
  await expect(page.getByText("prod", { exact: true }).first()).toBeVisible();
  await open(page, "#/access/agents");
  await expect(page.getByText(agent).first()).toBeVisible();
});
