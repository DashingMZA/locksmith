import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";
import { kindIconFor } from "../kind-icon";

export interface ScopeChipProps extends ComponentProps<"span"> {
  /**
   * Icon on the tag. Defaults to the kind's icon when the text is a kind (`mcp` gets the MCP logo, `http` a globe,
   * `git` a branch, `aws` a cloud, `db` a database, `run` a play mark), and to a key for any other scope.
   */
  icon?: ReactNode;
}

// A key tag for one permission an agent holds, such as `repo:read`, or what a session uses, such as `mcp` or `http`.
export function ScopeChip({ icon, className, children, ...props }: ScopeChipProps) {
  const Icon = kindIconFor(typeof children === "string" ? children : null);
  return (
    <span data-slot="scope-chip" className={cn("ls-scope", className)} {...props}>
      {icon ?? <Icon />}
      {children}
    </span>
  );
}
