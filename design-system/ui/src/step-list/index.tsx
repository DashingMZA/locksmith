import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";

export type StepListProps = ComponentProps<"ol">;

// Numbered instructions, each with a heading and what to do: "1 Add it, 2 Sign in, 3 Try it". A line joins the
// numbers. For progress through a flow (done, current, to do) use Stepper instead.
export function StepList({ className, ...props }: StepListProps) {
  return <ol data-slot="step-list" className={cn("ls-step-list", className)} {...props} />;
}

export interface StepListItemProps extends Omit<ComponentProps<"li">, "title"> {
  /** What the step does, as a short heading: "Sign in and choose Allow". */
  title: ReactNode;
}

// One step: its number comes from its place in the list.
export function StepListItem({ title, className, children, ...props }: StepListItemProps) {
  return (
    <li data-slot="step-list-item" className={className} {...props}>
      <h3>{title}</h3>
      {children}
    </li>
  );
}
