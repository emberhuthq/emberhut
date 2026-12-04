import { describe, expect, it, vi } from "vitest";
import {
  BOTTOM_BREATHING_GAP,
  FALLBACK_IOS_TAB_BAR_HEIGHT,
  MIN_DECK_PAGE_HEIGHT,
  PAGE_VERTICAL_PADDING,
  PROGRESS_BAR_HEIGHT,
  TOP_CHROME_HEIGHT,
  UNDO_TOAST_TAB_CLEARANCE,
  clampDeckIndex,
  computeDeckViewport,
  computeUndoToastBottom,
  snapPageIndex,
  triggerSnapHaptic,
  visibleDotWindow,
} from "./deckLayout";

const mockPlatform = vi.hoisted(() => ({ OS: "ios" as string }));
const mockHaptics = vi.hoisted(() => ({
  selectionAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
}));

vi.mock("react-native", () => ({
  Platform: mockPlatform,
}));

vi.mock("expo-haptics", () => mockHaptics);

vi.mock("@/log", () => ({
  inBackground: (work: Promise<unknown>) => {
    void work.catch(() => undefined);
  },
}));

describe("computeDeckViewport & floating tab-bar clearance", () => {
  it("keeps iPhone 15/16 Pro cards completely above the floating tab bar while using >= 78% of usable height", () => {
    const screenHeight = 852;
    const safeTop = 59;
    const safeBottom = 34;
    const tabBarBottom = 83;
    const containerHeight = screenHeight - safeTop - TOP_CHROME_HEIGHT - PROGRESS_BAR_HEIGHT;

    const metrics = computeDeckViewport({
      containerHeight,
      tabBarBottom,
      safeAreaBottom: safeBottom,
      translucentTabs: true,
    });

    const cardBottomY = safeTop + TOP_CHROME_HEIGHT + PROGRESS_BAR_HEIGHT + metrics.pageHeight;
    const tabBarTopY = screenHeight - tabBarBottom;
    expect(cardBottomY).toBeLessThan(tabBarTopY);
    expect(metrics.pageHeight + metrics.bottomClearance).toBeLessThanOrEqual(containerHeight);

    const usableViewport = screenHeight - safeTop - tabBarBottom;
    expect(metrics.cardHeight / usableViewport).toBeGreaterThanOrEqual(0.78);
  });

  it("allocates >= 80% of usable viewport on iPhone 16 Pro Max with zero tab-bar overlap", () => {
    const screenHeight = 932;
    const safeTop = 59;
    const safeBottom = 34;
    const tabBarBottom = 83;
    const containerHeight = screenHeight - safeTop - TOP_CHROME_HEIGHT - PROGRESS_BAR_HEIGHT;

    const metrics = computeDeckViewport({
      containerHeight,
      tabBarBottom,
      safeAreaBottom: safeBottom,
      translucentTabs: true,
    });

    expect(metrics.pageHeight + metrics.bottomClearance).toBeLessThanOrEqual(containerHeight);
    expect(metrics.cardHeight / (screenHeight - safeTop - tabBarBottom)).toBeGreaterThanOrEqual(0.8);
  });

  it("clears the tab bar on iPhone SE (no bottom home indicator)", () => {
    const screenHeight = 667;
    const safeTop = 20;
    const tabBarBottom = 49;
    const containerHeight = screenHeight - safeTop - TOP_CHROME_HEIGHT - PROGRESS_BAR_HEIGHT;

    const metrics = computeDeckViewport({
      containerHeight,
      tabBarBottom,
      safeAreaBottom: 0,
      translucentTabs: true,
    });

    expect(metrics.effectiveTabBar).toBe(FALLBACK_IOS_TAB_BAR_HEIGHT);
    expect(metrics.bottomClearance).toBe(FALLBACK_IOS_TAB_BAR_HEIGHT + BOTTOM_BREATHING_GAP);
    expect(safeTop + TOP_CHROME_HEIGHT + PROGRESS_BAR_HEIGHT + metrics.pageHeight).toBeLessThan(screenHeight - tabBarBottom);
  });

  it("protects against iOS pre-measurement 0 and short floating pill measurements", () => {
    const containerHeight = 746;
    const unmeasured = computeDeckViewport({
      containerHeight,
      tabBarBottom: 0,
      safeAreaBottom: 34,
      translucentTabs: true,
    });
    const shortPill = computeDeckViewport({
      containerHeight,
      tabBarBottom: 62,
      safeAreaBottom: 34,
      translucentTabs: true,
    });

    expect(unmeasured.effectiveTabBar).toBe(34 + FALLBACK_IOS_TAB_BAR_HEIGHT);
    expect(shortPill.effectiveTabBar).toBe(34 + FALLBACK_IOS_TAB_BAR_HEIGHT);
    expect(unmeasured.pageHeight + unmeasured.bottomClearance).toBeLessThanOrEqual(containerHeight);
  });

  it("uses solid-bar insets on Android and preserves listBottomPadding > bottomClearance", () => {
    const metrics = computeDeckViewport({
      containerHeight: 700,
      tabBarBottom: 0,
      safeAreaBottom: 16,
      translucentTabs: false,
    });

    expect(metrics.effectiveTabBar).toBe(0);
    expect(metrics.bottomClearance).toBe(BOTTOM_BREATHING_GAP);
    expect(metrics.listBottomPadding).toBeGreaterThan(metrics.bottomClearance);
    expect(metrics.cardHeight).toBe(metrics.pageHeight - PAGE_VERTICAL_PADDING * 2);
  });

  it("never overflows containerHeight in compact/landscape viewports and falls back safely before layout", () => {
    const compact = computeDeckViewport({
      containerHeight: 360,
      tabBarBottom: 56,
      safeAreaBottom: 21,
      translucentTabs: true,
    });
    expect(compact.pageHeight + compact.bottomClearance).toBeLessThanOrEqual(360);

    const beforeLayout = computeDeckViewport({
      containerHeight: 0,
      tabBarBottom: 83,
      safeAreaBottom: 34,
      translucentTabs: true,
    });
    expect(beforeLayout.pageHeight).toBe(MIN_DECK_PAGE_HEIGHT);
  });
});

describe("UndoToast bottom clearance, snap index helpers, and haptics", () => {
  it("positions UndoToast above either the floating tab bar or a pinned bottom bar", () => {
    expect(computeUndoToastBottom({ pinnedBarHeight: 0, safeAreaBottom: 34, spacingSm: 8 })).toBe(34 + UNDO_TOAST_TAB_CLEARANCE);
    expect(computeUndoToastBottom({ pinnedBarHeight: 96, safeAreaBottom: 34, spacingSm: 8 })).toBe(104);
  });

  it("clamps deck indices, maps scroll offsets to snap indices, and windows page dots", () => {
    expect(clampDeckIndex(-2, 4)).toBe(0);
    expect(clampDeckIndex(9, 4)).toBe(3);
    expect(clampDeckIndex(1, 0)).toBe(0);

    expect(snapPageIndex(0, 650, 5)).toBe(0);
    expect(snapPageIndex(640, 650, 5)).toBe(1);
    expect(snapPageIndex(2650, 650, 5)).toBe(4);
    expect(snapPageIndex(100, 0, 5)).toBe(0);

    expect(visibleDotWindow(1, 3, 7)).toEqual({ start: 0, end: 3, activeOffset: 1 });
    expect(visibleDotWindow(7, 15, 7)).toEqual({ start: 4, end: 11, activeOffset: 3 });
    expect(visibleDotWindow(14, 15, 7)).toEqual({ start: 8, end: 15, activeOffset: 6 });
    expect(visibleDotWindow(0, 0, 7)).toEqual({ start: 0, end: 0, activeOffset: 0 });
  });

  it("triggers light haptic on native platforms and skips on web", () => {
    mockHaptics.selectionAsync.mockClear();
    mockPlatform.OS = "ios";
    triggerSnapHaptic();
    expect(mockHaptics.selectionAsync).toHaveBeenCalledTimes(1);

    mockPlatform.OS = "web";
    triggerSnapHaptic();
    expect(mockHaptics.selectionAsync).toHaveBeenCalledTimes(1);
    mockPlatform.OS = "ios";
  });
});
