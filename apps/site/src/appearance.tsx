// Dark or light. The page opens dark, the way a terminal does; a visitor who picks light keeps it, under the
// same key as the console.
import { useLayoutEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";

type Appearance = "light" | "dark";
const KEY = "locksmith-appearance";
const saved = (): Appearance => {
  try {
    return localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
};

const ICONS = [
  ["dark", "Dark", Moon],
  ["light", "Light", Sun],
] as const;

export function AppearanceToggle({ className }: { className?: string }) {
  const [pref, setPref] = useState<Appearance>(saved);
  useLayoutEffect(() => {
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      // Storage is blocked: the choice still holds for this visit.
    }
    document.documentElement.dataset.theme = pref;
  }, [pref]);
  return (
    <ToggleGroup
      type="single"
      size="sm"
      variant="outline"
      value={pref}
      onValueChange={(v) => v && setPref(v as Appearance)}
      aria-label="Appearance"
      className={className}
    >
      {ICONS.map(([v, label, I]) => (
        <ToggleGroupItem key={v} value={v} aria-label={label} title={label}>
          <I />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
