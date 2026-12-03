import { GOAL_COLORS } from "./builtIn.ts";
import { hexToRgba, mixHex, readableOn, theirsBubbleFill, tintedPillColors } from "./colorMath.ts";
import type { ThemeTokens } from "./types.ts";

export type ColorScheme = "light" | "dark";

export type CssTokenMap = Record<`--eh-${string}`, string>;

/** Maps server `ThemeTokens` + active appearance into semantic `--eh-*` CSS custom properties. */
export function tokensToCssVars(tokens: ThemeTokens, scheme: ColorScheme): CssTokenMap {
  const dark = scheme === "dark";
  const hoverShare = dark ? 0.07 : 0.05;
  const pressedShare = dark ? 0.13 : 0.1;

  const bubbleMine = dark ? mixHex(tokens.accent, tokens.surface, 0.35) : tokens.accent;
  const onBubbleMine = dark ? tokens.text : tokens.onAccent;
  const bubbleTheirs = theirsBubbleFill(tokens, dark);
  const queued = mixHex(bubbleMine, tokens.surface, 0.6);
  const onQueued = readableOn(queued);

  const track = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.05) : tokens.surfaceRaised;
  const raised = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.12) : tokens.surface;
  const raisedEdge = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.2) : tokens.border;
  const outline = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.12) : tokens.border;

  const popoverGround = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.04) : tokens.surface;
  const successPill = tintedPillColors(tokens.success, tokens.surface);
  const warnPill = tintedPillColors(tokens.warn, tokens.surface);
  const dangerPill = tintedPillColors(tokens.danger, tokens.surface);
  const infoPill = tintedPillColors(tokens.info, tokens.surface);

  const goals = dark ? GOAL_COLORS.dark : GOAL_COLORS.light;

  return {
    "--eh-bg": tokens.background,
    "--eh-surface": tokens.surface,
    "--eh-surface-raised": tokens.surfaceRaised,
    "--eh-surface-popover": popoverGround,
    "--eh-sidebar-bg": tokens.background,
    "--eh-border": tokens.border,
    "--eh-border-subtle": hexToRgba(tokens.border, dark ? 0.65 : 0.7),
    "--eh-outline": outline,
    "--eh-text": tokens.text,
    "--eh-text-muted": tokens.muted,
    "--eh-text-faint": tokens.faint,
    "--eh-accent": tokens.accent,
    "--eh-accent-soft": tokens.accentSoft,
    "--eh-on-accent": tokens.onAccent,
    "--eh-success": tokens.success,
    "--eh-success-soft": successPill.fill,
    "--eh-success-text": successPill.text,
    "--eh-warn": tokens.warn,
    "--eh-warn-soft": warnPill.fill,
    "--eh-warn-text": warnPill.text,
    "--eh-danger": tokens.danger,
    "--eh-danger-soft": dangerPill.fill,
    "--eh-danger-text": dangerPill.text,
    "--eh-info": tokens.info,
    "--eh-info-soft": infoPill.fill,
    "--eh-info-text": infoPill.text,
    "--eh-on-status": dark ? tokens.background : tokens.surface,
    "--eh-hover": hexToRgba(tokens.text, hoverShare),
    "--eh-pressed": hexToRgba(tokens.text, pressedShare),
    "--eh-track": track,
    "--eh-raised": raised,
    "--eh-raised-edge": raisedEdge,
    "--eh-switch-track": dark ? hexToRgba(tokens.faint, 0.42) : hexToRgba(tokens.faint, 0.35),
    "--eh-switch-thumb": dark ? tokens.text : tokens.surface,
    "--eh-bubble-mine": bubbleMine,
    "--eh-on-bubble-mine": onBubbleMine,
    "--eh-bubble-theirs": bubbleTheirs,
    "--eh-bubble-theirs-edge": tokens.border,
    "--eh-queued": queued,
    "--eh-on-queued": onQueued,
    "--eh-focus-ring": hexToRgba(tokens.accent, dark ? 0.58 : 0.45),
    "--eh-selection": hexToRgba(tokens.accent, 0.24),
    "--eh-overlay": hexToRgba(dark ? tokens.background : tokens.text, dark ? 0.64 : 0.24),
    "--eh-glow": hexToRgba(tokens.accent, dark ? 0.68 : 0.52),
    "--eh-scrollbar-thumb": hexToRgba(tokens.faint, dark ? 0.36 : 0.32),
    "--eh-scrollbar-thumb-hover": hexToRgba(tokens.faint, dark ? 0.58 : 0.54),
    "--eh-code-bg": dark ? mixHex(tokens.background, tokens.surface, 0.45) : mixHex(tokens.surfaceRaised, tokens.surface, 0.55),
    "--eh-code-header": dark ? tokens.surfaceRaised : tokens.surfaceRaised,
    "--eh-inner-highlight": dark ? "rgba(255, 248, 239, 0.05)" : "rgba(255, 255, 255, 0.72)",
    "--eh-shadow-sm": dark ? "0 1px 2px rgba(0, 0, 0, 0.35)" : "0 1px 2px rgba(29, 23, 18, 0.06)",
    "--eh-shadow-md": dark ? "0 8px 24px rgba(0, 0, 0, 0.46)" : "0 8px 24px rgba(29, 23, 18, 0.1)",
    "--eh-shadow-lg": dark ? "0 18px 44px rgba(0, 0, 0, 0.62)" : "0 18px 44px rgba(29, 23, 18, 0.16)",
    "--eh-goal-1": goals[0],
    "--eh-goal-2": goals[1],
    "--eh-goal-3": goals[2],
    "--eh-goal-4": goals[3],
    "--eh-goal-5": goals[4],
    "--eh-goal-6": goals[5],
    "--eh-goal-7": goals[6],
  };
}
