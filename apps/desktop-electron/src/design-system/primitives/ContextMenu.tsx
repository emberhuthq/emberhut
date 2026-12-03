import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { MenuList, type MenuEntry } from "./MenuList.tsx";

export interface ContextMenuProps {
  items: readonly MenuEntry[];
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
}

/** Right-click context menu clamped safely inside the viewport. */
export function ContextMenu({ items, children, className, "aria-label": ariaLabel }: ContextMenuProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pos) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setPos(null);
      }
    };
    const onScroll = () => setPos(null);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [pos]);

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const maxX = typeof window !== "undefined" ? window.innerWidth - 220 : e.clientX;
    const maxY = typeof window !== "undefined" ? window.innerHeight - 240 : e.clientY;
    setPos({
      x: Math.max(8, Math.min(e.clientX, maxX)),
      y: Math.max(8, Math.min(e.clientY, maxY)),
    });
  };

  return (
    <div onContextMenu={handleContextMenu} className={className}>
      {children}
      {pos && (
        <div ref={menuRef} style={{ left: `${pos.x}px`, top: `${pos.y}px` }} className="fixed z-50">
          <MenuList items={items} aria-label={ariaLabel} onClose={() => setPos(null)} />
        </div>
      )}
    </div>
  );
}
