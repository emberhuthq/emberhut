import { useEffect, useId, useRef, type KeyboardEvent, type Ref, type TextareaHTMLAttributes } from "react";
import { cn } from "../utils/cn.ts";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  autoGrow?: boolean;
  maxRows?: number;
  onSubmitEnter?: () => void;
  ref?: Ref<HTMLTextAreaElement>;
}

/** Multi-line input supporting auto-grow up to `maxRows` and optional Enter submission. */
export function Textarea({
  label,
  hint,
  error,
  autoGrow = true,
  maxRows = 6,
  onSubmitEnter,
  onKeyDown,
  className,
  id,
  value,
  rows = 2,
  disabled,
  ref,
  ...rest
}: TextareaProps) {
  const generatedId = useId();
  const areaId = id ?? generatedId;
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  const assignRef = (node: HTMLTextAreaElement | null) => {
    innerRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref && typeof ref === "object") ref.current = node;
  };

  useEffect(() => {
    if (!autoGrow || !innerRef.current) return;
    const el = innerRef.current;
    el.style.height = "auto";
    const lineHeight = 21;
    const maxHeight = maxRows * lineHeight + 16;
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [value, autoGrow, maxRows]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (onSubmitEnter && e.key === "Enter" && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSubmitEnter();
      return;
    }
    onKeyDown?.(e);
  };

  const hintId = hint ? `${areaId}-hint` : undefined;
  const errorId = error ? `${areaId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex w-full flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={areaId} className="text-[12.5px] font-medium text-[var(--eh-text)]">
          {label}
        </label>
      )}
      <textarea
        ref={assignRef}
        id={areaId}
        rows={rows}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onKeyDown={handleKeyDown}
        className={cn(
          "w-full resize-none rounded-[10px] border bg-[var(--eh-surface)] px-3 py-2 text-[13.5px] leading-[1.5] text-[var(--eh-text)] placeholder:text-[var(--eh-text-faint)]",
          "transition-[border-color,box-shadow] duration-120 focus:outline-none",
          error
            ? "border-[var(--eh-danger)] focus:ring-2 focus:ring-[var(--eh-danger)]/30"
            : "border-[var(--eh-border)] focus:border-[var(--eh-accent)] focus:ring-2 focus:ring-[var(--eh-focus-ring)]",
          disabled && "opacity-55",
        )}
        {...rest}
      />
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
