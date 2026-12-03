import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";
import { MenuList, type MenuEntry } from "./MenuList.tsx";

export type { MenuEntry };

export interface DropdownMenuProps {
  trigger: (props: { open: boolean; toggle: () => void; "aria-expanded": boolean; "aria-haspopup": "menu" }) => ReactNode;
  items: readonly MenuEntry[];
  align?: "start" | "end";
  "aria-label"?: string;
  className?: string;
}

/** Accessible dropdown menu anchored to a trigger button. */
export function DropdownMenu({ trigger, items, align = "start", "aria-label": ariaLabel, className }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      {trigger({
        open,
        toggle: () => setOpen((prev) => !prev),
        "aria-expanded": open,
        "aria-haspopup": "menu",
      })}
      {open && (
        <div className={cn("absolute top-full z-50 mt-1.5", align === "end" ? "right-0" : "left-0")}>
          <MenuList items={items} aria-label={ariaLabel} onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
