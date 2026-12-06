// The seam for what is not open source. The console in this repository is the free product. Paid pages and the
// billing page live in the private locksmith-cloud repository; its build copies them into ./paid (git-ignored
// here), and each file there calls registerPaid. Nothing in this repository may import from ./paid: the open
// build must work with the folder empty, and then every paid page shows its upgrade notice.
import type { Client, Entitlements } from "@locksmith/control-plane-client";
import type { ComponentType } from "react";
import type { Plan, PlanId } from "./plans";

export interface Paid {
  /** Pages by the same key the open pages use ("secrets/rotation"), plus "members/groups", "projects/members" and
   * "notifications/channels". */
  // Each page declares its own props; the place that renders it passes what that page takes.
  pages: Record<string, ComponentType<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The usage and billing page. Without it the console has no billing link: a self-hosted install has no bill. */
  billing?: ComponentType<{ ws: number; name: string; plan: PlanId; setPlan: (p: PlanId) => void }>;
  /** The plan catalog with its limits. Without it nothing is limited, as when self-hosted. */
  plans?: Plan[];
  /**
   * Moves the workspace on screen to a plan through the API and answers its new entitlements. A dev build registers it
   * while no billing is connected; without it a real workspace's plan cannot be changed from the open console.
   */
  changePlan?: (plan: PlanId) => Promise<Entitlements>;
}

export const paid: Paid = { pages: {} };

/**
 * What a paid page may use of the console's control plane connection, set when the console reads one; both unset on
 * sample data, where a paid page shows its own sample rows. `send` reaches the routes a paid build adds to the API,
 * with the console's token and workspace; `id` is the API's id for a project or member the console names.
 */
export const live: {
  send?: Client["send"];
  id?: (kind: "project" | "member", key: string) => string | undefined;
} = {};

export function registerPaid(more: Partial<Paid>) {
  Object.assign(paid.pages, more.pages);
  if (more.billing) paid.billing = more.billing;
  if (more.plans) paid.plans = more.plans;
  if (more.changePlan) paid.changePlan = more.changePlan;
}
