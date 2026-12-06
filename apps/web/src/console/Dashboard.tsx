// Home as a dashboard: counts and charts of what the console already holds (sessions, secrets, grants, agents), so
// it reads the same on sample data and connected. The product cards follow it on Home.
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Card } from "@locksmith-hq/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@locksmith-hq/ui/chart";
import { Stat } from "@locksmith-hq/ui/stat";
import type { Agent, Secret, Session } from "./data";

const HOUR = 3600;
const DAY = 24 * HOUR;

export interface DashboardInput {
  sessions: Session[];
  secrets: Secret[];
  agents: Agent[];
  /** Seconds since the epoch. */
  now: number;
}

/** The numbers and series Home draws, from the console's own data. Pure, so dashboard.test.ts checks it. */
export function dashboardOf({ sessions, secrets, agents, now }: DashboardInput) {
  const grants = secrets.flatMap((s) => s.grants);
  const live = sessions.filter((s) => s.state === "active");
  // One bar per hour of the last 24, oldest first; the last bar is the hour that is running.
  const perHour = Array.from({ length: 24 }, (_, i) => {
    const end = now - (23 - i) * HOUR;
    const start = end - HOUR;
    const at = new Date(end * 1000);
    return {
      hour: `${String(at.getHours()).padStart(2, "0")}:00`,
      count: sessions.filter((s) => s.started > start && s.started <= end).length,
    };
  });
  const count = <K extends string>(keys: K[]) =>
    [...new Set(keys)]
      .map((k) => ({ name: k, count: keys.filter((x) => x === k).length }))
      .sort((a, b) => b.count - a.count);
  const age = (s: Secret) => (now - s.updated) / DAY;
  const ages = [
    { name: "< 7 days", count: secrets.filter((s) => age(s) < 7).length },
    { name: "7–30 days", count: secrets.filter((s) => age(s) >= 7 && age(s) < 30).length },
    { name: "30–90 days", count: secrets.filter((s) => age(s) >= 30 && age(s) < 90).length },
    { name: "90+ days", count: secrets.filter((s) => age(s) >= 90).length },
  ];
  return {
    live: live.length,
    today: sessions.filter((s) => s.started > now - DAY).length,
    agents: agents.length,
    agentsLive: new Set(live.map((s) => s.agent)).size,
    secrets: secrets.length,
    projects: new Set(secrets.map((s) => s.project)).size,
    grants: grants.length,
    expiringSoon: grants.filter((g) => g.expires !== null && g.expires > now && g.expires - now < DAY).length,
    idle: secrets.filter((s) => s.lastUsed === null || now - s.lastUsed > 30 * DAY).length,
    perHour,
    byProject: count(secrets.map((s) => s.project)),
    byAgent: count(grants.map((g) => g.agent)),
    ages,
  };
}

const axis = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
const one = (label: string): ChartConfig => ({ count: { label, color: "var(--chart-1)" } });

function Panel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <Card variant="panel" className="dash-panel">
      <figure>
        <figcaption>
          <b>{title}</b>
          <span>{note}</span>
        </figcaption>
        {children}
      </figure>
    </Card>
  );
}

/** A horizontal bar per name, longest first: one series, so no legend; the panel title names it. */
function Ranked({ rows, label }: { rows: { name: string; count: number }[]; label: string }) {
  return (
    <ChartContainer config={one(label)} className="w-full" style={{ height: Math.max(120, rows.length * 34 + 24) }}>
      <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 12 }}>
        <CartesianGrid horizontal={false} />
        <XAxis type="number" allowDecimals={false} {...axis} />
        <YAxis type="category" dataKey="name" width={112} {...axis} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator />} />
        <Bar dataKey="count" fill="var(--color-count)" radius={4} maxBarSize={20} />
      </BarChart>
    </ChartContainer>
  );
}

export function Dashboard(props: DashboardInput) {
  const d = dashboardOf(props);
  return (
    <div className="dash">
      <div className="dash-stats">
        <Stat
          label="Live sessions"
          value={d.live}
          tone={d.live ? "live" : undefined}
          note={`${d.today} started today`}
        />
        <Stat label="Agents" value={d.agents} note={`${d.agentsLive} with a live session`} />
        <Stat
          label="Secrets"
          value={d.secrets}
          note={`in ${d.projects} ${d.projects === 1 ? "project" : "projects"}`}
        />
        <Stat
          label="Grants"
          value={d.grants}
          tone={d.expiringSoon ? "warning" : undefined}
          note={d.expiringSoon ? `${d.expiringSoon} expire within a day` : "none expire within a day"}
        />
        <Stat label="Idle secrets" value={d.idle} tone={d.idle ? "warning" : undefined} note="not used in 30 days" />
      </div>
      <div className="dash-charts">
        <Panel title="Sessions started" note="Per hour, last 24 hours">
          <ChartContainer config={one("Sessions")} className="h-48 w-full">
            <BarChart data={d.perHour} margin={{ left: 0, right: 20, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="hour" {...axis} minTickGap={24} />
              <YAxis allowDecimals={false} width={28} {...axis} />
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator />} />
              <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        </Panel>
        <Panel title="Secret age" note="Time since each secret last changed">
          <ChartContainer config={one("Secrets")} className="h-48 w-full">
            <BarChart data={d.ages} margin={{ left: 0, right: 8, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="name" {...axis} interval={0} />
              <YAxis allowDecimals={false} width={28} {...axis} />
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator />} />
              <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} maxBarSize={56} />
            </BarChart>
          </ChartContainer>
        </Panel>
        <Panel title="Secrets by project" note="Every secret you can see">
          <Ranked rows={d.byProject} label="Secrets" />
        </Panel>
        <Panel title="Grants by agent" note="Secrets each agent may use">
          <Ranked rows={d.byAgent} label="Grants" />
        </Panel>
      </div>
    </div>
  );
}
