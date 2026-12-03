import type { ChatMsg, ChatQuote, QuoteInput } from "@/api/types.ts";
import { MAX_REPLY_QUOTES, REPLY_QUOTE_MAX } from "@/api/wire.ts";
import { normalizeQuoteExcerpt } from "./quoteSelection.ts";

export { MAX_REPLY_QUOTES, REPLY_QUOTE_MAX };

export interface ReplyTarget {
  messageId: number;
  mine: boolean;
  previewText: string;
  at?: string | null;
  quotedExcerpt?: string | null;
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

/** Appends a quote/reply target unless an exact `(messageId, excerpt)` duplicate already exists or `max` items are present. */
export function appendReplyTarget(existing: readonly ReplyTarget[], next: ReplyTarget, max: number = MAX_REPLY_QUOTES): ReplyTarget[] {
  const normalized = normalizeReplyTarget(next);
  const key = replyTargetKey(normalized);
  if (existing.some((item) => replyTargetKey(normalizeReplyTarget(item)) === key)) {
    return [...existing];
  }
  if (existing.length >= max) {
    return [...existing];
  }
  return [...existing, normalized];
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
    return {
      messageId: target.messageId,
      ...(excerpt ? { excerpt } : {}),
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
