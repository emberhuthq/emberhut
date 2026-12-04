import * as Haptics from "expo-haptics";
import { Platform } from "react-native";
import { inBackground } from "@/log";

export const TOP_CHROME_HEIGHT = 44;
export const PROGRESS_BAR_HEIGHT = 3;
export const FALLBACK_IOS_TAB_BAR_HEIGHT = 56;
export const BOTTOM_BREATHING_GAP = 10;
export const PAGE_VERTICAL_PADDING = 8;
export const MIN_DECK_PAGE_HEIGHT = 320;
export const UNDO_TOAST_TAB_CLEARANCE = 66;

export interface DeckViewportInput {
  containerHeight: number;
  tabBarBottom: number;
  safeAreaBottom: number;
  translucentTabs: boolean;
}

export interface DeckViewportMetrics {
  effectiveTabBar: number;
  bottomClearance: number;
  pageHeight: number;
  cardHeight: number;
  listBottomPadding: number;
}

/**
 * Computes exact snap-pager height and floating bottom-tab-bar clearance so full-height cards and pinned thumb
 * docks stay cleanly above the tab bar on every iPhone, iOS 26 floating pill, and Android screen.
 */
export function computeDeckViewport({
  containerHeight,
  tabBarBottom,
  safeAreaBottom,
  translucentTabs,
}: DeckViewportInput): DeckViewportMetrics {
  const safeBottom = Math.max(0, safeAreaBottom);
  const measuredTab = Math.max(0, tabBarBottom);
  // Protects against pre-measurement 0 and iOS 26 floating tab-bar measurements that omit the bottom float gap.
  const effectiveTabBar = translucentTabs ? Math.max(measuredTab, safeBottom + FALLBACK_IOS_TAB_BAR_HEIGHT) : 0;
  const bottomClearance = Math.ceil(effectiveTabBar + BOTTOM_BREATHING_GAP);
  const availableHeight = Math.max(0, Math.floor(containerHeight - bottomClearance));
  const pageHeight = containerHeight > 0 && availableHeight > 0 ? availableHeight : MIN_DECK_PAGE_HEIGHT;
  const cardHeight = Math.max(0, pageHeight - PAGE_VERTICAL_PADDING * 2);
  const listBottomPadding = bottomClearance + 20;
  return {
    effectiveTabBar,
    bottomClearance,
    pageHeight,
    cardHeight,
    listBottomPadding,
  };
}

/** Keeps the live UndoToast cleanly above either a pinned page bar or the floating bottom tab bar. */
export function computeUndoToastBottom({
  pinnedBarHeight,
  safeAreaBottom,
  spacingSm,
}: {
  pinnedBarHeight: number;
  safeAreaBottom: number;
  spacingSm: number;
}): number {
  if (pinnedBarHeight > 0) return pinnedBarHeight + spacingSm;
  return Math.max(0, safeAreaBottom) + UNDO_TOAST_TAB_CLEARANCE;
}

/** Clamps a pager index into `[0, count - 1]` (or `0` when empty). */
export function clampDeckIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(index, count - 1));
}

/** Converts vertical scroll offset into the nearest snapped card index. */
export function snapPageIndex(offsetY: number, pageHeight: number, count: number): number {
  if (pageHeight <= 0 || count <= 0) return 0;
  return clampDeckIndex(Math.round(offsetY / pageHeight), count);
}

/** Computes a compact sliding dot window for the edge page indicator rail. */
export function visibleDotWindow(activeIndex: number, total: number, maxDots = 7): { start: number; end: number; activeOffset: number } {
  if (total <= 0) return { start: 0, end: 0, activeOffset: 0 };
  const clamped = clampDeckIndex(activeIndex, total);
  const size = Math.max(1, Math.min(total, maxDots));
  const half = Math.floor(size / 2);
  const start = Math.max(0, Math.min(clamped - half, total - size));
  return {
    start,
    end: start + size,
    activeOffset: clamped - start,
  };
}

/** Fires light haptic feedback when snapping to a new deck card, guarded cleanly for web and tests. */
export function triggerSnapHaptic(): void {
  if (Platform?.OS === "web") return;
  try {
    if (typeof Haptics.selectionAsync === "function") {
      inBackground(Haptics.selectionAsync(), "NeedsYou: snapHaptic");
      return;
    }
    if (typeof Haptics.impactAsync === "function") {
      inBackground(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light), "NeedsYou: snapHaptic");
    }
  } catch {
    // Haptics may throw in simulator, headless web, or mocked test runtimes.
  }
}
