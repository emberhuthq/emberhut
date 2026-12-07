import { describe, expect, it } from "vitest";
import { HEALTH_SCOPE_ITEMS, HEALTH_SCOPE_PRIVACY_NOTES, HEALTH_SCOPE_TITLE, shouldShowHealthScopeSheet } from "./healthScope";

describe("shouldShowHealthScopeSheet", () => {
  it("shows the explanation sheet once when turning Share Health on for the first time", () => {
    expect(shouldShowHealthScopeSheet(true, false)).toBe(true);
  });

  it("skips the sheet after the user has already seen it or when turning Share Health off", () => {
    expect(shouldShowHealthScopeSheet(true, true)).toBe(false);
    expect(shouldShowHealthScopeSheet(false, false)).toBe(false);
    expect(shouldShowHealthScopeSheet(false, true)).toBe(false);
  });
});

describe("HealthKit data scope explanation", () => {
  it("lists all HealthKit categories clearly with read-only privacy notes", () => {
    expect(HEALTH_SCOPE_TITLE).toContain("Apple Health");
    expect(HEALTH_SCOPE_ITEMS.map((i) => i.id)).toEqual(["activity", "sleep", "heart", "body"]);
    expect(HEALTH_SCOPE_PRIVACY_NOTES.some((n) => n.toLowerCase().includes("read-only"))).toBe(true);
    expect(HEALTH_SCOPE_PRIVACY_NOTES.some((n) => n.toLowerCase().includes("daily summaries"))).toBe(true);
  });
});
