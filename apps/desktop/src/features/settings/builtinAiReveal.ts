/** The Built-in AI & Privacy card's anchor in Settings › Privacy & Notifications. */
export const BUILTIN_AI_CARD_ID = "builtin-ai";

let pendingReveal = false;

/** Asks the card to scroll into view and glow once it next mounts. */
export function requestBuiltinAiReveal(): void {
  pendingReveal = true;
}

/** True once after `requestBuiltinAiReveal`. */
export function takeBuiltinAiReveal(): boolean {
  const pending = pendingReveal;
  pendingReveal = false;
  return pending;
}
