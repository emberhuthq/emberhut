import { Icon } from "./Icon.tsx";
import { useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export interface SectionHeaderProps {
  title: string;
  count?: number;
  collapsible?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  action?: ReactNode;
  className?: string;
}

/** Upper-case micro section label with optional disclosure toggle, count, and trailing action. */
export function SectionHeader({ title, count, collapsible = false, expanded = true, onToggle, action, className }: SectionHeaderProps) {
  return (
    <div className={cn("flex items-center justify-between gap-2 px-2 py-1", className)}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--eh-text-faint)] transition-colors hover:text-[var(--eh-text-muted)]"
        >
          <Icon
            name="chevron-right"
            className={cn("h-3 w-3 shrink-0 transition-transform duration-150", expanded && "rotate-90")}
            aria-hidden="true"
          />
          <span className="truncate">{title}</span>
          {count !== undefined && <span className="tabular-nums opacity-80">{count}</span>}
        </button>
      ) : (
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--eh-text-faint)]">
          <span className="truncate">{title}</span>
          {count !== undefined && <span className="tabular-nums opacity-80">{count}</span>}
        </div>
      )}
      {action && <div className="flex shrink-0 items-center">{action}</div>}
    </div>
  );
}

export interface SectionProps extends HTMLAttributes<HTMLElement> {
  title?: string;
  count?: number;
  collapsible?: boolean;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onToggle?: () => void;
  action?: ReactNode;
}

/** Vertical layout group combining `SectionHeader` and content spacing (controlled or uncontrolled collapse). */
export function Section({
  title,
  count,
  collapsible = false,
  expanded: controlledExpanded,
  defaultExpanded = true,
  onToggle,
  action,
  className,
  children,
  ...rest
}: SectionProps) {
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const expanded = isControlled ? controlledExpanded : internalExpanded;

  const handleToggle = () => {
    if (!isControlled) setInternalExpanded((prev) => !prev);
    onToggle?.();
  };

  return (
    <section className={cn("flex flex-col gap-1", className)} {...rest}>
      {title && (
        <SectionHeader title={title} count={count} collapsible={collapsible} expanded={expanded} onToggle={handleToggle} action={action} />
      )}
      {(!collapsible || expanded) && <div className="flex flex-col gap-0.5">{children}</div>}
    </section>
  );
}
