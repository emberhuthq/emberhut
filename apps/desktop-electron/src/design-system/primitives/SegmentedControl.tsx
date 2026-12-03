import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  fullWidth?: boolean;
  "aria-label"?: string;
  className?: string;
}

/** Tactile segmented radio group with roving arrow-key navigation. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  fullWidth = false,
  "aria-label": ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const enabled = options.map((opt, idx) => ({ opt, idx })).filter(({ opt }) => !opt.disabled);
    if (enabled.length === 0) return;

    const currentPos = enabled.findIndex((item) => item.idx === index);
    if (currentPos < 0) return;

    let nextItem: (typeof enabled)[number] | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextItem = enabled[(currentPos + 1) % enabled.length];
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextItem = enabled[(currentPos - 1 + enabled.length) % enabled.length];
    } else if (e.key === "Home") {
      nextItem = enabled[0];
    } else if (e.key === "End") {
      nextItem = enabled[enabled.length - 1];
    }

    if (!nextItem) return;
    e.preventDefault();
    onChange(nextItem.opt.value);
    buttonRefs.current[nextItem.idx]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center rounded-[var(--eh-radius-md)] border border-[var(--eh-border-subtle)] bg-[var(--eh-track)] p-0.5",
        fullWidth && "w-full",
        className,
      )}
    >
      {options.map((option, idx) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-[var(--eh-radius-sm)] font-medium transition-[background-color,color,box-shadow] duration-120",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-accent)]",
              "disabled:pointer-events-none disabled:opacity-45",
              size === "sm" ? "h-6 px-2.5 text-[12px]" : "h-7 px-3 text-[12.5px]",
              fullWidth && "flex-1",
              selected
                ? "border border-[var(--eh-raised-edge)] bg-[var(--eh-raised)] text-[var(--eh-text)] shadow-[var(--eh-shadow-sm)]"
                : "border border-transparent text-[var(--eh-text-muted)] hover:text-[var(--eh-text)]",
            )}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
