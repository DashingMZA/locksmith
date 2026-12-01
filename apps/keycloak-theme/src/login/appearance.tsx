// Light, dark or the system setting on Keycloak's pages, kept on this device. The same control as the console's
// sign-in page (apps/web/src/console/appearance.tsx); Keycloak runs on its own origin, so it keeps its own choice.
import { useLayoutEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";

export type Appearance = "system" | "light" | "dark";
const APPEARANCE_KEY = "locksmith-appearance";
// The console's sign-in page passes its choice as `ls_theme` on the authorize URL (Keycloak ignores the parameter).
const saved = (): Appearance => {
  const v = new URLSearchParams(location.search).get("ls_theme") ?? localStorage.getItem(APPEARANCE_KEY);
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
