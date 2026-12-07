/**
 * The shared field look for Input, Textarea and the Select trigger: r12, a resting fill, a
 * hairline, and focus shown as a heavier border edge (never a glow ring).
 */
export const FIELD_FRAME =
  "rounded-[var(--eh-radius-field)] border bg-[var(--eh-input-bg)] text-[var(--eh-text)] shadow-none transition-[border-color,background-color] duration-120";

/** Resting and focus edges for a frame that wraps the real control (`focus-within`). */
export const FIELD_EDGE_WITHIN =
  "border-[var(--eh-border-default)] hover:border-[var(--eh-border-heavy)] focus-within:border-[var(--eh-border-heavy)]";

/** Resting and focus edges for a frame that is the control itself (`focus`). */
export const FIELD_EDGE_SELF =
  "border-[var(--eh-border-default)] hover:border-[var(--eh-border-heavy)] focus:border-[var(--eh-border-heavy)] focus-visible:border-[var(--eh-border-heavy)]";

/** The error edge. */
export const FIELD_EDGE_ERROR = "border-[var(--eh-status-error)]";

/** Field labels and helper lines. */
export const FIELD_LABEL = "text-caption font-medium text-[var(--eh-text)]";
export const FIELD_HINT = "text-caption text-[var(--eh-text-muted)]";
export const FIELD_ERROR_TEXT = "text-caption text-[var(--eh-status-error-text)]";

/** The shared floating overlay look: r16 popover ground, hairline, the one overlay shadow. */
export const OVERLAY_SURFACE =
  "eh-overlay-surface rounded-[var(--eh-radius-card)] border border-[var(--eh-border-default)] bg-[var(--eh-popover-bg)] text-[var(--eh-text)] shadow-[var(--eh-shadow-lg)]";

/** A menu or option row: r12, flat hover tint. */
export const MENU_ITEM = "rounded-[var(--eh-radius-field)] px-2.5 py-1.5 text-list transition-colors";
