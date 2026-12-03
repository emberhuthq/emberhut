import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import type { FloatingSide } from "./floatingPosition.ts";
import { floatingStyle, renderPortal, useFloatingPosition } from "./useFloatingPosition.ts";

export interface TooltipProps {
  content: ReactNode;
  shortcut?: string;
  side?: FloatingSide;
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
  const position = useFloatingPosition({ open: visible, anchorRef: triggerRef, panelRef, side, align: "center" });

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
      data-floating-side={position?.side ?? side}
      style={floatingStyle(position)}
      className="eh-no-drag pointer-events-none fixed z-[80] flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] px-2 py-1 text-[11.5px] font-medium text-[var(--eh-text)] shadow-[var(--eh-shadow-md)]"
    >
      <span>{content}</span>
      {shortcut && (
        <kbd className="rounded border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-1 py-0.5 text-[10px] font-medium leading-none text-[var(--eh-text-muted)]">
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
