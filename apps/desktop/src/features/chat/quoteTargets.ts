import type { ChatMsg, ChatQuote, QuoteInput } from "@/api/types.ts";
import { MAX_REPLY_QUOTES, QUOTE_COMMENT_MAX, REPLY_QUOTE_MAX } from "@/api/wire.ts";
import { normalizeQuoteExcerpt } from "./quoteSelection.ts";

export { MAX_REPLY_QUOTES, REPLY_QUOTE_MAX };

export interface ReplyTarget {
  messageId: number;
  mine: boolean;
  previewText: string;
  at?: string | null;
  quotedExcerpt?: string | null;
  /** What the person says about this quote in particular. */
  comment?: string | null;
}

/** Trims a quote's comment, collapses blanks to null, and caps it at 4000 code points. */
export function normalizeQuoteComment(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return [...trimmed].slice(0, QUOTE_COMMENT_MAX).join("");
}

/** Whether any of `targets` carries a comment: then the reply says something even with no text. */
export function hasQuoteComment(targets: readonly ReplyTarget[]): boolean {
  return targets.some((t) => normalizeQuoteComment(t.comment) !== null);
}

function normalizeReplyTarget(target: ReplyTarget): ReplyTarget {
  const excerpt = target.quotedExcerpt ? normalizeQuoteExcerpt(target.quotedExcerpt) : null;
  return {
    ...target,
    previewText: excerpt ?? target.previewText,
    quotedExcerpt: excerpt,
  };
}

function replyTargetKey(target: ReplyTarget): string {
  return `${target.messageId}\0${target.quotedExcerpt ?? ""}`;
}

/**
 * Appends a quote/reply target unless `max` items are present. An exact `(messageId, excerpt)` duplicate is not added
 * again; a comment it brings replaces the one already there.
 */
export function appendReplyTarget(existing: readonly ReplyTarget[], next: ReplyTarget, max: number = MAX_REPLY_QUOTES): ReplyTarget[] {
  const normalized = normalizeReplyTarget(next);
  const key = replyTargetKey(normalized);
  const at = existing.findIndex((item) => replyTargetKey(normalizeReplyTarget(item)) === key);
  if (at >= 0) {
    return normalized.comment ? setReplyCommentAt(existing, at, normalized.comment) : [...existing];
  }
  if (existing.length >= max) {
    return [...existing];
  }
  return [...existing, normalized];
}

/** Sets (or, when blank, clears) the comment of the quote/reply target at `index`; the text is kept as typed. */
export function setReplyCommentAt(existing: readonly ReplyTarget[], index: number, comment: string): ReplyTarget[] {
  return existing.map((item, i) => (i === index ? { ...item, comment: comment || null } : item));
}

/** Removes the quote/reply target at `index` when in bounds. */
export function removeReplyTargetAt(existing: readonly ReplyTarget[], index: number): ReplyTarget[] {
  if (index < 0 || index >= existing.length) {
    return [...existing];
  }
  return existing.filter((_, i) => i !== index);
}

/** Converts composer reply targets into wire `QuoteInput` payloads (capped at `MAX_REPLY_QUOTES`). */
export function replyTargetsToQuoteInputs(targets: readonly ReplyTarget[]): QuoteInput[] {
  return targets.slice(0, MAX_REPLY_QUOTES).map((target) => {
    const excerpt = target.quotedExcerpt ? normalizeQuoteExcerpt(target.quotedExcerpt) : null;
    const comment = normalizeQuoteComment(target.comment);
    return {
      messageId: target.messageId,
      ...(excerpt ? { excerpt } : {}),
      ...(comment ? { comment } : {}),
    };
  });
}

/** Converts composer reply targets into optimistic `ChatQuote` entries preserving order. */
export function replyTargetsToChatQuotes(targets: readonly ReplyTarget[]): ChatQuote[] {
  return targets.slice(0, MAX_REPLY_QUOTES).map((target) => {
    const excerpt = target.quotedExcerpt ? normalizeQuoteExcerpt(target.quotedExcerpt) : null;
    return {
      id: target.messageId,
      mine: target.mine,
      at: target.at ?? null,
      text: excerpt ?? target.previewText,
      quoted: Boolean(excerpt),
      comment: normalizeQuoteComment(target.comment),
    };
  });
}

/** Resolves all quotes for a rendered message, falling back to legacy single `reply` when `quotes` is absent. */
export function messageQuotesOf(message: Pick<ChatMsg, "reply" | "quotes">): ChatQuote[] {
  if (message.quotes && message.quotes.length > 0) {
    return message.quotes;
  }
  if (message.reply) {
    return [message.reply];
  }
  return [];
}
