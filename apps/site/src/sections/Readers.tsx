import { Check, X } from "lucide-react";
import { READERS } from "../content";

// The security model as large type: one row for each party that could read a stored value, the answer set big
// enough to read from across the room. How each protection is labelled stands in a row under it.
export function Readers() {
  return (
    <section id="security" aria-labelledby="security-h">
      <div className="wrap">
        <div className="head head-row">
          <h2 id="security-h">{READERS.title}</h2>
          {/* Ferris, the Rust crab (CC0, rustacean.net): everything that touches a plaintext secret is Rust. */}
          <p className="rust">
            <img src="/rust/ferris.svg" alt="" width={60} height={40} />
            <span>
              <strong>{READERS.rust.name}</strong>
              {READERS.rust.text}
            </span>
          </p>
        </div>
        <ul className="readers" aria-label="Who can read a stored secret value">
          {READERS.rows.map((r) => (
            <li key={r.who} data-can={r.can}>
              <strong>{r.who}</strong>
              <span className="reads">
                {r.can ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
                {r.can ? "Yes" : "No"}
              </span>
              <span className="readers-how">{r.text}</span>
            </li>
          ))}
        </ul>
        <dl className="points points-row labels">
          {READERS.labels.map((x) => (
            <div key={x.name}>
              <dt>{x.name}</dt>
              <dd>{x.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
