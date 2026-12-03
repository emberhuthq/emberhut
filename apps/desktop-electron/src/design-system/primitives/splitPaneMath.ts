/** Fixed-range clamp bounds (used by resizable sidebar: 190..420px, default 260px). */
export interface FixedPaneBounds {
  minPx: number;
  maxPx: number;
  defaultPx: number;
  minOtherPx?: number;
}

/** Clamps a fixed-edge pane width against container bounds while preserving `minOtherPx`. */
export function clampFixedPaneWidth(requestedPx: number, containerWidthPx: number, bounds: FixedPaneBounds): number {
  const safeContainer = Math.max(0, Math.round(containerWidthPx));
  const safeRequested = Number.isFinite(requestedPx) ? Math.round(requestedPx) : bounds.defaultPx;
  const minOther = bounds.minOtherPx ?? 0;

  if (safeContainer <= 0) return 0;

  const widestByOther = safeContainer - minOther;
  const maxAllowed = Math.min(bounds.maxPx, widestByOther);
  if (maxAllowed < bounds.minPx) {
    return Math.min(bounds.minPx, safeContainer);
  }
  return Math.max(bounds.minPx, Math.min(safeRequested, maxAllowed));
}

/** Constants matching GPUI's report panel bounds (`apps/desktop/src/ui/report/width.rs`). */
export const REPORT_PANE_DEFAULTS = {
  minPanelPx: 380,
  minPrimaryPx: 360,
  defaultShare: 0.46,
} as const;

export interface ProportionalBounds {
  minPanelPx: number;
  minPrimaryPx: number;
}

/** Validates a proportional width share strictly in `(0, 1]`. */
export function normalizeShare(share: number): number | null {
  if (!Number.isFinite(share) || share <= 0 || share > 1) return null;
  return share;
}

/** Clamps a proportional panel's pixel width inside the available content space. */
export function clampProportionalWidth(
  requestedPx: number,
  contentWidthPx: number,
  bounds: ProportionalBounds = REPORT_PANE_DEFAULTS,
): number {
  const safeContent = Math.max(0, Math.round(contentWidthPx));
  if (safeContent <= 0) return 0;
  const widest = safeContent - bounds.minPrimaryPx;
  if (widest < bounds.minPanelPx) {
    return Math.min(bounds.minPanelPx, safeContent);
  }
  const safeRequested = Number.isFinite(requestedPx) ? Math.round(requestedPx) : bounds.minPanelPx;
  return Math.max(bounds.minPanelPx, Math.min(safeRequested, widest));
}

/** Computes a proportional panel's pixel width from `(share, windowWidthPx, contentWidthPx)`. */
export function proportionalPixelsFromShare(
  share: number,
  windowWidthPx: number,
  contentWidthPx: number,
  bounds: ProportionalBounds = REPORT_PANE_DEFAULTS,
): number {
  const validShare = normalizeShare(share) ?? REPORT_PANE_DEFAULTS.defaultShare;
  const safeWindow = Math.max(0, windowWidthPx);
  return clampProportionalWidth(Math.round(safeWindow * validShare), contentWidthPx, bounds);
}

/** Converts a dragged pixel width into a clamped `(0, 1]` share of `windowWidthPx`. */
export function proportionalShareFromPixels(
  draggedPx: number,
  windowWidthPx: number,
  contentWidthPx: number,
  bounds: ProportionalBounds = REPORT_PANE_DEFAULTS,
): number | null {
  if (!Number.isFinite(windowWidthPx) || windowWidthPx <= 0 || contentWidthPx <= 0) return null;
  const clamped = clampProportionalWidth(draggedPx, contentWidthPx, bounds);
  return normalizeShare(clamped / windowWidthPx);
}
