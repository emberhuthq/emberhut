export type FloatingSide = "bottom" | "top";
export type FloatingAlign = "start" | "center" | "end";

export interface FloatingRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface FloatingSize {
  width: number;
  height: number;
}

export interface FloatingViewport {
  width: number;
  height: number;
}

export interface ComputeFloatingPositionInput {
  anchor: FloatingRect;
  floating: FloatingSize;
  viewport: FloatingViewport;
  side?: FloatingSide;
  align?: FloatingAlign;
  offset?: number;
  margin?: number;
}

export interface FloatingPosition {
  left: number;
  top: number;
  side: FloatingSide;
  maxHeight: number;
}

const num = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);
const clamp = (v: number, min: number, max: number): number => (max >= min ? Math.max(min, Math.min(v, max)) : min);

/** Builds a zero-sized anchor rectangle from pointer coordinates (e.g., context menu triggers). */
export function anchorRectFromPoint(x: number, y: number): FloatingRect {
  const sx = num(x, 0);
  const sy = num(y, 0);
  return { left: sx, top: sy, right: sx, bottom: sy, width: 0, height: 0 };
}

/** Computes viewport-clamped `position: fixed` coordinates with automatic vertical flip when space is tight. */
export function computeFloatingPosition({
  anchor,
  floating,
  viewport,
  side = "bottom",
  align = "start",
  offset = 6,
  margin = 8,
}: ComputeFloatingPositionInput): FloatingPosition {
  const vw = Math.max(0, num(viewport.width, 0));
  const vh = Math.max(0, num(viewport.height, 0));
  const fw = Math.max(0, num(floating.width, 0));
  const fh = Math.max(0, num(floating.height, 0));
  const m = Math.max(0, num(margin, 8));
  const gap = num(offset, 6);

  const aLeft = num(anchor.left, 0);
  const aTop = num(anchor.top, 0);
  const aWidth = Math.max(0, num(anchor.width, 0));
  const aRight = Number.isFinite(anchor.right) ? anchor.right : aLeft + aWidth;
  const aBottom = Number.isFinite(anchor.bottom) ? anchor.bottom : aTop + Math.max(0, num(anchor.height, 0));

  const rawLeft = align === "end" ? aRight - fw : align === "center" ? aLeft + (aWidth - fw) / 2 : aLeft;
  const left = clamp(rawLeft, m, vw - m - fw);

  const spaceBelow = vh - m - (aBottom + gap);
  const spaceAbove = aTop - gap - m;
  let resolvedSide: FloatingSide = side;
  if (side === "bottom" ? fh > spaceBelow && spaceAbove > spaceBelow : fh > spaceAbove && spaceBelow > spaceAbove) {
    resolvedSide = side === "bottom" ? "top" : "bottom";
  }

  const rawTop = resolvedSide === "bottom" ? aBottom + gap : aTop - gap - fh;
  const top = clamp(rawTop, m, vh - m - fh);

  return {
    left: Math.round(left) || 0,
    top: Math.round(top) || 0,
    side: resolvedSide,
    maxHeight: Math.max(0, Math.floor(vh - m * 2)),
  };
}
