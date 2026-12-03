import type { HTMLAttributes, Ref } from "react";
import { cn } from "../utils/cn.ts";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  elevated?: boolean;
  ref?: Ref<HTMLDivElement>;
}

/** Structured surface card with optional interactive hover polish. */
export function Card({ interactive = false, elevated = false, className, ref, ...rest }: CardProps) {
  return (
    <div
      ref={ref}
      className={cn(
        "rounded-[var(--eh-radius-lg)] border border-[var(--eh-border)] text-[var(--eh-text)]",
        elevated ? "bg-[var(--eh-surface-raised)] shadow-[var(--eh-shadow-sm)]" : "bg-[var(--eh-surface)]",
        interactive &&
          "transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--eh-outline)] hover:shadow-[var(--eh-shadow-sm)]",
        className,
      )}
      {...rest}
    />
  );
}

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-start justify-between gap-3 px-[var(--eh-card-pad)] pt-4 pb-2", className)} {...rest} />;
}

export function CardTitle({ className, ...rest }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[14px] font-semibold leading-snug tracking-[-0.01em] text-[var(--eh-text)]", className)} {...rest} />;
}

export function CardDescription({ className, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-[12.5px] leading-relaxed text-[var(--eh-text-muted)]", className)} {...rest} />;
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-[var(--eh-card-pad)] py-3", className)} {...rest} />;
}

export function CardFooter({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-end gap-2 border-t border-[var(--eh-border-subtle)] px-[var(--eh-card-pad)] py-3",
        className,
      )}
      {...rest}
    />
  );
}
