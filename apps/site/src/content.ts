// Every word on the landing page that describes the product, in one place. The page is honest about the stage:
// a line says "built" only when it is in the open-source repository today. When something ships, change its
// line; when a section is ready to grow (pricing, docs, customers), add its words here and its file to App.tsx.
//
// The names, ids and times inside the product pictures (the hero's pieces, the app window, the secrets table)
// are made up for the picture. They follow the desktop app's own demo data in apps/desktop/src/mock.ts.

export const REPO = "https://github.com/locksmith-hq/locksmith";

/** The one action of the page, worded the same wherever it shows. */
export const ACTION = "Join the waiting list";

export const HERO = {
  status: "In the process of development",
  title: "Secrets management, built for AI agents",
  // The count is the agent plugins in integrations/.
  lead: "One console for every secret, from one developer to a whole organization. Agents push to Git, call APIs and use AWS, and the key never leaves Locksmith. Open source, with plugins for 9 coding agents.",
  note: "One email when Locksmith opens. Nothing else.",
  /** AGENTS.md: anything that touches plaintext secrets, keys or proxies is Rust, secrets in zeroizing types. */
  rust: {
    name: "Built with Rust",
    text: "for performance and security",
  },
} as const;

/**
 * The coding agents with a plugin in integrations/, with their own marks (public/agents, from the CC0 sets listed
 * in public/agents/icons-credits.json; each mark belongs to its owner). An ink mark is one colour, so the page
 * paints it in the text colour, light or dark.
 */
export const AGENTS = [
  { name: "Claude Code", logo: "claude-icon" },
  { name: "Cursor", logo: "cursor-icon", ink: true },
  { name: "Codex", logo: "openai-icon", ink: true },
  { name: "Gemini CLI", logo: "google-gemini-icon" },
  { name: "GitHub Copilot", logo: "github-copilot", ink: true },
  { name: "Windsurf", logo: "windsurf", ink: true },
  { name: "Cline", logo: "cline-icon", ink: true },
  { name: "OpenCode", logo: "opencode", ink: true },
  { name: "Kiro", logo: "kiro" },
] as const;

/**
 * The same call twice: with the key in the agent's environment, and through Locksmith. Each terminal ends by
 * counting the live key in the agent's saved logs and transcripts. Lines in `marks` are lit: the key, and that count. The
 * count of 14 is made up for the picture, like the other names and numbers in it.
 */
/**
 * Why Locksmith exists, in three reasons. Each `answer` is what Locksmith does about it; the third is in progress
 * (workload identity, OPEN.phases "Delegation beyond HTTP"). Names and keys in the pictures are made up.
 */
export const WHY = {
  title: "Agents hold more of your keys every day",
  lead: "People trust agents with work that needs secrets: pushing code, calling APIs, touching production. Today nothing shows what an agent did with a key, or proves it never read it.",
  reasons: [
    {
      name: "No proof an agent left the key alone",
      text: "A key in an agent's environment can be read, logged or sent on, and nothing records whether it was.",
      answer: "The agent never holds the key, and every use is on the record.",
    },
    {
      name: "Which people, which agents, which resources",
      text: "An organization needs to decide who may reach what through an agent, whichever agent they run.",
      answer: "Each person's agent sessions get scopes and a time limit.",
    },
    {
      name: "Agents that run part of your business",
      text: "Agents inside your product refund payments, deploy and answer customers, with real credentials, all day.",
      answer: "Short-lived credentials from workload identity.",
      planned: true,
    },
  ],
} as const;

export const LEAK = {
  title: "The same call, without the key",
  lead: "Developers stop keeping secrets in .env. The agent's machine holds a session token; the real key stays in Locksmith, where the agent can never read it.",
  without: {
    name: "Without Locksmith",
    lines: [
      "$ cat .env",
      "STRIPE_SECRET_KEY=sk_live_••••••••••••••••",
      "$ curl https://api.stripe.com/v1/charges \\",
      "    -u $STRIPE_SECRET_KEY:",
      "200 OK  3 charges",
      "",
      "$ grep -ro sk_live ~/.agent/logs | wc -l",
      "14",
    ],
    marks: [1, 7],
    facts: ["The live key sits in .env", "In the agent's context and logs", "In every transcript"],
  },
  with: {
    name: "With Locksmith",
    lines: [
      "$ cat .env",
      "LOCKSMITH_TOKEN=lsk_9c1e…",
      "$ curl $STRIPE_API/v1/charges \\",
      "    -H 'Authorization: Bearer lsk_9c1e…'",
      "200 OK  3 charges",
      "",
      "$ grep -ro sk_live ~/.agent/logs | wc -l",
      "0",
    ],
    marks: [1, 7],
    facts: ["Only a session token in .env", "The real key never reaches the machine", "Revoked with one press"],
  },
} as const;

/** The hero's pieces: one call through each relay, as the agent, the session and the ledger see it. */
export const CALLS = [
  {
    scope: "git",
    agent: "Claude Code",
    session: "ls_8f2a1c04",
    lines: ["$ git push origin main", "To github.com:acme/payments-api.git", "   4e1c2d7..9b03f1a  main -> main"],
    keyName: "github-deploy",
    reach: "github.com",
    minutes: 42,
    event: "Push signed for acme/payments-api",
    detail: "Key github-deploy used inside Locksmith. The agent got the result.",
  },
  {
    scope: "http",
    agent: "Cursor",
    session: "ls_51d9e7b2",
    lines: ["$ curl $STRIPE_API/v1/charges", "  -H 'Authorization: Bearer lsk_9c1e…'", "200 OK  3 charges"],
    keyName: "stripe-live",
    reach: "api.stripe.com",
    minutes: 27,
    event: "GET /v1/charges relayed",
    detail: "Key stripe-live added on the way out and removed from the answer.",
  },
  {
    scope: "aws",
    agent: "Codex",
    session: "ls_c03e44a1",
    lines: ["$ aws s3 ls s3://acme-builds", "2026-11-30  build-418.tar.gz", "2026-12-01  build-419.tar.gz"],
    keyName: "aws-deploy-role",
    reach: "s3:ListBucket",
    minutes: 9,
    event: "Scoped AWS credential issued",
    detail: "Narrowed to one bucket. It expires in 15 minutes.",
  },
] as const;

export const FRAME = {
  title: "Every agent session on one screen",
  lead: "Open the desktop app between agent runs. It shows what each agent did and with which key, and one press stops it.",
} as const;

export const WAYS = {
  title: "How agents act without the key",
  items: [
    {
      name: "Relay through the gateway",
      text: "The call goes through Locksmith, which adds the credential on the way out and removes it from the answer.",
      scopes: ["http", "db", "mcp"],
      service: "Stripe API",
      request: "GET /charges",
      holds: "An opaque lsk_ token",
      key: "Added inside the relay",
    },
    {
      name: "Delegation by Locksmith",
      text: "Locksmith signs or pushes on the agent's behalf, for a session that a person started.",
      scopes: ["git"],
      service: "GitHub",
      request: "git push",
      holds: "A session a person started",
      key: "Signs inside Locksmith",
    },
    {
      name: "Short-lived scoped credentials",
      text: "A tool that needs a credential of its own, such as the AWS CLI, gets one that is narrow and expires in minutes.",
      scopes: ["aws"],
      service: "AWS",
      request: "s3 ls",
      holds: "A credential that expires in minutes",
      key: "The long-lived key stays in the vault",
    },
  ],
} as const;

/**
 * The MCP server, from crates/locksmith-mcp: the same server and tools for every agent; a session is started
 * within the person's agent policy, the agent's self-reported name never changes what is granted, and an
 * out-of-policy request is refused, never narrowed. The exchange in the picture uses its real tool names.
 */
export const MCP = {
  title: "One MCP server, every agent scoped",
  lead: "Every agent connects to the same Locksmith MCP server. What it may reach is set once, in Locksmith, and every tool call is checked against it.",
  items: [
    {
      name: "The same tools for every agent",
      text: "Claude Code, Cursor, Codex and the rest get one server and one set of tools, set up by smith.",
    },
    {
      name: "Scoped by your policy, not by the agent",
      text: "Projects, environments and hosts come from the person's agent policy. The name an agent gives itself never changes what it gets.",
    },
    {
      name: "Refused, never widened",
      text: "A call outside the policy is refused, and the agent can ask why. Only the person can start a wider session.",
    },
  ],
} as const;

export const SECRETS = {
  title: "Secrets that Locksmith cannot read",
  items: [
    { name: "Sealed in your browser", text: "A value is encrypted before it leaves your browser or your machine." },
    { name: "One key for each version", text: "Every version of a secret is encrypted under a key of its own." },
    { name: "Projects and environments", text: "Secrets are kept per project and environment, with their history." },
  ],
  next: "Rotation and sync to where your apps run are planned.",
} as const;

/** Who can read a stored secret value. */
export const READERS = {
  title: "Who can read your secrets",
  rows: [
    { who: "An agent", can: false, text: "Never. It gets the result of using the secret." },
    { who: "Our API and database", can: false, text: "Never. They hold ciphertext and cannot unwrap the key." },
    { who: "A Locksmith employee", can: false, text: "Never through the API or database, for the same reason." },
    { who: "The gateway", can: true, text: "Only in memory, while it relays one request." },
    { who: "You", can: true, text: "By running an export on your own machine." },
  ],
  /** Every protection is named for what it really does. */
  labels: [
    { name: "Prevention", text: "The secret never reaches the agent: relays, signing and injection." },
    { name: "Containment", text: "A token that leaks is scoped and short-lived." },
    { name: "Detection", text: "Redaction, honey tokens and the audit ledger show what happened." },
  ],
} as const;

/**
 * The platform beyond agents, at three sizes. Every line is in the repository today (apps/web's console,
 * apps/api, crates/smith-cli) unless its item says `planned`. Names, emails and times in the pictures are made up.
 */
export const PLATFORM = {
  title: "One console for every secret, at every size",
  tiers: [
    {
      name: "For you",
      text: "A personal workspace for your own projects, and a CLI that runs your code with its secrets.",
      items: [
        { name: "smith run hands secrets to one process, never to disk" },
        { name: "smith scan finds keys in your files before a commit" },
        { name: "Import an existing .env in one step" },
      ],
    },
    {
      name: "For your team",
      text: "Invite people, give each a role, and keep every project's environments in one place.",
      items: [
        { name: "Owners, admins and members" },
        { name: "Projects with their own environments" },
        { name: "Every version of every secret, with its history" },
      ],
    },
    {
      name: "For your organization",
      text: "An organization workspace with an activity trail of who did what, with which secret.",
      items: [
        { name: "An activity trail for people and agents" },
        { name: "Single sign-on, SCIM and approvals", planned: true },
        { name: "Audit streaming to your own tools", planned: true },
      ],
    },
  ] satisfies { name: string; text: string; items: { name: string; planned?: boolean }[] }[],
} as const;

/**
 * Every product in the repository, with where it lives and how far along it is. "Built" means it is in the
 * repository and runs today (pre-release); "In progress" matches the phase of OPEN.phases it belongs to.
 */
export const PRODUCTS = {
  title: "Everything that comes with Locksmith",
  items: [
    {
      id: "console",
      name: "Web console",
      text: "Workspaces, projects, environments, members and every secret's history, in the browser.",
      state: "In progress",
    },
    {
      id: "desktop",
      name: "Desktop app",
      text: "For macOS and Linux: see what each agent did, with which key, and stop it.",
      state: "Built",
    },
    {
      id: "cli",
      name: "smith CLI",
      text: "Run code with its secrets, scan before a commit, import a .env file.",
      state: "Built",
    },
    {
      id: "gateway",
      name: "Gateway",
      text: "Relays an HTTP call and adds the key on the way out, so the caller never sees it.",
      state: "Built",
    },
    {
      id: "mcp",
      name: "MCP server",
      text: "Tools an agent can call that answer with names and opaque tokens, never a value.",
      state: "Built",
    },
    {
      id: "plugins",
      name: "Agent plugins",
      text: "Hooks and MCP settings for 9 coding agents, set up by smith.",
      state: "Built",
    },
    {
      id: "action",
      name: "GitHub Action",
      text: "Signs a CI job in with its own GitHub identity. No stored secret.",
      state: "In progress",
    },
    {
      id: "sdk",
      name: "TypeScript SDK",
      text: "A typed client for the Locksmith API.",
      state: "In progress",
    },
  ] satisfies { id: string; name: string; text: string; state: "Built" | "In progress" }[],
} as const;

/**
 * The plans, from crates/ls-entitlements: Free is the whole open core with no caps; the paid plans add the
 * features in its `Feature` enum, none shipped yet and no price set. Core operations are never behind a plan.
 */
export const PRICING = {
  title: "Free to run. Plans when your organization needs more",
  plans: [
    {
      name: "Free",
      price: "$0",
      note: "Open source, self-hosted",
      items: ["All eight products", "Plugins for 9 coding agents", "Relay and revoke", "The full activity trail"],
    },
    {
      name: "Team and Enterprise",
      price: "No price yet",
      note: "Planned, on top of Free",
      items: [
        "SAML single sign-on and SCIM",
        "Secret rotation and dynamic secrets",
        "Audit streaming",
        "Sub-organizations",
      ],
    },
  ],
  never: {
    name: "Never behind a plan",
    text: "Unlock, export, read and write are not features, so no plan, bill or failed update can stop them. Your secrets stay yours.",
    items: ["Unlock", "Export", "Read", "Write"],
  },
} as const;

type PhaseState = "Done" | "In progress" | "Planned";

export const OPEN = {
  title: "Built with AI, for AI",
  // How the repository is built: coding agents write much of it, in the open (see its pull requests).
  lead: "Coding agents help write Locksmith every day, in this open repository, so we meet the problem it solves first.",
  items: [
    {
      name: "The core is the whole free product",
      text: "Gateway, API, console, desktop app and CLI. Services are AGPL-3.0; libraries, CLI and integrations are Apache-2.0.",
    },
    {
      // The repository is public, with issues open, CONTRIBUTING.md and CODE_OF_CONDUCT.md.
      name: "Plans add what teams need",
      text: "Team and Enterprise plans are planned, with single sign-on, rotation and audit streaming. No price yet.",
    },
    {
      name: "Open to the community",
      text: "Read the code, open an issue or send a pull request. The contributing guide and code of conduct say how.",
    },
  ],
  source: "Read the source on GitHub",
  phases: [
    { name: "Harness", text: "Local stack, leak scanning, data and cloud foundations.", state: "Done" },
    { name: "First slice", text: "Control plane, envelope encryption, HTTP gateway, audit ledger.", state: "Done" },
    { name: "Team product", text: "Sign-in, web console, sessions and revoke, organizations.", state: "In progress" },
    { name: "Delegation beyond HTTP", text: "Git, AWS, Postgres and workload identity.", state: "In progress" },
    { name: "Deployable", text: "One-command self-hosting, signed releases and SDKs.", state: "In progress" },
    { name: "General availability", text: "Rotation, syncs, SAML and SCIM, a penetration test.", state: "Planned" },
  ] satisfies { name: string; text: string; state: PhaseState }[],
} as const;

export const QUESTIONS = {
  title: "Questions about Locksmith",
  items: [
    {
      q: "Is Locksmith only for AI agents?",
      a: "No. It is a secrets manager for one developer, a team or an organization: projects and environments, members and roles, version history, an activity trail and a CLI that runs your code with its secrets. Keeping keys away from agents is what sets it apart.",
    },
    {
      q: "When can I use Locksmith?",
      a: "The open-source core is in the repository today and is pre-release. The hosted service is not open yet. The waiting list gets one email when it is.",
    },
    {
      q: "What does the agent hold?",
      a: "An opaque token that starts with lsk_, a relay address or an MCP tool. It never holds the secret value.",
    },
    {
      q: "Which agents does it work with?",
      a: "Claude Code, Cursor, Codex, Gemini CLI, GitHub Copilot, Windsurf, Cline, OpenCode and Kiro.",
    },
    {
      q: "Can a billing problem lock me out of Locksmith?",
      a: "No. Unlocking, reading, writing and exporting your secrets never depends on a subscription.",
    },
    {
      q: "What is the price?",
      a: "The core is free and open source. Team and Enterprise plans are planned and have no price yet.",
    },
  ],
} as const;

export const CLOSE = {
  title: "Let agents act. Keep the key.",
  lead: "Leave an email and get one message when the hosted service is ready to try.",
} as const;
