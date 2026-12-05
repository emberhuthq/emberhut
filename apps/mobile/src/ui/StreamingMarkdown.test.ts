import { describe, expect, it } from "vitest";
import { balanceStreamingTail, findLastSafeBoundary } from "./streamingMarkdownParse";

describe("StreamingMarkdown helpers", () => {
  it("finds safe blank-line boundaries only outside open code fences", () => {
    const text = "First paragraph.\n\n```rust\nfn a() {}\n\nfn b() {}";
    expect(findLastSafeBoundary(text)).toBe("First paragraph.\n\n".length);

    const closed = "First paragraph.\n\n```rust\nfn a() {}\n```\n\nTail";
    expect(findLastSafeBoundary(closed)).toBe("First paragraph.\n\n```rust\nfn a() {}\n```\n\n".length);
  });

  it("auto-balances unclosed fences, bold markers, and inline code", () => {
    expect(balanceStreamingTail("```ts\nconst x = 1;")).toBe("```ts\nconst x = 1;\n```");
    expect(balanceStreamingTail("Here is **bold")).toBe("Here is **bold**");
    expect(balanceStreamingTail("Call `foo")).toBe("Call `foo`");
    expect(balanceStreamingTail("Closed **bold**.")).toBe("Closed **bold**.");
    expect(balanceStreamingTail("```sh\necho `ok\n```\nAfter **closed** fence")).toBe("```sh\necho `ok\n```\nAfter **closed** fence");
  });

  it("holds blank-line boundaries inside open display math and never auto-closes math delimiters", () => {
    const openMath = "Intro.\n\n$$\na = 1\n\nb = 2";
    expect(findLastSafeBoundary(openMath)).toBe("Intro.\n\n".length);

    const closedMath = "Intro.\n\n$$\na = 1\n\nb = 2\n$$\n\nTail";
    expect(findLastSafeBoundary(closedMath)).toBe("Intro.\n\n$$\na = 1\n\nb = 2\n$$\n\n".length);

    const openBrackets = "Intro.\n\n\\[\na = 1\n\nb = 2";
    expect(findLastSafeBoundary(openBrackets)).toBe("Intro.\n\n".length);

    expect(balanceStreamingTail("Computing $\\frac{19}{")).toBe("Computing $\\frac{19}{");
    expect(balanceStreamingTail("$$R(t, S) = \\left(1 +")).toBe("$$R(t, S) = \\left(1 +");
    expect(balanceStreamingTail("Inline \\(x^2 +")).toBe("Inline \\(x^2 +");
    expect(balanceStreamingTail("Math $a ** b$ stays closed")).toBe("Math $a ** b$ stays closed");
  });
});
