import { LivingEmberMark, cn, type EmberMarkState, type LivingEmberMarkProps } from "@/design-system/index.ts";

export type { EmberMarkState };

export type EmberMarkVariant = "welcome" | "compact" | "inline";

export interface EmberMarkProps extends LivingEmberMarkProps {
  /** Visual size preset used when `size` is omitted (`welcome` = 48px, `compact` = 28px, `inline` = 18px). */
  variant?: EmberMarkVariant;
}

const DEFAULT_SIZE_BY_VARIANT: Record<EmberMarkVariant, number> = {
  welcome: 48,
  compact: 28,
  inline: 18,
};

/**
 * Seam component for the Ember mark so an updated or animated brand mark can swap in at one location
 * across onboarding, connection, and Day-0 chat surfaces without modifying callers.
 */
export function EmberMark({ variant = "compact", size, className, ...rest }: EmberMarkProps) {
  const resolvedSize = size ?? DEFAULT_SIZE_BY_VARIANT[variant];

  return (
    <span
      data-testid="ember-mark"
      data-ember-variant={variant}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    >
      <LivingEmberMark size={resolvedSize} {...rest} />
    </span>
  );
}
