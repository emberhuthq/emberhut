import type { ChatMsg } from "@/api";
import { plainText } from "@/ui/markdownParse";

export const REPLY_QUOTE_MAX = 1000;

/** Turns a message's stored text into selectable plain text preserving paragraph breaks. */
export function selectableMessageText(raw: string): string {
  return raw
    .split("\n")
    .map((line) => plainText(line.replace(/^#{1,6}\s+/, "")).replace(/[ \t]+$/g, ""))
    .join("\n")
    .trim();
}

/** Trims outer whitespace, rejects blanks, and caps excerpts at `REPLY_QUOTE_MAX` Unicode characters. */
export function normalizeQuoteExcerpt(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const chars = [...trimmed];
  return chars.length <= REPLY_QUOTE_MAX ? trimmed : chars.slice(0, REPLY_QUOTE_MAX).join("");
}

/** Extracts and normalizes the highlighted slice of `text` for a native `TextInput` selection range. */
export function extractSelectedQuote(text: string, selection: { start: number; end: number }): string | null {
  const len = text.length;
  const lo = Math.max(0, Math.min(selection.start, selection.end, len));
  const hi = Math.max(0, Math.min(Math.max(selection.start, selection.end), len));
  if (lo === hi) return null;
  return normalizeQuoteExcerpt(text.slice(lo, hi));
}

/** Whether a message exposes selectable text for quoting (excludes event lines and empty messages). */
export function canQuoteMessage(m: ChatMsg): boolean {
  return !m.event && selectableMessageText(m.text).length > 0;
}
