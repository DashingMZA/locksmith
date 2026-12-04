import type { ComponentProps } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../dropdown-menu";
import { KebabButton } from "../kebab-button";

export interface RowAction {
  /** What the menu item says: "Rename", "Delete". */
  label: string;
  /** Called when the item is chosen. */
  run: () => void;
  /** Marks an action that destroys something. It is shown in red, after a separator, below the safe ones. */
  danger?: boolean;
}

export interface RowActionsProps extends Omit<ComponentProps<typeof DropdownMenuContent>, "children"> {
  /** The row's item, for the button's screen-reader name: "Actions for <name>". */
  name: string;
  /** The actions, in order. Nothing is rendered when the list is empty. */
  actions: RowAction[];
}

// The kebab at the end of a table row or card: what can be done with that one item. A DropdownMenu on a KebabButton;
// destructive actions sit after a separator. Other DropdownMenuContent props (align, side) pass through.
export function RowActions({ name, actions, align = "end", ...props }: RowActionsProps) {
  if (actions.length === 0) return null;
  const safe = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);
  const item = (a: RowAction) => (
    <DropdownMenuItem key={a.label} variant={a.danger ? "destructive" : "default"} onSelect={a.run}>
      {a.label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <KebabButton type="button" label={`Actions for ${name}`} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} {...props}>
        {safe.map(item)}
        {safe.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
        {danger.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
