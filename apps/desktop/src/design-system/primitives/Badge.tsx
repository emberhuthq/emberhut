import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export type BadgeTone = "neutral" | "accent" | "focal" | "success" | "warn" | "danger" | "info";
export type BadgeVariant = "soft" | "solid" | "outline";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
  dot?: boolean;
  icon?: ReactNode;
}

/** Soft: a tinted pill whose word carries the status ink. */
const SOFT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-control-fill)] text-[var(--eh-text-muted)] border border-transparent",
  accent: "bg-[var(--eh-brand-accent-bg)] text-[var(--eh-text)] border border-transparent",
  focal: "bg-[var(--eh-focal-soft)] text-[var(--eh-focal-text)] border border-transparent font-semibold",
  success: "bg-[var(--eh-status-success-bg)] text-[var(--eh-status-success-text)] border border-transparent",
  warn: "bg-[var(--eh-status-warning-bg)] text-[var(--eh-status-warning-text)] border border-transparent",
  danger: "bg-[var(--eh-status-error-bg)] text-[var(--eh-status-error-text)] border border-transparent",
  info: "bg-[var(--eh-status-info-bg)] text-[var(--eh-status-info-text)] border border-transparent",
};

const SOLID_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-text-muted)] text-[var(--eh-surface)] border border-transparent",
  accent: "bg-[var(--eh-brand)] text-[var(--eh-brand-fg)] border border-transparent",
  focal: "bg-[var(--eh-cta)] text-[var(--eh-cta-fg)] border border-transparent",
  success: "bg-[var(--eh-success)] text-[var(--eh-on-status)] border border-transparent",
  warn: "bg-[var(--eh-warn)] text-[var(--eh-on-status)] border border-transparent",
  danger: "bg-[var(--eh-danger)] text-[var(--eh-on-status)] border border-transparent",
  info: "bg-[var(--eh-info)] text-[var(--eh-on-status)] border border-transparent",
};

/** Outline: quiet `dot + word` — neutral ink and hairline, the dot carries the status colour. */
const OUTLINE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border-default)]",
  accent: "bg-transparent text-[var(--eh-text)] border border-[var(--eh-border-default)]",
  focal: "bg-transparent text-[var(--eh-focal-text)] border border-[var(--eh-focal)]",
  success: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border-default)]",
  warn: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border-default)]",
  danger: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border-default)]",
  info: "bg-transparent text-[var(--eh-text-muted)] border border-[var(--eh-border-default)]",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--eh-text-faint)]",
  accent: "bg-[var(--eh-brand)]",
  focal: "bg-[var(--eh-focal)]",
  success: "bg-[var(--eh-status-success)]",
  warn: "bg-[var(--eh-status-warning)]",
  danger: "bg-[var(--eh-status-error)]",
  info: "bg-[var(--eh-status-info)]",
};

/**
 * Compact status pill: status reads as `dot + word`. Soft and outline badges show the status
 * dot by default for non-neutral tones; solid badges stay loud for counts.
 */
export function Badge({ tone = "neutral", variant = "soft", dot, icon, className, children, ...rest }: BadgeProps) {
  const palette = variant === "solid" ? SOLID_CLASSES[tone] : variant === "outline" ? OUTLINE_CLASSES[tone] : SOFT_CLASSES[tone];
  const showDot = dot ?? (variant !== "solid" && tone !== "neutral" && tone !== "accent" && tone !== "focal" && !icon);
  return (
    <span
      className={cn("inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-micro font-medium tabular-nums", palette, className)}
      {...rest}
    >
      {showDot && (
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
