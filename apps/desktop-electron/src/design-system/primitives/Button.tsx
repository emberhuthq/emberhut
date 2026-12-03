import { Icon } from "./Icon.tsx";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../utils/cn.ts";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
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

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--eh-accent)] text-[var(--eh-on-accent)] border border-transparent shadow-[var(--eh-shadow-sm)] hover:brightness-105 active:brightness-95",
  secondary:
    "bg-[var(--eh-surface-raised)] text-[var(--eh-text)] border border-[var(--eh-border)] shadow-[inset_0_1px_0_var(--eh-inner-highlight)] hover:bg-[var(--eh-hover)] active:bg-[var(--eh-pressed)]",
  subtle: "bg-[var(--eh-accent-soft)] text-[var(--eh-accent)] border border-transparent hover:brightness-95 active:brightness-90",
  ghost:
    "bg-transparent text-[var(--eh-text-muted)] border border-transparent hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)] active:bg-[var(--eh-pressed)]",
  danger:
    "bg-[var(--eh-danger)] text-[var(--eh-on-status)] border border-transparent shadow-[var(--eh-shadow-sm)] hover:brightness-105 active:brightness-95",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-[var(--eh-control-h-sm)] px-2.5 text-[12.5px] gap-1.5 rounded-[var(--eh-radius-sm)]",
  md: "h-[var(--eh-control-h-md)] px-3.5 text-[13px] gap-2 rounded-[var(--eh-radius-md)]",
  lg: "h-[var(--eh-control-h-lg)] px-4 text-[13.5px] gap-2 rounded-[var(--eh-radius-md)]",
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
        "inline-flex select-none items-center justify-center font-medium tracking-[-0.01em] transition-[background-color,border-color,color,transform,filter] duration-120 ease-out",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--eh-accent)]",
        "active:scale-[0.985] disabled:pointer-events-none disabled:opacity-45",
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
            "ml-0.5 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none tracking-tight",
            variant === "primary" || variant === "danger"
              ? "border border-current/20 bg-black/15 text-current"
              : "border border-[var(--eh-border)] bg-[var(--eh-surface)] text-[var(--eh-text-faint)]",
          )}
        >
          {shortcut}
        </kbd>
      )}
    </button>
  );
}
