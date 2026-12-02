import { QUESTIONS } from "../content";

// Every answer open at once: the heading holds the left of the screen while the five answers run down the
// right, since five short answers read faster than five closed rows.
export function Questions() {
  return (
    <section id="questions" className="ground-surface" aria-labelledby="questions-h">
      <div className="wrap questions">
        <div className="head">
          <h2 id="questions-h">{QUESTIONS.title}</h2>
        </div>
        <dl className="faq">
          {QUESTIONS.items.map((x) => (
            <div key={x.q}>
              <dt>{x.q}</dt>
              <dd>{x.a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
