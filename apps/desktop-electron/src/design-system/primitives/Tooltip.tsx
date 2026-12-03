import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export interface TooltipProps {
  content: ReactNode;
  shortcut?: string;
  side?: "top" | "bottom";
  delayMs?: number;
  children: ReactNode;
  className?: string;
}

/** Hover and focus tooltip with optional keyboard shortcut pill. */
export function Tooltip({ content, shortcut, side = "top", delayMs = 220, children, className }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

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

  return (
    <span
      className={cn("relative inline-flex items-center", className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      {visible && (
        <span
          id={id}
          role="tooltip"
          className={cn(
            "pointer-events-none absolute left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-[7px] border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] px-2 py-1 text-[11.5px] font-medium text-[var(--eh-text)] shadow-[var(--eh-shadow-md)]",
            side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
          )}
        >
          <span>{content}</span>
          {shortcut && (
            <kbd className="rounded border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-1 py-0.5 text-[10px] font-medium leading-none text-[var(--eh-text-muted)]">
              {shortcut}
            </kbd>
          )}
        </span>
      )}
    </span>
  );
}
