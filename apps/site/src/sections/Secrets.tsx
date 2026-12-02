import { Lock } from "lucide-react";
import { Pill } from "@locksmith-hq/ui/pill";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { SECRETS } from "../content";

const ROWS = [
  ["STRIPE_SECRET_KEY", 4, "2 days ago"],
  ["DATABASE_URL", 2, "3 weeks ago"],
  ["GITHUB_DEPLOY_KEY", 7, "yesterday"],
  ["OPENAI_API_KEY", 1, "1 hour ago"],
  ["AWS_DEPLOY_ROLE", 3, "5 days ago"],
  ["SENTRY_DSN", 1, "2 months ago"],
] as const;

// Secrets management: what is built, beside the console's list of one environment. The list shows names and
// versions; the values are sealed, here as in the product.
export function Secrets() {
  return (
    <section id="secrets" className="ground-surface" aria-labelledby="secrets-h">
      <div className="wrap">
        <div className="head">
          <h2 id="secrets-h">{SECRETS.title}</h2>
        </div>
        <div className="cols">
          <dl className="side points">
            {SECRETS.items.map((x) => (
              <div key={x.name}>
                <dt>{x.name}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
          <div className="main panel sheet" data-ui>
            <p className="sheet-head">
              <span>
                <code>payments-api</code> / <code>production</code>
              </span>
              <Pill>{ROWS.length} secrets</Pill>
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead>Value</TableHead>
                  <TableHead className="max-sm:hidden">Changed</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map(([name, version, changed]) => (
                  <TableRow key={name}>
                    <TableCell>
                      <code>{name}</code>
                    </TableCell>
                    <TableCell>v{version}</TableCell>
                    <TableCell>
                      <span className="sealed">
                        <Lock />
                        Sealed
                      </span>
                    </TableCell>
                    <TableCell className="max-sm:hidden">{changed}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="sheet-foot">{SECRETS.next}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
