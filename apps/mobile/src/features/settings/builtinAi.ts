/**
 * Built-in AI & Privacy (Settings › Privacy): the one choice of how OpenSecond's built-in services run, a model of your own's
 * form, and what a test said. Kept pure for the tests; BuiltinAiSection.tsx draws it.
 */

import type { BuiltinAiMode, BuiltinAiTestResult, BuiltinAiUpdate, BuiltinAiView } from "@/api";

export const builtinAiTitle = "Built-in AI & Privacy";
export const builtinAiSubtitle = "Choose how OpenSecond's built-in services (Focus, Memory, Guided Setup) run.";

export interface BuiltinAiChoice {
  mode: BuiltinAiMode;
  label: string;
  line: string;
  /** A small tag beside the label. */
  tag?: string;
}

/** The four choices, in the order they show. */
export const builtinAiChoices: readonly BuiltinAiChoice[] = [
  { mode: "ember_lite", label: "Ember Lite", tag: "Default", line: "Included, stateless, zero retention — works out of the box." },
  { mode: "local", label: "Local on this device", line: "Runs privately on your device. Nothing is sent out." },
  { mode: "custom", label: "Your own model", line: "Any OpenAI-compatible address, with a model and an optional key." },
  { mode: "off", label: "Manual only (Off)", line: "No background AI calls. Focus follows task plans and pins only." },
];

/** What the custom model form holds: the address, the model, and a key typed in (never shown back). */
export interface CustomDraft {
  url: string;
  model: string;
  key: string;
}

/** The form as the saved settings leave it: the key always starts empty. */
export function draftFrom(view: Pick<BuiltinAiView, "customUrl" | "customModel"> | undefined): CustomDraft {
  return { url: view?.customUrl ?? "", model: view?.customModel ?? "", key: "" };
}

/** Whether a custom model can be saved: an http(s) address and a model name. */
export function customComplete(draft: CustomDraft): boolean {
  return /^https?:\/\/\S+$/i.test(draft.url.trim()) && draft.model.trim() !== "";
}

/**
 * What picking `mode` sends. A model of your own sends the form with it (a key only when one was typed: an empty box keeps
 * the saved one); the other choices send the mode alone.
 */
export function updateFor(mode: BuiltinAiMode, draft?: CustomDraft): BuiltinAiUpdate {
  if (mode !== "custom" || !draft) return { mode };
  const key = draft.key.trim();
  return {
    mode,
    customUrl: draft.url.trim() || null,
    customModel: draft.model.trim() || null,
    ...(key !== "" ? { customKey: key } : {}),
  };
}

/** Whether choosing `mode` can be sent now: a model of your own needs the form filled in first. */
export function canPick(mode: BuiltinAiMode, draft: CustomDraft): boolean {
  return mode !== "custom" || customComplete(draft);
}

/** A test's answer, as the card shows it: green when it worked, red when not. */
export function testLine(result: BuiltinAiTestResult): { text: string; tone: "done" | "danger" } {
  const text = result.message.trim() || (result.ok ? "It worked." : "It didn't work.");
  return { text, tone: result.ok ? "done" : "danger" };
}

/** The hint to show: the server's plain reason, when it gives one. */
export function hintLine(view: Pick<BuiltinAiView, "hint">): string | null {
  return view.hint?.trim() || null;
}

/** The line under the key box: whether one is saved. */
export function keyLine(view: Pick<BuiltinAiView, "customKeySaved"> | undefined): string {
  return view?.customKeySaved
    ? "A key is saved. Type a new one to replace it."
    : "Optional. Saved on your Home computer, never shown again.";
}
