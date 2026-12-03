import { describe, expect, it } from "vitest";
import {
  clampFixedPaneWidth,
  clampProportionalWidth,
  normalizeShare,
  proportionalPixelsFromShare,
  proportionalShareFromPixels,
  REPORT_PANE_DEFAULTS,
} from "./splitPaneMath.ts";

describe("SplitPane clamping math", () => {
  const sidebarBounds = { minPx: 190, maxPx: 420, defaultPx: 260, minOtherPx: 420 };

  it("clamps fixed sidebar widths within min/max and protects remaining workspace width", () => {
    expect(clampFixedPaneWidth(260, 1280, sidebarBounds)).toBe(260);
    expect(clampFixedPaneWidth(120, 1280, sidebarBounds)).toBe(190);
    expect(clampFixedPaneWidth(600, 1280, sidebarBounds)).toBe(420);
    expect(clampFixedPaneWidth(400, 700, sidebarBounds)).toBe(280);
    expect(clampFixedPaneWidth(260, 0, sidebarBounds)).toBe(0);
  });

  it("matches GPUI report panel proportional bounds (46% default, MIN_PANEL=380, MIN_CHAT=360)", () => {
    const withSidebar = (win: number) => win - 260;

    expect(proportionalPixelsFromShare(REPORT_PANE_DEFAULTS.defaultShare, 1500, withSidebar(1500))).toBe(690);
    expect(proportionalPixelsFromShare(0.2, 1500, withSidebar(1500))).toBe(380);
    expect(proportionalPixelsFromShare(0.9, 1400, withSidebar(1400))).toBe(780);
    expect(proportionalPixelsFromShare(0.46, 900, withSidebar(900))).toBe(380);
    expect(clampProportionalWidth(500, 240)).toBe(240);
  });

  it("round-trips dragged pixels back to clamped window shares", () => {
    const share = proportionalShareFromPixels(504, 1260, 1000);
    expect(share).not.toBeNull();
    expect(Math.abs((share ?? 0) - 0.4)).toBeLessThan(1e-6);
    expect(proportionalPixelsFromShare(share!, 2520, 2260)).toBe(1008);
    expect(proportionalShareFromPixels(400, 0, 0)).toBeNull();
  });

  it("rejects invalid proportional shares", () => {
    for (const bad of [0, -0.2, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(normalizeShare(bad)).toBeNull();
    }
    expect(normalizeShare(0.46)).toBe(0.46);
  });
});
