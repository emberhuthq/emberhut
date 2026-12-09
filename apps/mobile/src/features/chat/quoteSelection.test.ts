import { describe, expect, it } from "vitest";
import type { ChatMsg } from "@/api";
import {
  appendChatQuote,
  canQuoteMessage,
  extractSelectedQuote,
  MAX_REPLY_QUOTES,
  messageQuotesOf,
  normalizeQuoteExcerpt,
  quotesToWire,
  removeChatQuote,
  REPLY_QUOTE_MAX,
  selectableMessageText,
} from "./quoteSelection";
import { quoteExcerptOf, quoteOf } from "./rows";

const msg = (id: number, text: string, extra: Partial<ChatMsg> = {}): ChatMsg => ({
  id,
  mine: false,
  text,
  time: "10:00",
  at: "2026-11-24T09:00:00Z",
  ...extra,
});

describe("quoteSelection", () => {
  it("strips markdown links and headings while preserving line breaks", () => {
    const raw = "# Plan\nReview [the spec](https://example.com/spec) and **deploy** `$100`.\nSecond paragraph.";
    expect(selectableMessageText(raw)).toBe("Plan\nReview the spec and deploy $100.\nSecond paragraph.");
  });

  it("normalizes blank and over-long excerpts by Unicode characters", () => {
    expect(normalizeQuoteExcerpt("   \n\t  ")).toBeNull();
    expect(normalizeQuoteExcerpt("  selected phrase  ")).toBe("selected phrase");
    const longText = "é".repeat(REPLY_QUOTE_MAX + 25);
    const bounded = normalizeQuoteExcerpt(longText);
    expect(bounded).not.toBeNull();
    expect([...bounded!]).toHaveLength(REPLY_QUOTE_MAX);
  });

  it("extracts normal and reversed non-empty selection ranges and rejects collapsed or blank ones", () => {
    const text = "First sentence.   Second sentence here.";
    expect(extractSelectedQuote(text, { start: 0, end: 15 })).toBe("First sentence.");
    expect(extractSelectedQuote(text, { start: 38, end: 18 })).toBe("Second sentence here");
    expect(extractSelectedQuote(text, { start: 5, end: 5 })).toBeNull();
    expect(extractSelectedQuote(text, { start: 15, end: 18 })).toBeNull();
  });

  it("excludes event lines and empty messages from quoting", () => {
    expect(canQuoteMessage(msg(1, "hello"))).toBe(true);
    expect(canQuoteMessage(msg(2, "- [checkin] cron", { event: true }))).toBe(false);
    expect(canQuoteMessage(msg(3, "   "))).toBe(false);
  });

  it("builds excerpt quotes preserving parent metadata and marking quoted true", () => {
    const pic = { name: "chart.png", url: "/uploads/chart.png", kind: "image" as const };
    const parent = msg(42, "Full parent text", { mine: true, files: [pic] });
    expect(quoteExcerptOf(parent, "  parent text  ")).toEqual({
      id: 42,
      mine: true,
      at: "2026-11-24T09:00:00Z",
      text: "parent text",
      file: pic,
      quoted: true,
    });
    expect(quoteExcerptOf(msg(43, "event", { event: true }), "event")).toBeNull();
    expect(quoteExcerptOf(parent, "   ")).toBeNull();
  });

  it("appends quotes across messages/excerpts, dedupes exact pairs, caps at 8, removes, and serializes wire fields", () => {
    const m1 = msg(10, "First parent message");
    const m2 = msg(11, "Second parent message", { mine: true });
    const q1 = quoteExcerptOf(m1, "First parent")!;
    const q1Dup = quoteExcerptOf(m1, "  First parent  ")!;
    const q2 = quoteExcerptOf(m1, "parent message")!;
    const q3 = quoteOf(m2);
    const q3Dup = quoteOf(m2);

    let stack = appendChatQuote([], q1);
    stack = appendChatQuote(stack, q1Dup); // exact duplicate ignored
    stack = appendChatQuote(stack, q2); // same message, different excerpt kept
    stack = appendChatQuote(stack, q3);
    stack = appendChatQuote(stack, q3Dup); // duplicate whole-message reply ignored

    expect(stack).toHaveLength(3);
    expect(stack.map((q) => [q.id, q.quoted ?? false, q.text])).toEqual([
      [10, true, "First parent"],
      [10, true, "parent message"],
      [11, false, "Second parent message"],
    ]);

    for (let i = 4; i <= MAX_REPLY_QUOTES + 3; i += 1) {
      stack = appendChatQuote(stack, quoteExcerptOf(msg(100 + i, `Line ${i}`), `Line ${i}`)!);
    }
    expect(stack).toHaveLength(MAX_REPLY_QUOTES);
    expect(stack.at(-1)?.id).toBe(100 + MAX_REPLY_QUOTES);

    const trimmed = removeChatQuote(stack, 1);
    expect(trimmed).toHaveLength(MAX_REPLY_QUOTES - 1);
    expect(trimmed[1]?.id).toBe(11);

    expect(quotesToWire([])).toEqual({});
    expect(
      quotesToWire([
        { ...q1, comment: "  why?  " },
        { ...q3, comment: "   " },
      ]).quotes,
    ).toEqual([{ messageId: 10, excerpt: "First parent", comment: "why?" }, { messageId: 11 }]);
    expect(quotesToWire(stack.slice(0, 3))).toEqual({
      replyTo: 10,
      replyQuote: "First parent",
      quotes: [{ messageId: 10, excerpt: "First parent" }, { messageId: 10, excerpt: "parent message" }, { messageId: 11 }],
    });
    expect(quotesToWire([q3])).toEqual({
      replyTo: 11,
      quotes: [{ messageId: 11 }],
    });

    expect(messageQuotesOf({ quotes: [q1, q2], reply: q1 })).toEqual([q1, q2]);
    expect(messageQuotesOf({ reply: q3 })).toEqual([q3]);
    expect(messageQuotesOf({})).toEqual([]);
  });
});
