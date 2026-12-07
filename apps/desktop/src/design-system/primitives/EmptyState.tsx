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

/** Calm centered empty state: a 40px r12 icon tile, a title, one line, and one action. */
export function EmptyState({ icon, title, description, action, secondaryAction, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[var(--eh-radius-field)] bg-[var(--eh-control-fill)] text-[var(--eh-text-muted)]">
          <IconScope weight="duotone">{icon}</IconScope>
        </div>
      )}
      <h3 className="text-body font-semibold text-[var(--eh-text)]">{title}</h3>
      {description && <p className="mt-1 max-w-[380px] text-list text-[var(--eh-text-muted)]">{description}</p>}
      {(action || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
