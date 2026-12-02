import type { ReactNode } from "react";

// The frame every section after the hero shares: a heading and its lead in the left column, the content in the
// right one. A new section is this plus a line in App.tsx.
export function Section({
  id,
  title,
  lead,
  wide,
  children,
}: {
  id: string;
  title: string;
  lead?: ReactNode;
  /** Stacks the content under the heading across the full width, for a picture or a table that needs the room. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={id} className="site-section" data-wide={wide || undefined} aria-labelledby={`${id}-title`}>
      <div className="site-wrap site-section-grid">
        <header>
          <h2 id={`${id}-title`}>{title}</h2>
          {lead ? <p className="site-lead">{lead}</p> : null}
        </header>
        <div className="site-section-body">{children}</div>
      </div>
    </section>
  );
}
