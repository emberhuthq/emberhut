import { describe, expect, it } from "vitest";
import type { ChatMsg } from "@/api";
import { canQuoteMessage, extractSelectedQuote, normalizeQuoteExcerpt, REPLY_QUOTE_MAX, selectableMessageText } from "./quoteSelection";
import { quoteExcerptOf } from "./rows";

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
});
