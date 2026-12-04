import { Icon, cn } from "@/design-system/index.ts";

export interface QuoteCardProps {
  text: string;
  surface: "composer" | "user-bubble" | "assistant";
  testId?: string;
  onRemove?: () => void;
  removeLabel?: string;
  onClick?: () => void;
  ariaLabel?: string;
}

const SURFACE_CLASS: Record<QuoteCardProps["surface"], string> = {
  composer: "bg-[var(--eh-quote-card-bg)] h-[104px] w-[168px]",
  "user-bubble": "bg-[var(--eh-quote-bubble-bg)] h-[96px] w-[164px]",
  assistant: "bg-[var(--eh-quote-surface-bg)] h-[96px] w-[164px]",
};

/** Compact horizontal quote card with vertical bar, clamped excerpt, and bottom-left Reply pill. */
export function QuoteCard({ text, surface, testId, onRemove, removeLabel, onClick, ariaLabel }: QuoteCardProps) {
  const cardClass = cn(
    "group/quote relative flex shrink-0 flex-col justify-between rounded-[12px] border border-[var(--eh-border)] p-2.5 text-left transition-colors duration-150 hover:border-[var(--eh-outline)]",
    SURFACE_CLASS[surface],
  );

  const body = (
    <>
      <div className={cn("flex min-h-0 items-start gap-2", onRemove && "pr-3")}>
        <span
          aria-hidden="true"
          className="my-[2px] min-h-[14px] w-[2.5px] shrink-0 self-stretch rounded-full bg-[var(--eh-quote-bar)] transition-colors duration-150 group-hover/quote:bg-[var(--eh-accent)]/75"
        />
        <p className="line-clamp-3 min-w-0 flex-1 break-words text-[12.5px] leading-[1.38] text-[var(--eh-text-muted)]">{text}</p>
      </div>
      <span
        data-testid="quote-card-pill"
        className="inline-flex self-start rounded-full bg-[var(--eh-quote-pill-bg)] px-2.5 py-1 text-[11px] font-medium leading-none text-[var(--eh-text-muted)]"
      >
        Reply
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        onClick={onClick}
        className={cn(cardClass, "cursor-pointer active:scale-[0.99]")}
      >
        {body}
      </button>
    );
  }

  return (
    <div data-testid={testId} className={cardClass}>
      {body}
      {onRemove && (
        <button
          type="button"
          aria-label={removeLabel ?? "Clear reply quote"}
          onClick={onRemove}
          className="absolute top-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-popover)]/95 text-[var(--eh-text-muted)] opacity-0 shadow-[var(--eh-shadow-xs)] transition-all duration-150 group-hover/quote:opacity-100 group-focus-within/quote:opacity-100 hover:border-[var(--eh-outline)] hover:text-[var(--eh-text)] focus-visible:opacity-100"
        >
          <Icon name="x" weight="bold" className="h-2.5 w-2.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
