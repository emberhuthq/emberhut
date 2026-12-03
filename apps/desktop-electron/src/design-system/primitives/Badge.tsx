import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export type BadgeTone = "neutral" | "accent" | "success" | "warn" | "danger" | "info";
export type BadgeVariant = "soft" | "solid" | "outline";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
  dot?: boolean;
  icon?: ReactNode;
}

const SOFT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-surface-raised)] text-[var(--eh-text-muted)] border border-[var(--eh-border-subtle)]",
  accent: "bg-[var(--eh-accent-soft)] text-[var(--eh-accent)] border border-transparent",
  success: "bg-[var(--eh-success-soft)] text-[var(--eh-success-text)] border border-transparent",
  warn: "bg-[var(--eh-warn-soft)] text-[var(--eh-warn-text)] border border-transparent",
  danger: "bg-[var(--eh-danger-soft)] text-[var(--eh-danger-text)] border border-transparent",
  info: "bg-[var(--eh-info-soft)] text-[var(--eh-info-text)] border border-transparent",
};

const SOLID_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-text-muted)] text-[var(--eh-surface)] border border-transparent",
  accent: "bg-[var(--eh-accent)] text-[var(--eh-on-accent)] border border-transparent",
  success: "bg-[var(--eh-success)] text-[var(--eh-on-status)] border border-transparent",
  warn: "bg-[var(--eh-warn)] text-[var(--eh-on-status)] border border-transparent",
  danger: "bg-[var(--eh-danger)] text-[var(--eh-on-status)] border border-transparent",
  info: "bg-[var(--eh-info)] text-[var(--eh-on-status)] border border-transparent",
};

const OUTLINE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border)]",
  accent: "bg-transparent text-[var(--eh-accent)] border border-[var(--eh-accent)]/45",
  success: "bg-transparent text-[var(--eh-success)] border border-[var(--eh-success)]/45",
  warn: "bg-transparent text-[var(--eh-warn)] border border-[var(--eh-warn)]/45",
  danger: "bg-transparent text-[var(--eh-danger)] border border-[var(--eh-danger)]/45",
  info: "bg-transparent text-[var(--eh-info)] border border-[var(--eh-info)]/45",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-text-faint)]",
  accent: "bg-[var(--eh-accent)]",
  success: "bg-[var(--eh-success)]",
  warn: "bg-[var(--eh-warn)]",
  danger: "bg-[var(--eh-danger)]",
  info: "bg-[var(--eh-info)]",
};

/** Compact status pill with tabular numerals and optional status indicator dot. */
export function Badge({ tone = "neutral", variant = "soft", dot = false, icon, className, children, ...rest }: BadgeProps) {
  const palette = variant === "solid" ? SOLID_CLASSES[tone] : variant === "outline" ? OUTLINE_CLASSES[tone] : SOFT_CLASSES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium leading-[1.3] tabular-nums",
        palette,
        className,
      )}
      {...rest}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", variant === "solid" ? "bg-current" : DOT_CLASSES[tone])}
        />
      )}
      {icon}
      {children}
    </span>
  );
}
