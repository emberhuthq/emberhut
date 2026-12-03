import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { MenuList, type MenuEntry } from "./MenuList.tsx";

export interface ContextMenuProps {
  items: readonly MenuEntry[] | (() => readonly MenuEntry[]);
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
}

/** Right-click context menu clamped safely inside the viewport, supporting live selection capture on open. */
export function ContextMenu({ items, children, className, "aria-label": ariaLabel }: ContextMenuProps) {
  const [openMenu, setOpenMenu] = useState<{ x: number; y: number; resolved: readonly MenuEntry[] } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onScroll = () => setOpenMenu(null);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [openMenu]);

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const resolved = typeof items === "function" ? items() : items;
    const maxX = typeof window !== "undefined" ? window.innerWidth - 230 : e.clientX;
    const maxY = typeof window !== "undefined" ? window.innerHeight - 280 : e.clientY;
    setOpenMenu({
      x: Math.max(8, Math.min(e.clientX, maxX)),
      y: Math.max(8, Math.min(e.clientY, maxY)),
      resolved,
    });
  };

  return (
    <div onContextMenu={handleContextMenu} className={className}>
      {children}
      {openMenu && (
        <div ref={menuRef} style={{ left: `${openMenu.x}px`, top: `${openMenu.y}px` }} className="fixed z-50">
          <MenuList items={openMenu.resolved} aria-label={ariaLabel} onClose={() => setOpenMenu(null)} />
        </div>
      )}
    </div>
  );
}
