import type { OpenSecondState, LinkDirection, LinkKind } from "@/api";

/** Maximum length in characters of a node's distilled summary card. */
export const CARD_MAX_CHARS = 1500;

/** Unicode code point count matching the server's character limit check. */
export function cardCharCount(text: string): number {
  return [...text].length;
}

/** Returns a user-facing validation error if `text` is blank or exceeds 1 500 characters, else null. */
export function validateCardSummary(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return "Card summary cannot be empty.";
  if (cardCharCount(trimmed) > CARD_MAX_CHARS) return `Card summary exceeds ${CARD_MAX_CHARS} characters.`;
  return null;
}

/** Human-readable relationship badge (`depends_on →`, `informs ←`, `relates_to ↔`). */
export function linkKindLabel(kind: LinkKind, direction: LinkDirection): string {
  const arrow = direction === "outgoing" ? "→" : direction === "incoming" ? "←" : "↔";
  return `${kind} ${arrow}`;
}

/** Candidate destination nodes for adding a sideways link from `currentRoom`. */
export function linkTargets(state: OpenSecondState | undefined, currentRoom: number): { id: number; name: string }[] {
  if (!state) return [];
  const out: { id: number; name: string }[] = [];
  const seen = new Set<number>([currentRoom]);
  for (const room of state.rooms ?? []) {
    if (!room.active || room.task != null || seen.has(room.id)) continue;
    seen.add(room.id);
    out.push({ id: room.id, name: room.name });
  }
  for (const thread of state.taskThreads ?? []) {
    if (seen.has(thread.room)) continue;
    seen.add(thread.room);
    out.push({ id: thread.room, name: `${thread.key} · ${thread.title}` });
  }
  return out;
}
