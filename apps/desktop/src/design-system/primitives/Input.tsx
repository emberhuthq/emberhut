import { Icon } from "./Icon.tsx";
import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "../utils/cn.ts";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  hint?: string;
  error?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClear?: () => void;
  monospace?: boolean;
  inputSize?: "sm" | "md";
  ref?: Ref<HTMLInputElement>;
}

/** Accessible single-line text field with label, adornments, hint, and validation state. */
export function Input({
  label,
  hint,
  error,
  leading,
  trailing,
  onClear,
  monospace = false,
  inputSize = "md",
  className,
  id,
  value,
  disabled,
  ref,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  const showClear = Boolean(onClear) && typeof value === "string" && value.length > 0 && !disabled;

  return (
    <div className={cn("flex w-full flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={inputId} className="text-[12.5px] font-medium text-[var(--eh-text)]">
          {label}
        </label>
      )}
      <div
        className={cn(
          "flex w-full items-center gap-2 rounded-[var(--eh-radius-md)] border bg-[var(--eh-surface)] px-2.5 transition-[border-color,box-shadow] duration-120",
          inputSize === "sm" ? "h-[var(--eh-control-h-sm)]" : "h-[var(--eh-control-h-lg)]",
          error
            ? "border-[var(--eh-danger)] focus-within:ring-2 focus-within:ring-[var(--eh-danger)]/30"
            : "border-[var(--eh-border)] focus-within:border-[var(--eh-accent)] focus-within:ring-2 focus-within:ring-[var(--eh-focus-ring)]",
          disabled && "opacity-55",
        )}
      >
        {leading && <span className="flex shrink-0 items-center text-[var(--eh-text-faint)]">{leading}</span>}
        <input
          ref={ref}
          id={inputId}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--eh-text)] placeholder:text-[var(--eh-text-faint)] focus:outline-none",
            monospace && "font-mono text-[12.5px]",
          )}
          {...rest}
        />
        {showClear && (
          <button
            type="button"
            aria-label="Clear input"
            onClick={onClear}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--eh-text-faint)] transition-colors hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]"
          >
            <Icon name="x" className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        {trailing && <span className="flex shrink-0 items-center text-[var(--eh-text-faint)]">{trailing}</span>}
      </div>
      {error && (
        <p id={errorId} className="text-[12px] text-[var(--eh-danger)]">
          {error}
        </p>
      )}
      {!error && hint && (
        <p id={hintId} className="text-[12px] text-[var(--eh-text-muted)]">
          {hint}
        </p>
      )}
    </div>
  );
}
