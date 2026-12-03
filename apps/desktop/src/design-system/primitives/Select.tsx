import { Icon } from "./Icon.tsx";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../utils/cn.ts";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/** Accessible custom select menu with full keyboard arrow navigation and listbox semantics. */
export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
  placeholder = "Choose…",
  disabled = false,
  className,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value),
    ),
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerId = useId();
  const listboxId = useId();

  const selectedOption = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const moveActive = (delta: number) => {
    const enabled = options.map((opt, i) => ({ opt, i })).filter((x) => !x.opt.disabled);
    if (enabled.length === 0) return;
    const pos = Math.max(
      0,
      enabled.findIndex((x) => x.i === activeIndex),
    );
    const next = enabled[(pos + delta + enabled.length) % enabled.length]!;
    setActiveIndex(next.i);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      setActiveIndex(
        Math.max(
          0,
          options.findIndex((o) => o.value === value),
        ),
      );
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      const first = options.findIndex((o) => !o.disabled);
      if (first >= 0) setActiveIndex(first);
    } else if (e.key === "End") {
      e.preventDefault();
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          setActiveIndex(i);
          break;
        }
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const target = options[activeIndex];
      if (target && !target.disabled) {
        onChange(target.value);
        setOpen(false);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cn("relative flex w-full flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={triggerId} className="text-[12.5px] font-medium text-[var(--eh-text)]">
          {label}
        </label>
      )}
      <button
        id={triggerId}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        onClick={() => {
          setActiveIndex(
            Math.max(
              0,
              options.findIndex((o) => o.value === value),
            ),
          );
          setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-[9px] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-3 text-left text-[13.5px] text-[var(--eh-text)]",
          "transition-[border-color,box-shadow] duration-120 hover:border-[var(--eh-outline)]",
          "focus-visible:border-[var(--eh-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eh-focus-ring)]",
          "disabled:pointer-events-none disabled:opacity-50",
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selectedOption?.icon}
          <span className={cn("truncate", !selectedOption && "text-[var(--eh-text-faint)]")}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <Icon
          name="chevron-down"
          className={cn("h-4 w-4 shrink-0 text-[var(--eh-text-faint)] transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute top-full left-0 z-50 mt-1.5 max-h-60 w-full overflow-auto rounded-[10px] border border-[var(--eh-border)] bg-[var(--eh-surface-popover)] p-1 shadow-[var(--eh-shadow-md)]"
        >
          {options.map((option, idx) => {
            const isSelected = option.value === value;
            const isActive = idx === activeIndex;
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  if (option.disabled) return;
                  onChange(option.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] transition-colors",
                  isActive && "bg-[var(--eh-hover)]",
                  isSelected && "font-medium text-[var(--eh-accent)]",
                  option.disabled && "pointer-events-none opacity-45",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {option.icon}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{option.label}</span>
                    {option.description && (
                      <span className="truncate text-[11.5px] font-normal text-[var(--eh-text-muted)]">{option.description}</span>
                    )}
                  </span>
                </span>
                {isSelected && <Icon name="check" className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
