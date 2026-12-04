import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";

export interface SettingRowProps extends Omit<ComponentProps<"div">, "title" | "about"> {
  /** The setting's name. */
  title: string;
  /** What the setting does, under the name. */
  about?: ReactNode;
  /** Something small beside the name, such as the plan a locked setting needs: `<PlanBadge plan="Team" />`. */
  badge?: ReactNode;
}

// One setting: what it does on the left, its control (the children) on the right.
export function SettingRow({ title, about, badge, className, children, ...props }: SettingRowProps) {
  return (
    <div data-slot="setting-row" className={cn("ls-set-row", className)} {...props}>
      <div>
        <b>{title}</b>
        {badge ? <> {badge}</> : null}
        {about ? <p>{about}</p> : null}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}
