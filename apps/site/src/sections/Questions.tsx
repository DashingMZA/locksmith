import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@locksmith-hq/ui/accordion";
import { QUESTIONS } from "../content";

export function Questions() {
  return (
    <section id="questions" aria-labelledby="questions-h">
      <div className="wrap cols">
        <div className="side head">
          <h2 id="questions-h">{QUESTIONS.title}</h2>
        </div>
        <Accordion type="multiple" defaultValue={["0", "1"]} className="main faq">
          {QUESTIONS.items.map((x, i) => (
            <AccordionItem key={x.q} value={String(i)}>
              <AccordionTrigger className="py-5 text-xl font-medium">{x.q}</AccordionTrigger>
              <AccordionContent>
                <p>{x.a}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
