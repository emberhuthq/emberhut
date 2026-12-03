import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export interface PopoverProps {
  trigger: (props: { open: boolean; toggle: () => void; "aria-expanded": boolean; "aria-controls": string }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "start" | "end";
  side?: "bottom" | "top";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/** Anchored floating panel dismissing on Escape or outside pointer interaction. */
export function Popover({
  trigger,
  children,
  align = "start",
  side = "bottom",
  open: controlledOpen,
  onOpenChange,
  className,
}: PopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOpen delegates cleanly to controlled/uncontrolled setter
  }, [open, isControlled]);

  return (
    <div ref={rootRef} className="relative inline-flex">
      {trigger({
        open,
        toggle: () => setOpen(!open),
        "aria-expanded": open,
        "aria-controls": panelId,
      })}
      {open && (
        <div
          id={panelId}
          role="dialog"
          className={cn(
            "absolute z-50 min-w-[220px] rounded-[12px] border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] p-2 text-[var(--eh-text)] shadow-[var(--eh-shadow-lg)]",
            side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}
