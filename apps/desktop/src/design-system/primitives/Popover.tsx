import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import type { FloatingAlign, FloatingSide } from "./floatingPosition.ts";
import { floatingStyle, focusTrigger, renderPortal, useFloatingDismiss, useFloatingPosition } from "./useFloatingPosition.ts";
import { OVERLAY_SURFACE } from "./fieldLook.ts";

export interface PopoverProps {
  trigger: (props: { open: boolean; toggle: () => void; "aria-expanded": boolean; "aria-controls": string }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: Extract<FloatingAlign, "start" | "end">;
  side?: FloatingSide;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /** Layout classes for the wrapper around the trigger, in place of `inline-flex` (e.g. `flex w-full min-w-0` for a full-width trigger). */
  triggerClassName?: string;
}

/** Portaled floating panel clamped inside the viewport and dismissing on Escape or outside interaction. */
export function Popover({
  trigger,
  children,
  align = "start",
  side = "bottom",
  open: controlledOpen,
  onOpenChange,
  className,
  triggerClassName,
}: PopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  const panelId = useId();
  const position = useFloatingPosition({ open, anchorRef: rootRef, panelRef, side, align });

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChangeRef.current?.(next);
    },
    [isControlled],
  );

  useFloatingDismiss({
    open,
    rootRef,
    panelRef,
    onDismiss: () => setOpen(false),
    onEscape: () => {
      const focusInside = Boolean(
        typeof document !== "undefined" && document.activeElement && panelRef.current?.contains(document.activeElement),
      );
      setOpen(false);
      if (focusInside) focusTrigger(rootRef.current);
    },
  });

  const panelNode = open ? (
    <div
      id={panelId}
      ref={panelRef}
      role="dialog"
      data-floating-side={position?.side ?? side}
      style={floatingStyle(position, { maxHeight: "calc(100vh - 16px)" })}
      className={cn("eh-no-drag fixed z-[70] min-w-[220px] overflow-y-auto p-2", OVERLAY_SURFACE, className)}
    >
      {typeof children === "function" ? children(() => setOpen(false)) : children}
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={cn("relative", triggerClassName ?? "inline-flex")}>
      {trigger({
        open,
        toggle: () => setOpen(!open),
        "aria-expanded": open,
        "aria-controls": panelId,
      })}
      {renderPortal(panelNode)}
    </div>
  );
}
