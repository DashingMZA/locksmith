// Light, dark or the system setting, kept on this device so the choice made on the sign-in page carries into
// the console. The kit's tokens follow <html data-theme>.
import { useLayoutEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";

export type Appearance = "system" | "light" | "dark";
export const APPEARANCE_KEY = "locksmith-appearance";
const saved = (): Appearance => {
  const v = localStorage.getItem(APPEARANCE_KEY);
  return v === "light" || v === "dark" ? v : "system";
};

export function useAppearance() {
  const [pref, setPref] = useState<Appearance>(saved);
  useLayoutEffect(() => {
    if (pref === "system") localStorage.removeItem(APPEARANCE_KEY);
    else localStorage.setItem(APPEARANCE_KEY, pref);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = pref === "system" ? (mq.matches ? "dark" : "light") : pref;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [pref]);
  return [pref, setPref] as const;
}

const ICONS = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
] as const;

/** Icon-only switch for pages without the console's menus, such as sign-in. */
export function AppearanceToggle({ className }: { className?: string }) {
  const [pref, setPref] = useAppearance();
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
