import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { Grants } from "./Grants";
import type { Agent, Secret } from "./data";
import { NOW } from "./time";

const agent = (name: string, type: "person" | "service", email?: string): Agent =>
  ({
    name,
    description: "",
    icon: "s_terminal",
    machine: "",
    enrolled: NOW,
    lastSeen: NOW,
    profile: {
      type,
      person: email ? { email } : null,
      product: null,
      logo: null,
      block: null,
    },
  }) as unknown as Agent;

const secret = (id: string, project: string, env: string, name: string, grants: Secret["grants"]): Secret => ({
  id,
  project,
  env,
  name,
  version: 1,
  updated: NOW,
  lastUsed: null,
  grants,
});

function Page({ start }: { start: Secret[] }) {
  const [secrets, setSecrets] = useState(start);
  return (
    <Grants
      db={{
        secrets,
        agents: [agent("claude-code", "person", "ada@acme.example"), agent("ci-deploy", "service")],
        paused: false,
        setSecrets,
        say: () => {},
      }}
    />
  );
}

const sample = () => [
  secret("s1", "shop", "prod", "STRIPE_KEY", [
    { agent: "claude-code", expires: null, mode: "relay", given: NOW - 60 },
    { agent: "ci-deploy", expires: NOW + 3600, mode: "relay", given: NOW - 60 },
  ]),
  secret("s2", "shop", "dev", "DB_URL", [{ agent: "ci-deploy", expires: NOW + 30 * 86400, mode: "delegate" }]),
];

test("lists one row per grant, and the agent link from the agent panel filters to that agent", () => {
  location.hash = "#/access/grants";
  const { unmount } = render(<Page start={sample()} />);
  expect(screen.getAllByRole("checkbox", { name: /^Select (?!all rows)/ })).toHaveLength(3);
  expect(screen.getByText("Delegated credentials")).toBeTruthy();
  unmount();

  location.hash = "#/access/grants/ci-deploy";
  render(<Page start={sample()} />);
  expect(screen.getAllByRole("checkbox", { name: /^Select (?!all rows)/ })).toHaveLength(2);
  expect(screen.queryByRole("checkbox", { name: /claude-code/ })).toBeNull();
});

test("search narrows the rows and says when nothing matches", () => {
  location.hash = "#/access/grants";
  render(<Page start={sample()} />);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search grants" }), { target: { value: "db_url" } });
  expect(screen.getAllByRole("checkbox", { name: /^Select (?!all rows)/ })).toHaveLength(1);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search grants" }), { target: { value: "nothing" } });
  expect(screen.getByText("No grant matches")).toBeTruthy();
});

test("bulk revoke removes every ticked grant after a confirmation", async () => {
  location.hash = "#/access/grants";
  render(<Page start={sample()} />);
  for (const box of screen.getAllByRole("checkbox", { name: /ci-deploy/ })) fireEvent.click(box);
  const bar = screen.getByRole("toolbar");
  expect(within(bar).getByText("2")).toBeTruthy();
  fireEvent.click(within(bar).getByRole("button", { name: "Revoke" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("Revoke 2 grants?")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
  await waitFor(() => expect(screen.getAllByRole("checkbox", { name: /^Select (?!all rows)/ })).toHaveLength(1));
  expect(screen.queryByRole("checkbox", { name: /ci-deploy/ })).toBeNull();
});

test("the Users tab lists keys given to users, and Give access gives a user a key with a preview", async () => {
  location.hash = "#/access/grants/~users";
  render(<Page start={sample()} />);
  expect(screen.getByText("Lea Fischer")).toBeTruthy();
  expect(screen.getByText("All secrets")).toBeTruthy();
  expect(screen.getByText("Use and change")).toBeTruthy();
  const before = screen.getAllByRole("row").length;

  fireEvent.click(screen.getByRole("button", { name: "Give access" }));
  const sheet = await screen.findByRole("dialog");
  // The People tab opens the picker on users; typing narrows it, and each result says whether it is a user or an agent.
  fireEvent.change(within(sheet).getByRole("combobox", { name: "Search users and agents" }), {
    target: { value: "tomer" },
  });
  const tomer = await within(sheet).findByRole("option", { name: /Tomer Levy/ });
  expect(within(tomer).getByText("User")).toBeTruthy();
  fireEvent.click(tomer);
  fireEvent.click(await within(sheet).findByRole("option", { name: /DB_URL/ }));
  expect(
    within(sheet).getByText("Tomer Levy will be able to use DB_URL in shop/dev, and so will any agent they connect."),
  ).toBeTruthy();
  fireEvent.click(within(sheet).getByRole("button", { name: "Give access" }));
  await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(before + 1));
  expect(screen.getByText("Tomer Levy")).toBeTruthy();
});
