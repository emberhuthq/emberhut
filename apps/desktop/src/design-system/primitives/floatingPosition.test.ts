import { describe, expect, it } from "vitest";
import { anchorRectFromPoint, computeFloatingPosition, type FloatingRect } from "./floatingPosition.ts";

function makeAnchor(left: number, top: number, width: number, height: number): FloatingRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
}

describe("computeFloatingPosition clamping & flipping math", () => {
  const viewport = { width: 1280, height: 800 };

  it("aligns start, center, and end cleanly when space is ample", () => {
    const anchor = makeAnchor(300, 120, 100, 32);
    const floating = { width: 200, height: 140 };

    expect(computeFloatingPosition({ anchor, floating, viewport, side: "bottom", align: "start" })).toEqual({
      left: 300,
      top: 158,
      side: "bottom",
      maxHeight: 784,
    });

    expect(computeFloatingPosition({ anchor, floating, viewport, side: "bottom", align: "center" })).toEqual({
      left: 250,
      top: 158,
      side: "bottom",
      maxHeight: 784,
    });

    expect(computeFloatingPosition({ anchor, floating, viewport, side: "bottom", align: "end" })).toEqual({
      left: 200,
      top: 158,
      side: "bottom",
      maxHeight: 784,
    });
  });

  it("clamps horizontal overflow to the 8px viewport margin on both right and left edges", () => {
    const rightAnchor = makeAnchor(1160, 40, 100, 32);
    expect(
      computeFloatingPosition({
        anchor: rightAnchor,
        floating: { width: 240, height: 150 },
        viewport,
        align: "start",
      }).left,
    ).toBe(1032);

    const leftAnchor = makeAnchor(12, 40, 60, 32);
    expect(
      computeFloatingPosition({
        anchor: leftAnchor,
        floating: { width: 240, height: 150 },
        viewport,
        align: "end",
      }).left,
    ).toBe(8);
  });

  it("clamps oversized panels safely to the top-left viewport margin", () => {
    const anchor = makeAnchor(400, 300, 120, 32);
    const pos = computeFloatingPosition({
      anchor,
      floating: { width: 1400, height: 900 },
      viewport: { width: 1000, height: 600 },
    });
    expect(pos.left).toBe(8);
    expect(pos.top).toBe(8);
    expect(pos.maxHeight).toBe(584);
  });

  it("flips from bottom to top when below overflows and above offers more room", () => {
    const anchor = makeAnchor(100, 680, 120, 32);
    const pos = computeFloatingPosition({
      anchor,
      floating: { width: 220, height: 180 },
      viewport,
      side: "bottom",
      align: "start",
    });
    expect(pos.side).toBe("top");
    expect(pos.top).toBe(494);
  });

  it("keeps bottom when neither side fits completely and below has more room", () => {
    const anchor = makeAnchor(100, 120, 120, 32);
    const pos = computeFloatingPosition({
      anchor,
      floating: { width: 220, height: 700 },
      viewport,
      side: "bottom",
      align: "start",
    });
    expect(pos.side).toBe("bottom");
    expect(pos.top).toBe(92);
  });

  it("flips top tooltips downward when anchored near the top titlebar edge", () => {
    const titlebarButton = makeAnchor(210, 6, 28, 28);
    const pos = computeFloatingPosition({
      anchor: titlebarButton,
      floating: { width: 140, height: 28 },
      viewport,
      side: "top",
      align: "center",
    });
    expect(pos.side).toBe("bottom");
    expect(pos.top).toBe(40);
    expect(pos.left).toBe(154);
  });

  it("positions point-anchored context menus cleanly inside corners", () => {
    const bottomRight = computeFloatingPosition({
      anchor: anchorRectFromPoint(1265, 785),
      floating: { width: 210, height: 180 },
      viewport,
      side: "bottom",
      align: "start",
      offset: 0,
      margin: 8,
    });
    expect(bottomRight).toEqual({
      left: 1062,
      top: 605,
      side: "top",
      maxHeight: 784,
    });

    const topLeft = computeFloatingPosition({
      anchor: anchorRectFromPoint(0, 0),
      floating: { width: 210, height: 180 },
      viewport,
      side: "bottom",
      align: "start",
      offset: 0,
      margin: 8,
    });
    expect(topLeft).toEqual({
      left: 8,
      top: 8,
      side: "bottom",
      maxHeight: 784,
    });
  });

  it("handles custom offset, margin, and non-finite inputs safely", () => {
    const pos = computeFloatingPosition({
      anchor: { left: 100, top: 100, right: Number.NaN, bottom: Number.NaN, width: 80, height: 20 },
      floating: { width: 120, height: 40 },
      viewport: { width: 800, height: 600 },
      side: "bottom",
      align: "end",
      offset: 10,
      margin: 12,
    });
    expect(pos).toEqual({
      left: 60,
      top: 130,
      side: "bottom",
      maxHeight: 576,
    });
  });
});
