import { describe, expect, it } from "vitest";
import type { RoomContextUsage } from "@/api";
import { clampContextPercent, contextSeverity, formatCompactedLabel, formatTokenCount, hasDisplayableContext } from "./contextFormat";

describe("contextFormat", () => {
  it("formats token counts cleanly across scales", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(-10)).toBe("0");
    expect(formatTokenCount(Number.NaN)).toBe("0");
    expect(formatTokenCount(850)).toBe("850");
    expect(formatTokenCount(14_400)).toBe("14.4k");
    expect(formatTokenCount(14_000)).toBe("14k");
    expect(formatTokenCount(120_000)).toBe("120k");
    expect(formatTokenCount(999_960)).toBe("1M");
    expect(formatTokenCount(1_250_000)).toBe("1.3M");
  });

  it("clamps percentages and assigns severity thresholds", () => {
    expect(clampContextPercent(-5)).toBe(0);
    expect(clampContextPercent(105)).toBe(100);
    expect(clampContextPercent(41.6)).toBe(42);
    expect(clampContextPercent(Number.NaN)).toBe(0);

    expect(contextSeverity(0)).toBe("normal");
    expect(contextSeverity(74)).toBe("normal");
    expect(contextSeverity(75)).toBe("warning");
    expect(contextSeverity(89)).toBe("warning");
    expect(contextSeverity(90)).toBe("danger");
    expect(contextSeverity(100)).toBe("danger");
  });

  it("checks displayable context windows", () => {
    const valid: RoomContextUsage = {
      usedTokens: 25_000,
      maxTokens: 200_000,
      percent: 13,
      estimated: false,
      updatedAt: "2026-12-03T12:00:00.000Z",
    };
    expect(hasDisplayableContext(valid)).toBe(true);
    expect(hasDisplayableContext({ ...valid, maxTokens: 0 })).toBe(false);
    expect(hasDisplayableContext({ ...valid, usedTokens: Number.NaN })).toBe(false);
    expect(hasDisplayableContext(null)).toBe(false);
    expect(hasDisplayableContext(undefined)).toBe(false);
  });

  it("formats compaction timestamps relative to now", () => {
    const now = Date.parse("2026-12-03T12:00:00.000Z");
    expect(formatCompactedLabel(null, now)).toBeNull();
    expect(formatCompactedLabel("2026-12-03T11:59:30.000Z", now)).toBe("just now");
    expect(formatCompactedLabel("2026-12-03T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatCompactedLabel("2026-12-03T10:00:00.000Z", now)).toBe("2h ago");
    expect(formatCompactedLabel("2026-12-01T12:00:00.000Z", now)).toBe("2d ago");
    expect(formatCompactedLabel("2026-11-20T12:00:00.000Z", now)).toBe("2026-11-20");
  });
});
