import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../utils/cn.ts";
import { Tooltip } from "./Tooltip.tsx";

export type IconButtonVariant = "ghost" | "secondary" | "primary" | "subtle";
export type IconButtonSize = "sm" | "md" | "lg";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  "aria-label": string;
  icon: ReactNode;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  tooltip?: string;
  shortcut?: string;
  active?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost:
    "bg-transparent text-[var(--eh-text-muted)] border border-transparent hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)] active:bg-[var(--eh-pressed)]",
  secondary:
    "bg-[var(--eh-surface-raised)] text-[var(--eh-text)] border border-[var(--eh-border)] hover:bg-[var(--eh-hover)] active:bg-[var(--eh-pressed)]",
  subtle: "bg-[var(--eh-accent-soft)] text-[var(--eh-accent)] border border-transparent hover:brightness-95",
  primary: "bg-[var(--eh-accent)] text-[var(--eh-on-accent)] border border-transparent hover:brightness-105",
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "h-7 w-7 rounded-[7px]",
  md: "h-8 w-8 rounded-[8px]",
  lg: "h-9 w-9 rounded-[9px]",
};

/** Square icon action button requiring an accessible `aria-label` and optional tooltip. */
export function IconButton({
  icon,
  variant = "ghost",
  size = "md",
  tooltip,
  shortcut,
  active = false,
  className,
  disabled = false,
  type = "button",
  ref,
  ...rest
}: IconButtonProps) {
  const button = (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-pressed={active || undefined}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center transition-[background-color,color,border-color,transform] duration-120",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--eh-accent)]",
        "active:scale-[0.96] disabled:pointer-events-none disabled:opacity-40",
        VARIANT_CLASSES[variant],
        active && variant === "ghost" && "bg-[var(--eh-hover)] text-[var(--eh-text)]",
        SIZE_CLASSES[size],
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );

  if (!tooltip) return button;
  return (
    <Tooltip content={tooltip} shortcut={shortcut}>
      {button}
    </Tooltip>
  );
}
