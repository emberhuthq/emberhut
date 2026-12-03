import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  anchorRectFromPoint,
  computeFloatingPosition,
  type FloatingAlign,
  type FloatingPosition,
  type FloatingSide,
} from "./floatingPosition.ts";

export interface UseFloatingPositionOptions<TAnchor extends HTMLElement = HTMLElement, TPanel extends HTMLElement = HTMLElement> {
  open: boolean;
  anchorRef?: RefObject<TAnchor | null>;
  anchorPoint?: { x: number; y: number } | null;
  panelRef: RefObject<TPanel | null>;
  side?: FloatingSide;
  align?: FloatingAlign;
  offset?: number;
  margin?: number;
  matchAnchorWidth?: boolean;
}

export interface ComputedFloatingPosition extends FloatingPosition {
  anchorWidth: number;
}

export interface UseFloatingDismissOptions {
  open: boolean;
  rootRef?: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  onDismiss: () => void;
  onEscape?: (e: KeyboardEvent) => void;
  dismissOnScroll?: boolean;
}

/** Tracks viewport-clamped `position: fixed` coordinates for a portaled floating panel while open. */
export function useFloatingPosition<TAnchor extends HTMLElement = HTMLElement, TPanel extends HTMLElement = HTMLElement>({
  open,
  anchorRef,
  anchorPoint,
  panelRef,
  side = "bottom",
  align = "start",
  offset = 6,
  margin = 8,
  matchAnchorWidth = false,
}: UseFloatingPositionOptions<TAnchor, TPanel>): ComputedFloatingPosition | null {
  const [position, setPosition] = useState<ComputedFloatingPosition | null>(null);
  const pointX = anchorPoint?.x;
  const pointY = anchorPoint?.y;

  useLayoutEffect(() => {
    if (!open) {
      setPosition((prev) => (prev === null ? prev : null));
      return undefined;
    }

    const isPointAnchor = pointX !== undefined && pointY !== undefined;

    const update = () => {
      const panel = panelRef.current;
      const anchor = anchorRef?.current ?? null;
      if (!panel || (!isPointAnchor && !anchor) || typeof window === "undefined") return;

      const anchorRect = isPointAnchor ? anchorRectFromPoint(pointX, pointY) : anchor!.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const measuredW = panelRect.width > 0 ? panelRect.width : panel.offsetWidth;
      const measuredH = panelRect.height > 0 ? panelRect.height : panel.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const anchorWidth = anchorRect.width > 0 ? Math.min(Math.round(anchorRect.width), Math.max(0, vw - margin * 2)) : 0;

      const next = computeFloatingPosition({
        anchor: {
          left: anchorRect.left,
          top: anchorRect.top,
          right: anchorRect.right,
          bottom: anchorRect.bottom,
          width: anchorRect.width,
          height: anchorRect.height,
        },
        floating: {
          width: matchAnchorWidth && anchorWidth > 0 ? anchorWidth : measuredW,
          height: measuredH,
        },
        viewport: { width: vw, height: vh },
        side,
        align,
        offset,
        margin,
      });

      const resolved: ComputedFloatingPosition = { ...next, anchorWidth };
      setPosition((prev) =>
        prev &&
        prev.left === resolved.left &&
        prev.top === resolved.top &&
        prev.side === resolved.side &&
        prev.maxHeight === resolved.maxHeight &&
        prev.anchorWidth === resolved.anchorWidth
          ? prev
          : resolved,
      );
    };

    update();

    const onScroll = (e: Event) => {
      const panel = panelRef.current;
      // Ignore scrolling inside the floating panel itself (e.g., long Select lists or Popover scroll regions).
      if (panel && e.target instanceof Node && panel.contains(e.target)) return;
      update();
    };

    window.addEventListener("resize", update);
    if (!isPointAnchor) window.addEventListener("scroll", onScroll, true);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update);
      if (anchorRef?.current) observer.observe(anchorRef.current);
      if (panelRef.current) observer.observe(panelRef.current);
    }

    return () => {
      window.removeEventListener("resize", update);
      if (!isPointAnchor) window.removeEventListener("scroll", onScroll, true);
      observer?.disconnect();
    };
  }, [open, anchorRef, pointX, pointY, panelRef, side, align, offset, margin, matchAnchorWidth]);

  return position;
}

/** Handles outside pointer dismissal, Escape dismissal, and optional external scroll dismissal for portaled panels. */
export function useFloatingDismiss({
  open,
  rootRef,
  panelRef,
  onDismiss,
  onEscape,
  dismissOnScroll = false,
}: UseFloatingDismissOptions): void {
  const onDismissRef = useRef(onDismiss);
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onDismissRef.current = onDismiss;
    onEscapeRef.current = onEscape;
  }, [onDismiss, onEscape]);

  useEffect(() => {
    if (!open) return undefined;
    const isInside = (target: EventTarget | null) =>
      target instanceof Node && Boolean(rootRef?.current?.contains(target) || panelRef.current?.contains(target));

    const onPointerDown = (e: PointerEvent) => {
      if (!isInside(e.target)) onDismissRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (onEscapeRef.current) onEscapeRef.current(e);
      else onDismissRef.current();
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      onDismissRef.current();
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    if (dismissOnScroll) window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      if (dismissOnScroll) window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, rootRef, panelRef, dismissOnScroll]);
}

/** Restores keyboard focus to the floating primitive's trigger element after Escape dismissal. */
export function focusTrigger(root: HTMLElement | null): void {
  root?.querySelector<HTMLElement>("button, [tabindex]:not([tabindex='-1'])")?.focus();
}

/** Computes inline fixed positioning styles with optional trigger width matching and viewport bounds. */
export function floatingStyle(
  position: ComputedFloatingPosition | null,
  opts?: { matchWidth?: boolean; fallback?: { x: number; y: number }; maxHeight?: string },
): CSSProperties {
  if (!position) {
    return { left: `${opts?.fallback?.x ?? 0}px`, top: `${opts?.fallback?.y ?? 0}px`, opacity: 0 };
  }
  return {
    left: `${position.left}px`,
    top: `${position.top}px`,
    maxWidth: "calc(100vw - 16px)",
    ...(opts?.maxHeight ? { maxHeight: opts.maxHeight } : {}),
    ...(opts?.matchWidth && position.anchorWidth > 0 ? { width: `${position.anchorWidth}px` } : {}),
  };
}

/** Renders a floating panel directly into `document.body` when DOM is available. */
export function renderPortal(node: ReactNode): ReactNode {
  return node && typeof document !== "undefined" ? createPortal(node, document.body) : node;
}
