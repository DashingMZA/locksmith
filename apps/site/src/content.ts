// Every word on the landing page that describes the product, in one place. The page is honest about the stage:
// a line is "built" only when it is in the open-source repository today. When something ships, move its line;
// when a section is ready to grow (pricing, docs, customers), add it here and to the list in App.tsx.

export const REPO = "https://github.com/locksmith-hq/locksmith";

export const TAGLINE = ["Give AI agents the power to act,", "never the key."] as const;

export const INTRO =
  "Locksmith is an open-source secrets platform and credential gateway for AI coding agents. " +
  "Your agents push to Git, call APIs, query databases and use AWS without ever holding a credential.";

/** Where a pasted token ends up today. */
export const LEAKS = [
  { place: "Context", text: "The agent reads the file, so the key becomes part of what the model sees." },
  { place: "Shell history", text: "Commands that carry the key are saved as they were typed." },
  { place: "Transcripts", text: "The session is recorded, key included." },
  { place: "Logs", text: "Tools print what they were given." },
] as const;

/** One call, in order. */
export const STEPS = [
  "You store a secret. It is encrypted before it leaves your browser or your machine.",
  "You start a session for an agent with a scope, a time limit and the hosts it may reach.",
  "The agent gets an opaque token, a relay or an MCP tool. It never gets the value.",
  "The gateway unwraps the key, makes the call, redacts the answer and writes an audit record.",
  "You watch what happened and stop it when you want to.",
] as const;

export const WAYS = [
  {
    name: "Relay",
    text: "The call goes through Locksmith, which adds the credential on the way out and removes it from the answer.",
    scopes: ["http", "db", "mcp"],
  },
  {
    name: "Delegation",
    text: "Locksmith signs or pushes on the agent's behalf, for a session that a person started.",
    scopes: ["git"],
  },
  {
    name: "Short-lived scoped credentials",
    text: "When a tool needs a credential of its own, such as the AWS CLI, it gets one that is narrow and expires in minutes.",
    scopes: ["aws"],
  },
] as const;

type Stage = "In progress" | "Planned";

export interface Part {
  name: string;
  text: string;
  /** In the open-source repository today. */
  built: string[];
  next: { text: string; stage: Stage }[];
}

export const PARTS: Part[] = [
  {
    name: "Secrets management",
    text: "Keep secrets per project and environment. The server stores only ciphertext, so it cannot read your values.",
    built: [
      "Projects, environments and versioned secrets",
      "Values sealed in your browser before they are sent",
      "Each version encrypted under its own key",
    ],
    next: [
      { text: "Rotation", stage: "Planned" },
      { text: "Sync to where your apps run", stage: "Planned" },
    ],
  },
  {
    name: "Agent gateway",
    text: "Agents work through Locksmith. Every use is checked against a grant and written to a tamper-evident audit ledger.",
    built: [
      "Relays for HTTP APIs, Git, Postgres, AWS and MCP servers",
      "Secrets redacted from what the agent gets back",
      "Hash-chained audit ledger that you can verify and export",
      "Honey tokens that alert on any use",
      "Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot, Cline, OpenCode and Kiro",
    ],
    next: [
      { text: "Revoke one session, revoke all, or pause every agent from the console", stage: "Planned" },
      { text: "Policies and time-boxed approvals", stage: "Planned" },
    ],
  },
  {
    name: "Controls for people",
    text: "One console for the people in charge: projects, environments, roles, approvals, notifications and settings.",
    built: ["Sign in with email, Google or GitHub"],
    next: [
      { text: "Web console, and a desktop app for macOS and Linux", stage: "In progress" },
      { text: "Organizations, members and roles", stage: "Planned" },
      { text: "Approvals and notifications", stage: "Planned" },
      { text: "The hosted service, which the waiting list is for", stage: "Planned" },
    ],
  },
];

/** Who can read a stored secret value. */
export const READERS = [
  { who: "An agent", can: false, text: "Never. It gets the result of using the secret." },
  { who: "Our API and database", can: false, text: "Never. They hold ciphertext and cannot unwrap the key." },
  { who: "A Locksmith employee", can: false, text: "Never through the API or database, for the same reason." },
  { who: "The gateway", can: true, text: "Only in memory, while it relays one request." },
  { who: "You", can: true, text: "By running an export on your own machine." },
] as const;

/** Every protection is named for what it really does. */
export const LABELS = [
  { name: "Prevention", text: "The secret never reaches the agent: relays, signing and injection." },
  { name: "Containment", text: "A token that leaks is scoped and short-lived." },
  { name: "Detection", text: "Redaction, honey tokens and the audit ledger show what happened." },
] as const;

export const OPEN = [
  {
    name: "The core is open source",
    text: "The public repository is the complete free product: gateway, API, console, desktop app and CLI. The services are AGPL-3.0; the libraries, CLI and integrations are Apache-2.0.",
  },
  {
    name: "Plans add what teams need",
    text: "Team and Enterprise plans add features such as groups, approvals, single sign-on and audit streaming. They are planned and have no price here yet.",
  },
  {
    name: "Your secrets are never held hostage",
    text: "Unlocking, reading, writing and exporting your secrets never depends on a subscription. A billing problem cannot lock you out.",
  },
] as const;

type PhaseState = "Done" | "In progress" | "Planned";

export const PHASES: { name: string; text: string; state: PhaseState }[] = [
  { name: "Harness", text: "Local stack, leak scanning, data and cloud foundations.", state: "Done" },
  {
    name: "First slice",
    text: "Control plane, envelope encryption, HTTP gateway, agent connector, audit ledger and adversarial tests.",
    state: "Done",
  },
  {
    name: "Team product",
    text: "Sign-in, web console, browser-sealed secrets, sessions and revoke, organizations, policies, access requests and notifications.",
    state: "In progress",
  },
  {
    name: "Delegation beyond HTTP",
    text: "Git, AWS, Postgres, and workload identity for CI and Kubernetes.",
    state: "In progress",
  },
  {
    name: "Deployable",
    text: "More agent plugins, one-command self-hosting, signed releases and SDKs.",
    state: "In progress",
  },
  {
    name: "Parity and general availability",
    text: "Rotation and dynamic secrets, syncs, SAML and SCIM, an external penetration test and Windows.",
    state: "Planned",
  },
];
