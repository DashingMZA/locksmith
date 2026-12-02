import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { LABELS, READERS } from "../content";
import { Section } from "./Section";

export function Security() {
  return (
    <Section
      id="security"
      title="Who can read a secret value."
      lead="A value exists in readable form in one place, the gateway, and only for the moment it is used. Everything that touches a secret is written in Rust."
    >
      <Table className="site-readers">
        <TableHeader>
          <TableRow>
            <TableHead>Who</TableHead>
            <TableHead className="whitespace-normal">Can they read a stored value?</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {READERS.map((r) => (
            <TableRow key={r.who}>
              <TableCell className="whitespace-normal">
                <strong>{r.who}</strong>
              </TableCell>
              <TableCell data-can={r.can} className="whitespace-normal">
                {r.text}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <dl className="site-labels">
        {LABELS.map((l) => (
          <div key={l.name}>
            <dt>{l.name}</dt>
            <dd>{l.text}</dd>
          </div>
        ))}
      </dl>
      <p className="site-aside">Each protection is labelled for what it does, so nothing is sold as more than it is.</p>
    </Section>
  );
}
