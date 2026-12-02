// Light, dark or the system setting, under the same key as the console, so a choice made here carries over.
import { useLayoutEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@locksmith-hq/ui/toggle-group";

type Appearance = "system" | "light" | "dark";
const KEY = "locksmith-appearance";
const saved = (): Appearance => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
};

const ICONS = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
] as const;

export function AppearanceToggle({ className }: { className?: string }) {
  const [pref, setPref] = useState<Appearance>(saved);
  useLayoutEffect(() => {
    try {
      if (pref === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, pref);
    } catch {
      // Storage is blocked: the choice still holds for this visit.
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = pref === "system" ? (mq.matches ? "dark" : "light") : pref;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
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
