// The kebab at the end of a table row: what can be done with that row's item (an environment, a secret).
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@locksmith-hq/ui/dropdown-menu";
import { KebabButton } from "@locksmith-hq/ui/kebab-button";

export interface RowAction {
  label: string;
  run: () => void;
  danger?: boolean;
}

/** `name` is the row's item, for the button's screen-reader name. A destructive action sits after a separator. */
export function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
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
      <DropdownMenuContent align="end">
        {safe.map(item)}
        {safe.length > 0 && danger.length > 0 && <DropdownMenuSeparator />}
        {danger.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
