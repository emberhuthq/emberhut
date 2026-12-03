import { useId } from "react";
import { cn } from "../utils/cn.ts";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

/** Accessible binary switch control matching Emberhut's warm accent track and thumb contrast. */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: SwitchProps) {
  const id = useId();
  const labelId = label ? `${id}-label` : undefined;
  const descId = description ? `${id}-desc` : undefined;

  return (
    <div className={cn("inline-flex items-start gap-2.5", disabled && "opacity-50", className)}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : labelId}
        aria-describedby={descId}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-150",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--eh-accent)]",
          "disabled:cursor-not-allowed",
          checked ? "bg-[var(--eh-accent)]" : "bg-[var(--eh-switch-track)]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none block h-3.5 w-3.5 rounded-full bg-[var(--eh-switch-thumb)] shadow-[var(--eh-shadow-sm)] transition-transform duration-150",
            checked ? "translate-x-[18px]" : "translate-x-[2px]",
          )}
        />
      </button>
      {(label || description) && (
        <div className="flex flex-col gap-0.5">
          {label && (
            <label
              id={labelId}
              htmlFor={id}
              className="cursor-pointer select-none text-[13px] font-medium leading-tight text-[var(--eh-text)]"
            >
              {label}
            </label>
          )}
          {description && (
            <span id={descId} className="text-[12px] leading-snug text-[var(--eh-text-muted)]">
              {description}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
