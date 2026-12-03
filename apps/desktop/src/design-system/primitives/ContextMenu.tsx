import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { MenuList, type MenuEntry } from "./MenuList.tsx";
import { floatingStyle, renderPortal, useFloatingDismiss, useFloatingPosition } from "./useFloatingPosition.ts";

export interface ContextMenuProps {
  items: readonly MenuEntry[] | (() => readonly MenuEntry[]);
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
}

/** Portaled right-click context menu clamped safely inside the viewport, supporting live selection capture on open. */
export function ContextMenu({ items, children, className, "aria-label": ariaLabel }: ContextMenuProps) {
  const [openMenu, setOpenMenu] = useState<{ x: number; y: number; resolved: readonly MenuEntry[] } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const open = Boolean(openMenu);

  const position = useFloatingPosition({
    open,
    anchorPoint: openMenu,
    panelRef: menuRef,
    offset: 0,
  });

  useFloatingDismiss({
    open,
    panelRef: menuRef,
    onDismiss: () => setOpenMenu(null),
    dismissOnScroll: true,
  });

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const resolved = typeof items === "function" ? items() : items;
    setOpenMenu({ x: e.clientX, y: e.clientY, resolved });
  };

  const menuNode = openMenu ? (
    <div
      ref={menuRef}
      data-floating-side={position?.side ?? "bottom"}
      style={floatingStyle(position, { fallback: openMenu })}
      className="eh-no-drag fixed z-[70]"
    >
      <MenuList items={openMenu.resolved} aria-label={ariaLabel} onClose={() => setOpenMenu(null)} />
    </div>
  ) : null;

  return (
    <div onContextMenu={handleContextMenu} className={className}>
      {children}
      {renderPortal(menuNode)}
    </div>
  );
}
