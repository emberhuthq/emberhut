import type { ReactNode } from "react";
import { IconScope } from "./Icon.tsx";
import { cn } from "../utils/cn.ts";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
}

/** Calm centered empty state with emblem/icon, title, explanation, and call-to-action slot. */
export function EmptyState({ icon, title, description, action, secondaryAction, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      {icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] text-[var(--eh-text-muted)]">
          <IconScope weight="duotone">{icon}</IconScope>
        </div>
      )}
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--eh-text)]">{title}</h3>
      {description && <p className="mt-1.5 max-w-[380px] text-[13px] leading-relaxed text-[var(--eh-text-muted)]">{description}</p>}
      {(action || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
