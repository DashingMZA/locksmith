import { expect, test as base, type Page } from "@playwright/test";
import { workerEmail, WORKER_PASSWORD } from "./workers";

/**
 * The people tests sign in as. `alice` is this worker's own verified person (worker 0 is the realm's alice, the
 * others are made by global-setup.ts), so parallel tests never share a workspace. Bob is the realm's unverified
 * person (infra/compose/keycloak/locksmith-realm.json). Dev-only passwords, not secrets.
 */
export const USERS = {
  alice: { email: workerEmail(Number(process.env.TEST_PARALLEL_INDEX ?? 0)), password: WORKER_PASSWORD },
  bob: { email: "bob@locksmith.test", password: "bob-dev-only" },
} as const;

/** Names what a run creates, so the suite can run again on the same database. */
export const stamp = Date.now().toString(36);

const console_ = (page: Page) => page.getByRole("link", { name: "Locksmith home" });

/** The link in the newest email to `to` that Keycloak sent through mailpit (compose), waiting for it to arrive. */
async function mailedLink(to: string, after: number): Promise<string> {
  const mail = "http://127.0.0.1:8025/api/v1";
  for (let i = 0; i < 30; i++) {
    const found = (await (await fetch(`${mail}/search?query=${encodeURIComponent(`to:${to}`)}&limit=1`)).json()) as {
      messages: { ID: string; Created: string }[];
    };
    const m = found.messages[0];
    if (m && Date.parse(m.Created) >= after) {
      const { Text } = (await (await fetch(`${mail}/message/${m.ID}`)).json()) as { Text: string };
      const link = /https?:\/\/\S+action-token\S+/.exec(Text)?.[0];
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email reached ${to}`);
}

/**
 * Signs in through Keycloak's own page, as a person would, from wherever the page is (the sign-in page, or a link
 * such as an invite), and waits for the console. A person whose address is not verified yet follows the emailed link.
 */
export async function signInHere(page: Page, who: keyof typeof USERS) {
  const after = Date.now() - 1000;
  await page.getByRole("button", { name: "Continue with email" }).click();
  await page.locator("#username").fill(USERS[who].email);
  await page.locator("#password").fill(USERS[who].password);
  await page.locator("#kc-login").click();
  await page.waitForURL((u) => u.origin === "http://localhost:5173" || u.search.includes("VERIFY_EMAIL"));
  if (page.url().includes("VERIFY_EMAIL")) await page.goto(await mailedLink(USERS[who].email, after));
  await expect(console_(page)).toBeVisible();
}

/** Signs in on a fresh page. */
export async function signIn(page: Page, who: keyof typeof USERS = "alice") {
  await page.goto("/");
  await signInHere(page, who);
}

/**
 * Reloads the page. Tokens live in memory only, so the console goes back through Keycloak by itself; Keycloak's own
 * session signs the person in again without a password or a click.
 */
export async function reload(page: Page) {
  await page.reload();
  await signInAgain(page);
}

/** After the console reloaded itself (it does when it opens another organization): back in, no password, no click. */
export async function signInAgain(page: Page) {
  await expect(console_(page)).toBeVisible();
  await expect(page.locator("#password")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue with email" })).toHaveCount(0);
}

/** Opens a console page by its address, as a link would. */
export async function open(page: Page, hash: string) {
  await page.evaluate((h) => (location.hash = h), hash);
}

/**
 * Every test records the API calls the browser makes and fails if any reaches an internal route or a secret's
 * material, or if the API answers a call with a server error.
 */
export const test = base.extend<{ calls: string[] }>({
  calls: [
    async ({ page }, use) => {
      const calls: string[] = [];
      const failed: string[] = [];
      page.on("response", (r) => {
        const u = new URL(r.url());
        if (!u.pathname.startsWith("/v1/") && !u.pathname.startsWith("/internal/")) return;
        const line = `${r.request().method()} ${u.pathname}`;
        calls.push(`${r.status()} ${line}`);
        if (r.status() >= 500) failed.push(`${r.status()} ${line}`);
      });
      await use(calls);
      expect(calls.filter((c) => c.includes(" /internal/") || c.includes("/material"))).toEqual([]);
      expect(failed).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
