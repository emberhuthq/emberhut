/**
 * Focus in Settings: how it reads your messages (one of four ways), how that stands now, and what a test said. Kept pure
 * for the tests; FocusScreen.tsx draws it.
 */

import type {
  FocusConfigUpdate,
  FocusConfigView,
  FocusExtractionMode,
  FocusExtractionStatusView,
  FocusReadingMode,
  FocusTestResult,
} from "@/api";
import type { ChipTone } from "@/ui";

/** What Focus is, in two plain lines. */
export const focusExplainer = [
  "Focus keeps track of what you're working on in each room.",
  "It follows your messages, task plans and anything you pin, so replies stay on track.",
] as const;

export interface ModeOption {
  mode: FocusReadingMode;
  label: string;
  line: string;
}

/** The four ways, in the order they show. */
export const modeOptions: readonly ModeOption[] = [
  { mode: "auto_lite", label: "Auto · Ember Lite", line: "Ember Lite reads your messages. Needs you signed in." },
  { mode: "perceive_local", label: "Local · Perceive", line: "Read on your Home computer. Nothing leaves it." },
  { mode: "custom_endpoint", label: "Custom model", line: "Your own model, at an address you give." },
  { mode: "manual_and_tasks_only", label: "Tasks & Manual", line: "Only your task plans and what you pin." },
];

/** The label a way goes by. */
export function modeLabel(mode: FocusReadingMode): string {
  return modeOptions.find((option) => option.mode === mode)?.label ?? mode;
}

/** A mode in effect as one of the four ways: an older server's `llm_structured` is a custom model. */
export function readingMode(mode: FocusExtractionMode): FocusReadingMode {
  return mode === "llm_structured" ? "custom_endpoint" : mode;
}

export interface FocusBadge {
  label: string;
  tone: ChipTone;
  /** Why what runs isn't what was picked, when it isn't. */
  hint: string | null;
}

/** The status badge: what reads messages now, and a hint when that isn't what was picked. */
export function focusBadge(status: FocusExtractionStatusView): FocusBadge {
  const now = readingMode(status.mode);
  const falling = status.configuredMode !== undefined && status.configuredMode !== now;
  const hint = status.hint?.trim() || null;
  const tone: ChipTone = falling ? "warning" : now === "manual_and_tasks_only" ? "muted" : "done";
  return { label: status.label || modeLabel(now), tone, hint: falling || hint ? hint : null };
}

/** What the custom model form holds: the address, the model, and a key typed in (never shown back). */
export interface CustomDraft {
  url: string;
  model: string;
  key: string;
}

/** The form as the saved settings leave it: the key always starts empty. */
export function draftFrom(config: Pick<FocusConfigView, "customUrl" | "customModel"> | undefined): CustomDraft {
  return { url: config?.customUrl ?? "", model: config?.customModel ?? "", key: "" };
}

/** Whether a custom model can be saved: an http(s) address and a model name. */
export function customComplete(draft: CustomDraft): boolean {
  return /^https?:\/\/\S+$/i.test(draft.url.trim()) && draft.model.trim() !== "";
}

/**
 * What picking `mode` sends. A custom model sends the form with it (a key only when one was typed: an empty box keeps the
 * saved one); the other ways send the mode alone.
 */
export function updateFor(mode: FocusReadingMode, draft?: CustomDraft): FocusConfigUpdate {
  if (mode !== "custom_endpoint" || !draft) return { mode };
  const key = draft.key.trim();
  return {
    mode,
    customUrl: draft.url.trim() || null,
    customModel: draft.model.trim() || null,
    ...(key !== "" ? { customKey: key } : {}),
  };
}

/** Whether choosing `mode` can be sent now: a custom model needs the form filled in first. */
export function canPick(mode: FocusReadingMode, draft: CustomDraft): boolean {
  return mode !== "custom_endpoint" || customComplete(draft);
}

/** A test's answer, as the screen shows it. */
export function testLine(result: FocusTestResult): { text: string; tone: "done" | "danger" } {
  const text = result.message.trim() || (result.ok ? "It worked." : "It didn't work.");
  return { text, tone: result.ok ? "done" : "danger" };
}

/** The line under the key box: whether one is saved. */
export function keyLine(config: Pick<FocusConfigView, "customKeySaved"> | undefined): string {
  return config?.customKeySaved
    ? "A key is saved. Type a new one to replace it."
    : "Optional. Saved on your Home computer, never shown again.";
}
