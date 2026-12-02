import { Check, X } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@locksmith-hq/ui/table";
import { READERS } from "../content";

// The security model as one table: who can read a stored value, and how each protection is labelled.
export function Readers() {
  return (
    <section id="security" className="ground-surface" aria-labelledby="security-h">
      <div className="wrap">
        <div className="head">
          <h2 id="security-h">{READERS.title}</h2>
        </div>
        <div className="cols">
          <dl className="side points">
            {READERS.labels.map((x) => (
              <div key={x.name}>
                <dt>{x.name}</dt>
                <dd>{x.text}</dd>
              </div>
            ))}
          </dl>
          <div className="main panel sheet readers" data-ui>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Who</TableHead>
                  <TableHead>Reads the value</TableHead>
                  <TableHead>How</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {READERS.rows.map((r) => (
                  <TableRow key={r.who}>
                    <TableCell className="whitespace-normal">
                      <strong>{r.who}</strong>
                    </TableCell>
                    <TableCell>
                      <span className="reads" data-can={r.can}>
                        {r.can ? <Check /> : <X />}
                        {r.can ? "Yes" : "No"}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-normal">{r.text}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>
    </section>
  );
}
