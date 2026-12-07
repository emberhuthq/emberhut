import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import type { FloatingSide } from "./floatingPosition.ts";
import { floatingStyle, renderPortal, useFloatingPosition } from "./useFloatingPosition.ts";

export interface TooltipProps {
  content: ReactNode;
  shortcut?: string;
  /** Above or below the trigger, or `right` of it (rail icons). */
  side?: FloatingSide | "right";
  delayMs?: number;
  children: ReactNode;
  className?: string;
}

/** Portaled hover and focus tooltip with viewport clamping and optional keyboard shortcut pill. */
export function Tooltip({ content, shortcut, side = "top", delayMs = 220, children, className }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const panelRef = useRef<HTMLSpanElement | null>(null);
  const id = useId();
  const sideways = side === "right";
  const position = useFloatingPosition({
    open: visible && !sideways,
    anchorRef: triggerRef,
    panelRef,
    side: sideways ? "top" : side,
    align: "center",
  });
  const [sideStyle, setSideStyle] = useState<CSSProperties | null>(null);

  // `right`: 8px past the trigger's right edge, centred on it, kept inside the viewport.
  useLayoutEffect(() => {
    if (!visible || !sideways) {
      setSideStyle(null);
      return;
    }
    const anchor = triggerRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!anchor) return;
    const height = panel?.height ?? 0;
    const top = Math.max(8, Math.min(anchor.top + anchor.height / 2 - height / 2, window.innerHeight - height - 8));
    setSideStyle({ left: Math.round(anchor.right + 8), top: Math.round(top) });
  }, [visible, sideways]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const show = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(true), delayMs);
  };

  const hide = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setVisible(false);
  };

  const tooltipNode = visible ? (
    <span
      id={id}
      ref={panelRef}
      role="tooltip"
      data-floating-side={sideways ? "right" : (position?.side ?? side)}
      style={sideways ? (sideStyle ?? { left: -9999, top: -9999 }) : floatingStyle(position)}
      className="eh-no-drag pointer-events-none fixed z-[80] flex items-center gap-1.5 whitespace-nowrap rounded-[var(--eh-radius-sm)] border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] px-2 py-1 text-caption font-medium text-[var(--eh-text)] shadow-[var(--eh-shadow-md)]"
    >
      <span>{content}</span>
      {shortcut && (
        <kbd className="rounded border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-1 py-0.5 text-micro font-medium leading-none text-[var(--eh-text-muted)]">
          {shortcut}
        </kbd>
      )}
    </span>
  ) : null;

  return (
    <span
      ref={triggerRef}
      className={cn("relative inline-flex items-center", className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      {renderPortal(tooltipNode)}
    </span>
  );
}
