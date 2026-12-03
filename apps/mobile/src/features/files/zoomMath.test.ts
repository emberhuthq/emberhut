import { describe, expect, it } from "vitest";
import {
  DOUBLE_TAP_DELAY_MS,
  DOUBLE_TAP_MAX_DISTANCE,
  DOUBLE_TAP_ZOOM_SCALE,
  MAX_ZOOM_SCALE,
  MIN_ZOOM_SCALE,
  clampPan,
  clampScale,
  doubleTapTransform,
  fittedImageSize,
  isDoubleTap,
  isZoomedScale,
  panBounds,
  pinchTransform,
  resetZoomRect,
  touchDistance,
  touchMidpoint,
  zoomRectForDoubleTap,
} from "./zoomMath";

describe("clampScale & isZoomedScale", () => {
  it("clamps zoom scales into [1, 5] and handles non-finite inputs", () => {
    expect(clampScale(MIN_ZOOM_SCALE)).toBe(1);
    expect(clampScale(2.5)).toBe(2.5);
    expect(clampScale(MAX_ZOOM_SCALE)).toBe(5);
    expect(clampScale(0.4)).toBe(1);
    expect(clampScale(8.2)).toBe(5);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampScale(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(clampScale(3, 4, 2)).toBe(3);
    expect(clampScale(1, 2, 4)).toBe(2);
  });

  it("treats resting and near-resting scales as unzoomed", () => {
    expect(isZoomedScale(1)).toBe(false);
    expect(isZoomedScale(1.01)).toBe(false);
    expect(isZoomedScale(1.05)).toBe(true);
    expect(isZoomedScale(DOUBLE_TAP_ZOOM_SCALE)).toBe(true);
    expect(isZoomedScale(Number.NaN)).toBe(false);
  });
});

describe("fittedImageSize, panBounds & clampPan", () => {
  it("computes contain-fitted dimensions for wide and tall images", () => {
    expect(fittedImageSize({ width: 390, height: 760 }, { width: 1920, height: 600 })).toEqual({
      width: 390,
      height: 121.875,
    });
    expect(fittedImageSize({ width: 390, height: 760 }, { width: 600, height: 2400 })).toEqual({
      width: 190,
      height: 760,
    });
    expect(fittedImageSize({ width: 400, height: 800 }, { width: 400, height: 800 })).toEqual({
      width: 400,
      height: 800,
    });
  });

  it("falls back to viewport size when intrinsic dimensions are missing or non-positive", () => {
    expect(fittedImageSize({ width: 390, height: 760 })).toEqual({ width: 390, height: 760 });
    expect(fittedImageSize({ width: 390, height: 760 }, null)).toEqual({ width: 390, height: 760 });
    expect(fittedImageSize({ width: 390, height: 760 }, { width: 0, height: 100 })).toEqual({ width: 390, height: 760 });
    expect(fittedImageSize({ width: 390, height: 760 }, { width: 100, height: -20 })).toEqual({ width: 390, height: 760 });
    expect(fittedImageSize({ width: -10, height: 760 }, { width: 100, height: 100 })).toEqual({ width: 0, height: 760 });
  });

  it("allows panning wide screenshots horizontally at 2.5x while clamping empty vertical margin to zero", () => {
    const viewport = { width: 390, height: 760 };
    const wide = { width: 1920, height: 600 };

    expect(panBounds(viewport, 1, wide)).toEqual({ maxX: 0, maxY: 0 });
    expect(panBounds(viewport, 2.5, wide)).toEqual({ maxX: 292.5, maxY: 0 });
    expect(clampPan({ x: 500, y: 120 }, viewport, 2.5, wide)).toEqual({ x: 292.5, y: 0 });
    expect(clampPan({ x: -500, y: -120 }, viewport, 2.5, wide)).toEqual({ x: -292.5, y: 0 });
  });

  it("unlocks vertical panning once a wide image scales taller than the viewport", () => {
    const viewport = { width: 390, height: 760 };
    const screenshot = { width: 1920, height: 1080 };
    // Fitted height = 390 / (16/9) = 219.375; at 5x -> 1096.875, overflow/2 = 168.4375.
    const bounds = panBounds(viewport, 5, screenshot);
    expect(bounds.maxX).toBeCloseTo(780, 5);
    expect(bounds.maxY).toBeCloseTo(168.4375, 5);
  });

  it("clamps tall image horizontal pan until zoomed wide enough, and normalizes -0 / NaN", () => {
    const viewport = { width: 390, height: 760 };
    const tall = { width: 600, height: 2400 };
    expect(panBounds(viewport, 2, tall)).toEqual({ maxX: 0, maxY: 380 });
    expect(panBounds(viewport, 3, tall)).toEqual({ maxX: 90, maxY: 760 });

    expect(clampPan({ x: 0, y: 9999 }, viewport, 2, tall)).toEqual({ x: 0, y: 380 });

    const clamped = clampPan({ x: Number.NaN, y: Number.POSITIVE_INFINITY }, viewport, 2, tall);
    expect(Object.is(clamped.x, 0)).toBe(true);
    expect(Object.is(clamped.y, 0)).toBe(true);

    const zero = clampPan({ x: -0, y: -0 }, viewport, 1, tall);
    expect(Object.is(zero.x, 0)).toBe(true);
    expect(Object.is(zero.y, 0)).toBe(true);
  });
});

describe("touch geometry & double-tap detection", () => {
  it("computes distance and midpoint between two touches", () => {
    expect(touchDistance({ x: 10, y: 20 }, { x: 13, y: 24 })).toBe(5);
    expect(touchMidpoint({ x: 10, y: 20 }, { x: 30, y: 60 })).toEqual({ x: 20, y: 40 });
  });

  it("matches double-taps only within time and spatial thresholds", () => {
    const first = { time: 1000, point: { x: 120, y: 200 } };
    expect(isDoubleTap(null, first)).toBe(false);
    expect(isDoubleTap(first, { time: 1000 + DOUBLE_TAP_DELAY_MS, point: { x: 120, y: 200 } })).toBe(true);
    expect(isDoubleTap(first, { time: 1000 + DOUBLE_TAP_DELAY_MS + 1, point: { x: 120, y: 200 } })).toBe(false);
    expect(isDoubleTap(first, { time: 1120, point: { x: 120 + DOUBLE_TAP_MAX_DISTANCE, y: 200 } })).toBe(true);
    expect(isDoubleTap(first, { time: 1120, point: { x: 120 + DOUBLE_TAP_MAX_DISTANCE + 1, y: 200 } })).toBe(false);
    expect(isDoubleTap(first, { time: 999, point: { x: 120, y: 200 } })).toBe(false);
  });
});

describe("pinchTransform", () => {
  const viewport = { width: 400, height: 800 };

  it("keeps the focal point anchored during pinch and pan", () => {
    const start = { scale: 1, translateX: 0, translateY: 0 };
    const focal = { x: 300, y: 500 }; // (+100, +100) from center
    const next = pinchTransform(start, focal, focal, 2, viewport);
    // screen_rel = 2 * (+100, +100) + (-100, -100) = (+100, +100) -> same focal point stays fixed
    expect(next).toEqual({ scale: 2, translateX: -100, translateY: -100 });
  });

  it("tracks simultaneous two-finger drag along with scale", () => {
    const start = { scale: 1, translateX: 0, translateY: 0 };
    const next = pinchTransform(start, { x: 250, y: 400 }, { x: 270, y: 430 }, 2, viewport);
    // f1 = (50, 0), f2 = (70, 30), tx = 70 - 2*50 = -30, ty = 30 - 2*0 = 30
    expect(next).toEqual({ scale: 2, translateX: -30, translateY: 30 });
  });

  it("clamps scale to [1, 5] and resets pan to zero at 1x", () => {
    const zoomedOut = pinchTransform({ scale: 2, translateX: 50, translateY: -40 }, { x: 200, y: 400 }, { x: 250, y: 450 }, 0.25, viewport);
    expect(zoomedOut).toEqual({ scale: 1, translateX: 0, translateY: 0 });

    const zoomedMax = pinchTransform({ scale: 3, translateX: 0, translateY: 0 }, { x: 200, y: 400 }, { x: 200, y: 400 }, 4, viewport);
    expect(zoomedMax).toEqual({ scale: 5, translateX: 0, translateY: 0 });
  });

  it("clamps pinch translation against fitted image bounds", () => {
    const wide = { width: 1600, height: 400 }; // fitted 400x100 in 400x800 -> maxX = 300, maxY = 0 at 2.5x
    const next = pinchTransform({ scale: 1, translateX: 0, translateY: 0 }, { x: 350, y: 700 }, { x: 200, y: 700 }, 2.5, viewport, wide);
    expect(next.scale).toBe(2.5);
    expect(next.translateX).toBe(-300);
    expect(Object.is(next.translateY, 0)).toBe(true);
  });
});

describe("doubleTapTransform & iOS zoom rects", () => {
  const viewport = { width: 400, height: 800 };

  it("toggles 1x -> 2.5x around tap point (clamped to bounds) and resets back to 1x", () => {
    const centerIn = doubleTapTransform({ scale: 1, translateX: 0, translateY: 0 }, { x: 200, y: 400 }, viewport);
    expect(centerIn).toEqual({ scale: 2.5, translateX: 0, translateY: 0 });

    const cornerIn = doubleTapTransform({ scale: 1, translateX: 0, translateY: 0 }, { x: 380, y: 760 }, viewport);
    expect(cornerIn).toEqual({ scale: 2.5, translateX: -300, translateY: -600 });

    const wide = { width: 1600, height: 400 };
    const wideIn = doubleTapTransform({ scale: 1, translateX: 0, translateY: 0 }, { x: 320, y: 700 }, viewport, wide);
    expect(wideIn).toEqual({ scale: 2.5, translateX: -300, translateY: 0 });

    expect(doubleTapTransform(centerIn, { x: 200, y: 400 }, viewport)).toEqual({ scale: 1, translateX: 0, translateY: 0 });
    expect(doubleTapTransform({ scale: 4.2, translateX: 120, translateY: -80 }, { x: 50, y: 50 }, viewport)).toEqual({
      scale: 1,
      translateX: 0,
      translateY: 0,
    });
  });

  it("computes clamped iOS zoomToRect targets and reset rect", () => {
    expect(zoomRectForDoubleTap({ x: 200, y: 400 }, viewport)).toEqual({
      x: 120,
      y: 240,
      width: 160,
      height: 320,
    });
    expect(zoomRectForDoubleTap({ x: 0, y: 0 }, viewport)).toEqual({
      x: 0,
      y: 0,
      width: 160,
      height: 320,
    });
    expect(zoomRectForDoubleTap({ x: 400, y: 800 }, viewport)).toEqual({
      x: 240,
      y: 480,
      width: 160,
      height: 320,
    });
    expect(resetZoomRect(viewport)).toEqual({ x: 0, y: 0, width: 400, height: 800 });
  });
});
