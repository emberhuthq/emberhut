import { useCallback, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import type { FloatingAlign, FloatingSide } from "./floatingPosition.ts";
import { MenuList, type MenuEntry } from "./MenuList.tsx";
import { floatingStyle, focusTrigger, renderPortal, useFloatingDismiss, useFloatingPosition } from "./useFloatingPosition.ts";

export type { MenuEntry };

export interface DropdownMenuProps {
  trigger: (props: { open: boolean; toggle: () => void; "aria-expanded": boolean; "aria-haspopup": "menu" }) => ReactNode;
  items: readonly MenuEntry[];
  align?: Extract<FloatingAlign, "start" | "end">;
  side?: FloatingSide;
  "aria-label"?: string;
  className?: string;
}

/** Accessible portaled dropdown menu anchored to a trigger button and clamped inside the viewport. */
export function DropdownMenu({ trigger, items, align = "start", side = "bottom", "aria-label": ariaLabel, className }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const position = useFloatingPosition({ open, anchorRef: rootRef, panelRef, side, align });

  const closeMenu = useCallback((reason?: "escape" | "select") => {
    setOpen(false);
    if (reason === "escape") focusTrigger(rootRef.current);
  }, []);

  useFloatingDismiss({
    open,
    rootRef,
    panelRef,
    onDismiss: () => setOpen(false),
    onEscape: (e) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      closeMenu("escape");
    },
  });

  const menuNode = open ? (
    <div ref={panelRef} data-floating-side={position?.side ?? side} style={floatingStyle(position)} className="eh-no-drag fixed z-[70]">
      <MenuList items={items} aria-label={ariaLabel} onClose={closeMenu} />
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      {trigger({
        open,
        toggle: () => setOpen((prev) => !prev),
        "aria-expanded": open,
        "aria-haspopup": "menu",
      })}
      {renderPortal(menuNode)}
    </div>
  );
}
