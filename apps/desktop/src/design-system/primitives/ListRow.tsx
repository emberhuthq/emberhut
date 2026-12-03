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

/** High-density navigation/list row tuned for sidebar, switcher, and board items. */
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
        "group relative flex w-full items-center gap-2 rounded-[8px] px-2.5 text-left transition-colors duration-100",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-accent)]",
        compact ? "min-h-[28px] py-1" : "min-h-[32px] py-1.5",
        selected
          ? "bg-[var(--eh-accent-soft)] text-[var(--eh-text)] font-medium"
          : "text-[var(--eh-text)] hover:bg-[var(--eh-hover)] active:bg-[var(--eh-pressed)]",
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
        <span className={cn("truncate text-[13px] leading-[1.3]", selected ? "font-semibold" : "font-medium")}>{title}</span>
        {subtitle && <span className="truncate text-[11.5px] leading-[1.3] text-[var(--eh-text-faint)]">{subtitle}</span>}
      </span>
      {unread && <span aria-label="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--eh-accent)]" />}
      {trailing && <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--eh-text-muted)]">{trailing}</span>}
    </button>
  );
}
