import type { ProviderInstance } from "@/api/types.ts";
import { cn } from "@/design-system/index.ts";
import { badgeColors } from "./providerModel.ts";

export interface ProviderBadgeProps {
  instance: Pick<ProviderInstance, "initials" | "accent" | "label">;
  size?: "sm" | "md";
  className?: string;
}

/** An instance's initials on its accent colour (black or white text by contrast), or on the neutral control fill when it has none. */
export function ProviderBadge({ instance, size = "sm", className }: ProviderBadgeProps) {
  const colors = badgeColors(instance.accent);
  return (
    <span
      data-testid="provider-badge"
      title={instance.label}
      style={colors ?? undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold",
        size === "md" ? "h-8 w-8 rounded-[var(--eh-radius-md)] text-caption" : "h-4 rounded-[4px] px-1 text-micro leading-none",
        !colors && "bg-[var(--eh-control-fill)] text-[var(--eh-text-secondary)]",
        className,
      )}
    >
      {instance.initials}
    </span>
  );
}
