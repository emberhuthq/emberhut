import type { ChatMsg, ChatQuote, QuoteInput } from "@/api";
import { plainText } from "@/ui/markdownParse";

export const REPLY_QUOTE_MAX = 1000;
export const MAX_REPLY_QUOTES = 8;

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

function quoteKey(q: ChatQuote): string {
  const excerpt = q.quoted ? (normalizeQuoteExcerpt(q.text) ?? "") : "";
  return `${q.id}\0${q.quoted ? "1" : "0"}\0${excerpt}`;
}

/** Appends a quote unless an exact `(id, quoted, excerpt)` duplicate exists or `max` quotes are already attached. */
export function appendChatQuote(existing: readonly ChatQuote[], next: ChatQuote, max: number = MAX_REPLY_QUOTES): ChatQuote[] {
  const normalized = next.quoted ? { ...next, text: normalizeQuoteExcerpt(next.text) ?? next.text } : next;
  const key = quoteKey(normalized);
  if (existing.some((item) => quoteKey(item) === key)) {
    return [...existing];
  }
  if (existing.length >= max) {
    return [...existing];
  }
  return [...existing, normalized];
}

/** Removes the attached quote at `index` when in bounds. */
export function removeChatQuote(existing: readonly ChatQuote[], index: number): ChatQuote[] {
  if (index < 0 || index >= existing.length) {
    return [...existing];
  }
  return existing.filter((_, i) => i !== index);
}

/** Returns all quotes for a message or pending entry, falling back to legacy single `reply`. */
export function messageQuotesOf(source: { reply?: ChatQuote | null; quotes?: readonly ChatQuote[] | null }): ChatQuote[] {
  if (source.quotes && source.quotes.length > 0) {
    return [...source.quotes];
  }
  if (source.reply) {
    return [source.reply];
  }
  return [];
}

/** Serializes attached quotes into `quotes` + legacy `replyTo`/`replyQuote` wire fields (capped at `MAX_REPLY_QUOTES`). */
export function quotesToWire(quotes: readonly ChatQuote[]): {
  replyTo?: number;
  replyQuote?: string;
  quotes?: QuoteInput[];
} {
  const bounded = quotes.slice(0, MAX_REPLY_QUOTES);
  if (bounded.length === 0) {
    return {};
  }
  const wireQuotes: QuoteInput[] = bounded.map((q) => {
    const excerpt = q.quoted ? normalizeQuoteExcerpt(q.text) : null;
    const comment = q.comment?.trim();
    return {
      messageId: q.id,
      ...(excerpt ? { excerpt } : {}),
      ...(comment ? { comment } : {}),
    };
  });
  const first = wireQuotes[0]!;
  return {
    replyTo: first.messageId,
    ...(first.excerpt ? { replyQuote: first.excerpt } : {}),
    quotes: wireQuotes,
  };
}
