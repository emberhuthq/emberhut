/**
 * A provider instance's badge: its initials on its accent colour, in black or white, whichever reads better by WCAG
 * contrast; nothing hashed. Without an accent it is neutral, in the app's own colours.
 */

import type { ProviderInstance } from "@/api";
import { normalHex } from "@/features/settings/contrast";
import { contrast } from "@/theme/colors";

/** Black or white, whichever has the higher WCAG contrast on `fill` ("#rrggbb"); white wins a tie. */
export function badgeInk(fill: string): "#000000" | "#FFFFFF" {
  const hex = normalHex(fill);
  if (!hex) return "#FFFFFF";
  return contrast("#FFFFFF", hex) >= contrast("#000000", hex) ? "#FFFFFF" : "#000000";
}

/** How a badge looks: its letters, and its fill and ink when it has an accent (none: neutral). */
export interface BadgeLook {
  initials: string;
  fill?: string;
  ink?: string;
  /** What a screen reader says for it. */
  label: string;
}

/** Up to two letters from a label, as the server makes them: the words' first letters ("Team Max" → "TM"). */
export function initialsOf(label: string): string {
  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]) : [...(words[0] ?? "")].slice(0, 2);
  return letters.join("").toUpperCase() || "?";
}

/** An instance's badge; its own initials, else ones from its label. */
export function badgeLook(instance: Pick<ProviderInstance, "label" | "initials" | "accent">): BadgeLook {
  const initials = instance.initials.trim() || initialsOf(instance.label);
  const fill = instance.accent ? (normalHex(instance.accent) ?? undefined) : undefined;
  return { initials, label: instance.label, ...(fill ? { fill, ink: badgeInk(fill) } : {}) };
}

/** The accents the detail screen offers, plus None. */
export const accentSwatches = [
  "#C2410C",
  "#B45309",
  "#15803D",
  "#0E7490",
  "#1D4ED8",
  "#6D28D9",
  "#BE185D",
  "#F59E0B",
  "#84CC16",
  "#E5E7EB",
] as const;

/** Whether two accents are the same colour (case and a missing # aside). */
export function sameAccent(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = a ? normalHex(a) : null;
  const y = b ? normalHex(b) : null;
  return x === y;
}
