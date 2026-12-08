import { Icon } from "./Icon.tsx";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../utils/cn.ts";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "danger-outline" | "subtle" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  shortcut?: string;
  fullWidth?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Crisp-cornered buttons (r6 small, r9 default). `primary` is the one loud action per view, in the focal accent; `secondary` is
 * the resting control; `outline` and `ghost` stay quiet; `danger` is reserved for destruction.
 */
const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-[var(--eh-cta)] text-[var(--eh-cta-fg)] border border-transparent hover:bg-[var(--eh-cta-hover)]",
  secondary:
    "bg-[var(--eh-control-fill)] text-[var(--eh-text)] border border-[var(--eh-border-default)] eh-plane-1 hover:bg-[var(--eh-control-fill-hover)] active:bg-[var(--eh-control-active)]",
  outline:
    "bg-transparent text-[var(--eh-text)] border border-[var(--eh-border-default)] hover:bg-[var(--eh-nav-hover)] hover:border-[var(--eh-border-heavy)]",
  subtle:
    "bg-[var(--eh-brand-accent-bg)] text-[var(--eh-text)] border border-transparent hover:bg-[var(--eh-control-fill-hover)] active:bg-[var(--eh-control-active)]",
  ghost:
    "bg-transparent text-[var(--eh-text-muted)] border border-transparent hover:bg-[var(--eh-nav-hover)] hover:text-[var(--eh-text)] active:bg-[var(--eh-control-fill-hover)]",
  danger: "bg-[var(--eh-danger)] text-[var(--eh-on-status)] border border-transparent hover:brightness-95 active:brightness-90",
  "danger-outline":
    "bg-transparent text-[var(--eh-status-error-text)] border border-[var(--eh-status-error)]/45 hover:bg-[var(--eh-status-error-bg)]",
  link: "h-auto! px-0! bg-transparent text-[var(--eh-text)] border border-transparent underline-offset-4 hover:underline",
};

/** Control heights 28 / 32 / 36 (density-aware) on the small and default radii. */
const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-[var(--eh-control-h-sm)] px-2.5 text-caption gap-1.5 rounded-[var(--eh-radius-sm)]",
  md: "h-[var(--eh-control-h-md)] px-3.5 text-list gap-2 rounded-[var(--eh-radius-md)]",
  lg: "h-[var(--eh-control-h-lg)] px-4 text-body gap-2 rounded-[var(--eh-radius-md)]",
};

/** Accessible button primitive synced to theme tokens with optional keyboard shortcut badge. */
export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled = false,
  iconLeft,
  iconRight,
  shortcut,
  fullWidth = false,
  type = "button",
  className,
  children,
  ref,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex select-none items-center justify-center font-medium tracking-[-0.01em] shadow-none transition-[background-color,border-color,color,filter] duration-120 ease-out",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--eh-focus-ring)]",
        "disabled:pointer-events-none disabled:opacity-45",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Icon name="loader" className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" /> : iconLeft}
      {children !== undefined && children !== null && <span className="truncate">{children}</span>}
      {!loading && iconRight}
      {shortcut && (
        <kbd
          aria-hidden="true"
          className={cn(
            "ml-0.5 inline-flex h-5 items-center rounded-[4px] px-1.5 text-micro font-medium leading-none",
            variant === "primary" || variant === "danger"
              ? "border border-current/20 bg-current/10 text-current"
              : "border border-[var(--eh-border-default)] bg-[var(--eh-surface-l1)] text-[var(--eh-text-faint)]",
          )}
        >
          {shortcut}
        </kbd>
      )}
    </button>
  );
}
