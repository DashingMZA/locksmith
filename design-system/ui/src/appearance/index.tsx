import { useLayoutEffect, useState } from "react";
import type { ComponentProps } from "react";
import { cn } from "cn";
import { Monitor, Moon, Sun } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "../toggle-group";

/** Light, dark, or whatever the computer is set to. */
export type Appearance = "system" | "light" | "dark";

export interface UseAppearanceOptions {
  /**
   * Where the choice is kept on this device (localStorage). "system" is kept as no entry.
   * @default APPEARANCE_STORAGE_KEY ("locksmith-appearance")
   */
  storageKey?: string;
  /** A choice that wins over the stored one on first render, such as one passed in the address. */
  initial?: Appearance;
}

/** Where `useAppearance` keeps the choice unless told otherwise. Read it to pass the choice on, say to a sign-in page. */
export const APPEARANCE_STORAGE_KEY = "locksmith-appearance";

const isAppearance = (v: unknown): v is Appearance => v === "system" || v === "light" || v === "dark";

function stored(key: string): Appearance {
  try {
    const v = localStorage.getItem(key);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/**
 * The appearance this device chose, kept in localStorage, and applied as `<html data-theme>` (which the kit's tokens
 * follow). While it is "system" it follows the computer's light or dark setting as that changes.
 */
export function useAppearance({ storageKey = APPEARANCE_STORAGE_KEY, initial }: UseAppearanceOptions = {}) {
  const [pref, setPref] = useState<Appearance>(() => (isAppearance(initial) ? initial : stored(storageKey)));
  useLayoutEffect(() => {
    try {
      if (pref === "system") localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, pref);
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset["theme"] = pref === "system" ? (mq?.matches ? "dark" : "light") : pref;
    };
    apply();
    mq?.addEventListener?.("change", apply);
    return () => mq?.removeEventListener?.("change", apply);
  }, [pref, storageKey]);
  return [pref, setPref] as const;
}

const CHOICES = [
  ["system", "System", Monitor],
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
] as const;

export interface AppearanceToggleProps extends Omit<
  ComponentProps<typeof ToggleGroup>,
  "type" | "value" | "defaultValue" | "onValueChange" | "children"
> {
  /** The chosen appearance, usually from `useAppearance`. */
  value: Appearance;
  /** Called with the new choice. Pressing the chosen one again does nothing: one is always chosen. */
  onValueChange: (value: Appearance) => void;
  /**
   * Shows each choice's name beside its icon and stretches the toggle to its container, for a settings page or a
   * sidebar. Without it the toggle is three icons, for a corner of a page such as sign-in.
   * @default false
   */
  labels?: boolean;
}

// System, light or dark: a ToggleGroup of three. Pair it with useAppearance.
export function AppearanceToggle({ value, onValueChange, labels = false, className, ...props }: AppearanceToggleProps) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      variant={labels ? "default" : "outline"}
      aria-label="Appearance"
      className={cn(labels && "w-full", className)}
      {...props}
      value={value}
      onValueChange={(v) => isAppearance(v) && onValueChange(v)}
    >
      {CHOICES.map(([v, label, Icon]) => (
        <ToggleGroupItem
          key={v}
          value={v}
          aria-label={labels ? undefined : label}
          title={`Appearance: ${label}`}
          className={labels ? "flex-1" : undefined}
        >
          <Icon />
          {labels ? label : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
