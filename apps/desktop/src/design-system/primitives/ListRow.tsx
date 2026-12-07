import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { IconScope } from "./Icon.tsx";
import { cn } from "../utils/cn.ts";

export interface ListRowProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  selected?: boolean;
  unread?: boolean;
  compact?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Navigation/list row: r10, flat hover tint, neutral selected tint (no accent bar). */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  selected = false,
  unread = false,
  compact = false,
  type = "button",
  className,
  ref,
  ...rest
}: ListRowProps) {
  return (
    <button
      ref={ref}
      type={type}
      aria-current={selected ? "page" : undefined}
      className={cn(
        "group relative flex w-full items-center gap-2 rounded-[var(--eh-radius-row)] px-2.5 text-left transition-colors duration-100",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-focus-ring)]",
        compact ? "min-h-[28px] py-1" : "min-h-[36px] py-1.5",
        selected
          ? "bg-[var(--eh-brand-accent-bg)] text-[var(--eh-text)] font-medium"
          : "text-[var(--eh-text)] hover:bg-[var(--eh-nav-hover)]",
        "disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...rest}
    >
      {leading && (
        <span className="flex shrink-0 items-center justify-center">
          <IconScope weight={selected ? "duotone" : "regular"}>{leading}</IconScope>
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-list", selected ? "font-semibold" : "font-medium")}>{title}</span>
        {subtitle && <span className="truncate text-caption text-[var(--eh-text-faint)]">{subtitle}</span>}
      </span>
      {unread && <span aria-label="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--eh-brand)]" />}
      {trailing && <span className="flex shrink-0 items-center gap-1.5 text-caption text-[var(--eh-text-muted)]">{trailing}</span>}
    </button>
  );
}
