/** Pure geometry and gesture helpers for pinch-to-zoom, double-tap zoom, and bounded panning. */

export const MIN_ZOOM_SCALE = 1;
export const MAX_ZOOM_SCALE = 5;
export const DOUBLE_TAP_ZOOM_SCALE = 2.5;
export const DOUBLE_TAP_DELAY_MS = 300;
export const DOUBLE_TAP_MAX_DISTANCE = 32;
export const TAP_MAX_MOVEMENT = 10;
export const ZOOMED_EPSILON = 0.02;

/** Dark neutral framing behind zoomed and letterboxed images. */
export const VIEWER_BACKDROP = "#0B0D10";

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ZoomTransform {
  scale: number;
  translateX: number;
  translateY: number;
}

export interface ZoomRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TapRecord {
  time: number;
  point: Point;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return normalizeZero(min);
  return normalizeZero(Math.min(Math.max(value, min), max));
}

function sanitizeViewport(viewport: Size): Size {
  return {
    width: Number.isFinite(viewport.width) ? Math.max(0, viewport.width) : 0,
    height: Number.isFinite(viewport.height) ? Math.max(0, viewport.height) : 0,
  };
}

/** Clamps a zoom scale into `[min, max]`, defaulting non-finite values to `min`. */
export function clampScale(scale: number, min = MIN_ZOOM_SCALE, max = MAX_ZOOM_SCALE): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return clampFinite(scale, low, high);
}

/** True when `scale` is noticeably above the resting `1x` fit. */
export function isZoomedScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > MIN_ZOOM_SCALE + ZOOMED_EPSILON;
}

/** Rendered image dimensions under `resizeMode="contain"` inside `viewport`. */
export function fittedImageSize(viewport: Size, intrinsic?: Size | null): Size {
  const safeViewport = sanitizeViewport(viewport);
  if (safeViewport.width === 0 || safeViewport.height === 0) return safeViewport;
  if (
    !intrinsic ||
    !Number.isFinite(intrinsic.width) ||
    !Number.isFinite(intrinsic.height) ||
    intrinsic.width <= 0 ||
    intrinsic.height <= 0
  ) {
    return safeViewport;
  }

  const viewportRatio = safeViewport.width / safeViewport.height;
  const imageRatio = intrinsic.width / intrinsic.height;
  if (imageRatio >= viewportRatio) {
    return { width: safeViewport.width, height: safeViewport.width / imageRatio };
  }
  return { width: safeViewport.height * imageRatio, height: safeViewport.height };
}

/** Maximum symmetric pan offsets from center at `scale`, accounting for letterboxed dimensions. */
export function panBounds(viewport: Size, scale: number, contentSize?: Size | null): { maxX: number; maxY: number } {
  const safeViewport = sanitizeViewport(viewport);
  const clampedScale = clampScale(scale);
  if (safeViewport.width === 0 || safeViewport.height === 0 || clampedScale <= MIN_ZOOM_SCALE) {
    return { maxX: 0, maxY: 0 };
  }
  const base = fittedImageSize(safeViewport, contentSize);
  return {
    maxX: normalizeZero(Math.max(0, (base.width * clampedScale - safeViewport.width) / 2)),
    maxY: normalizeZero(Math.max(0, (base.height * clampedScale - safeViewport.height) / 2)),
  };
}

/** Clamps screen-space translation `(x, y)` so the zoomed image cannot be dragged past viewport edges. */
export function clampPan(translate: Point, viewport: Size, scale: number, contentSize?: Size | null): Point {
  const bounds = panBounds(viewport, scale, contentSize);
  const safeX = Number.isFinite(translate.x) ? translate.x : 0;
  const safeY = Number.isFinite(translate.y) ? translate.y : 0;
  return {
    x: clampFinite(safeX, -bounds.maxX, bounds.maxX),
    y: clampFinite(safeY, -bounds.maxY, bounds.maxY),
  };
}

/** Euclidean distance between two touch points. */
export function touchDistance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Midpoint between two touch points. */
export function touchMidpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** True when two taps occurred within the double-tap time and distance thresholds. */
export function isDoubleTap(previous: TapRecord | null, current: TapRecord): boolean {
  if (!previous) return false;
  const dt = current.time - previous.time;
  if (!Number.isFinite(dt) || dt < 0 || dt > DOUBLE_TAP_DELAY_MS) return false;
  return touchDistance(previous.point, current.point) <= DOUBLE_TAP_MAX_DISTANCE;
}

function sanitizePoint(point: Point, fallback: Point): Point {
  return {
    x: Number.isFinite(point.x) ? point.x : fallback.x,
    y: Number.isFinite(point.y) ? point.y : fallback.y,
  };
}

/**
 * Computes the next zoom transform for an active two-finger pinch + pan gesture.
 * Anchors the image point under `startFocal` beneath `currentFocal` while clamping scale and pan bounds.
 */
export function pinchTransform(
  start: ZoomTransform,
  startFocal: Point,
  currentFocal: Point,
  distanceRatio: number,
  viewport: Size,
  contentSize?: Size | null,
): ZoomTransform {
  const safeViewport = sanitizeViewport(viewport);
  const startScale = Number.isFinite(start.scale) && start.scale > 0 ? clampScale(start.scale) : MIN_ZOOM_SCALE;
  if (!Number.isFinite(distanceRatio) || distanceRatio <= 0) {
    const clamped = clampPan({ x: start.translateX, y: start.translateY }, safeViewport, startScale, contentSize);
    return { scale: startScale, translateX: clamped.x, translateY: clamped.y };
  }

  const nextScale = clampScale(startScale * distanceRatio);
  const center = { x: safeViewport.width / 2, y: safeViewport.height / 2 };
  const safeStartFocal = sanitizePoint(startFocal, center);
  const safeCurrentFocal = sanitizePoint(currentFocal, center);
  const f1x = safeStartFocal.x - center.x;
  const f1y = safeStartFocal.y - center.y;
  const f2x = safeCurrentFocal.x - center.x;
  const f2y = safeCurrentFocal.y - center.y;
  const startX = Number.isFinite(start.translateX) ? start.translateX : 0;
  const startY = Number.isFinite(start.translateY) ? start.translateY : 0;
  const ratio = nextScale / startScale;

  const rawX = f2x - ratio * (f1x - startX);
  const rawY = f2y - ratio * (f1y - startY);
  const clamped = clampPan({ x: rawX, y: rawY }, safeViewport, nextScale, contentSize);
  return { scale: nextScale, translateX: clamped.x, translateY: clamped.y };
}

/** Toggles between `1x` and `targetScale` (default `2.5x`), centering around `tapPoint` within image bounds. */
export function doubleTapTransform(
  current: ZoomTransform,
  tapPoint: Point,
  viewport: Size,
  contentSize?: Size | null,
  targetScale = DOUBLE_TAP_ZOOM_SCALE,
): ZoomTransform {
  if (isZoomedScale(current.scale)) {
    return { scale: MIN_ZOOM_SCALE, translateX: 0, translateY: 0 };
  }
  const safeViewport = sanitizeViewport(viewport);
  const nextScale = clampScale(targetScale);
  const center = { x: safeViewport.width / 2, y: safeViewport.height / 2 };
  const safeTap = sanitizePoint(tapPoint, center);
  const rawX = -nextScale * (safeTap.x - center.x);
  const rawY = -nextScale * (safeTap.y - center.y);
  const clamped = clampPan({ x: rawX, y: rawY }, safeViewport, nextScale, contentSize);
  return { scale: nextScale, translateX: clamped.x, translateY: clamped.y };
}

/** Computes a UIScrollView `zoomToRect` target centered on `tapPoint` and clamped within `viewport`. */
export function zoomRectForDoubleTap(tapPoint: Point, viewport: Size, targetScale = DOUBLE_TAP_ZOOM_SCALE): ZoomRect {
  const safeViewport = sanitizeViewport(viewport);
  if (safeViewport.width === 0 || safeViewport.height === 0) {
    return { x: 0, y: 0, width: safeViewport.width, height: safeViewport.height };
  }
  const scale = clampScale(targetScale);
  const width = safeViewport.width / scale;
  const height = safeViewport.height / scale;
  const center = { x: safeViewport.width / 2, y: safeViewport.height / 2 };
  const safeTap = sanitizePoint(tapPoint, center);
  return {
    x: clampFinite(safeTap.x - width / 2, 0, Math.max(0, safeViewport.width - width)),
    y: clampFinite(safeTap.y - height / 2, 0, Math.max(0, safeViewport.height - height)),
    width,
    height,
  };
}

/** Full-viewport rectangle used to reset UIScrollView zoom back to `1x`. */
export function resetZoomRect(viewport: Size): ZoomRect {
  const safeViewport = sanitizeViewport(viewport);
  return { x: 0, y: 0, width: safeViewport.width, height: safeViewport.height };
}
