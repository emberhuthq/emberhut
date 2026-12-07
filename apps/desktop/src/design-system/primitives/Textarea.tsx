import { useEffect, useId, useRef, type KeyboardEvent, type Ref, type TextareaHTMLAttributes } from "react";
import { cn } from "../utils/cn.ts";
import { FIELD_EDGE_ERROR, FIELD_EDGE_SELF, FIELD_ERROR_TEXT, FIELD_FRAME, FIELD_HINT, FIELD_LABEL } from "./fieldLook.ts";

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
    const lineHeight = 22;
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
        <label htmlFor={areaId} className={FIELD_LABEL}>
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
          "w-full resize-none px-3 py-2 text-body placeholder:text-[var(--eh-text-faint)] focus:outline-none",
          FIELD_FRAME,
          error ? FIELD_EDGE_ERROR : FIELD_EDGE_SELF,
          disabled && "opacity-55",
        )}
        {...rest}
      />
      {error && (
        <p id={errorId} className={FIELD_ERROR_TEXT}>
          {error}
        </p>
      )}
      {!error && hint && (
        <p id={hintId} className={FIELD_HINT}>
          {hint}
        </p>
      )}
    </div>
  );
}
