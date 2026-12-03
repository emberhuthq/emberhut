import { GOAL_COLORS } from "./builtIn.ts";
import { hexToRgba, mixHex, readableOn, theirsBubbleFill, tintedPillColors } from "./colorMath.ts";
import type { ThemeTokens } from "./types.ts";

export type ColorScheme = "light" | "dark";

export type CssTokenMap = Record<`--eh-${string}`, string>;

/** Maps server `ThemeTokens` + active appearance into semantic `--eh-*` CSS custom properties. */
export function tokensToCssVars(tokens: ThemeTokens, scheme: ColorScheme): CssTokenMap {
  const dark = scheme === "dark";
  const hoverShare = dark ? 0.06 : 0.045;
  const pressedShare = dark ? 0.11 : 0.09;

  // Soft warm user bubble in both light and dark modes with calm ink legibility.
  const bubbleMine = dark ? mixHex(tokens.accent, tokens.surfaceRaised, 0.1) : mixHex(tokens.accent, tokens.background, 0.055);
  const onBubbleMine = tokens.text;
  const bubbleTheirs = theirsBubbleFill(tokens, dark);
  const queued = mixHex(tokens.accent, tokens.surface, dark ? 0.2 : 0.12);
  const onQueued = readableOn(queued);

  const track = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.05) : tokens.surfaceRaised;
  const raised = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.1) : tokens.surface;
  const raisedEdge = dark ? hexToRgba(tokens.text, 0.14) : hexToRgba(tokens.text, 0.12);
  const outline = dark ? hexToRgba(tokens.text, 0.17) : hexToRgba(tokens.text, 0.16);

  const composerBg = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.03) : mixHex("#FFFFFF", tokens.surface, 0.92);
  const composerStripBg = dark ? mixHex(tokens.surfaceRaised, tokens.surface, 0.45) : mixHex(tokens.background, tokens.surface, 0.55);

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
    "--eh-border": hexToRgba(tokens.text, dark ? 0.11 : 0.105),
    "--eh-border-subtle": hexToRgba(tokens.text, dark ? 0.065 : 0.065),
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
    "--eh-bubble-mine-edge": hexToRgba(tokens.text, dark ? 0.09 : 0.075),
    "--eh-on-bubble-mine": onBubbleMine,
    "--eh-bubble-theirs": bubbleTheirs,
    "--eh-bubble-theirs-edge": hexToRgba(tokens.text, dark ? 0.09 : 0.08),
    "--eh-composer-bg": composerBg,
    "--eh-composer-strip-bg": composerStripBg,
    "--eh-composer-border": hexToRgba(tokens.text, dark ? 0.12 : 0.11),
    "--eh-composer-focus-border": hexToRgba(tokens.accent, dark ? 0.52 : 0.48),
    "--eh-queued": queued,
    "--eh-on-queued": onQueued,
    "--eh-focus-ring": hexToRgba(tokens.accent, dark ? 0.52 : 0.42),
    "--eh-selection": hexToRgba(tokens.accent, 0.22),
    "--eh-overlay": hexToRgba(dark ? tokens.background : tokens.text, dark ? 0.64 : 0.24),
    "--eh-glow": hexToRgba(tokens.accent, dark ? 0.64 : 0.48),
    "--eh-scrollbar-thumb": hexToRgba(tokens.faint, dark ? 0.28 : 0.24),
    "--eh-scrollbar-thumb-hover": hexToRgba(tokens.faint, dark ? 0.52 : 0.48),
    "--eh-code-bg": dark ? mixHex(tokens.background, tokens.surface, 0.45) : mixHex(tokens.surfaceRaised, tokens.surface, 0.6),
    "--eh-code-header": dark ? mixHex(tokens.surfaceRaised, tokens.surface, 0.45) : mixHex(tokens.surfaceRaised, tokens.surface, 0.4),
    "--eh-inner-highlight": dark ? "rgba(255, 248, 239, 0.045)" : "rgba(255, 255, 255, 0.78)",
    "--eh-shadow-xs": dark ? "0 1px 2px rgba(0, 0, 0, 0.28)" : "0 1px 2px rgba(29, 23, 18, 0.04)",
    "--eh-shadow-sm": dark ? "0 1px 3px rgba(0, 0, 0, 0.34)" : "0 1px 3px rgba(29, 23, 18, 0.05)",
    "--eh-shadow-md": dark ? "0 8px 24px rgba(0, 0, 0, 0.46)" : "0 8px 24px rgba(29, 23, 18, 0.09)",
    "--eh-shadow-lg": dark ? "0 18px 44px rgba(0, 0, 0, 0.62)" : "0 18px 44px rgba(29, 23, 18, 0.14)",
    "--eh-shadow-composer": dark
      ? "0 2px 8px rgba(0, 0, 0, 0.34), 0 12px 32px rgba(0, 0, 0, 0.28)"
      : "0 2px 6px rgba(29, 23, 18, 0.04), 0 10px 28px rgba(29, 23, 18, 0.06)",
    "--eh-shadow-composer-focus": dark
      ? `0 0 0 3px ${hexToRgba(tokens.accent, 0.14)}, 0 4px 16px rgba(0, 0, 0, 0.42)`
      : `0 0 0 3px ${hexToRgba(tokens.accent, 0.12)}, 0 4px 16px rgba(29, 23, 18, 0.08)`,
    "--eh-goal-1": goals[0],
    "--eh-goal-2": goals[1],
    "--eh-goal-3": goals[2],
    "--eh-goal-4": goals[3],
    "--eh-goal-5": goals[4],
    "--eh-goal-6": goals[5],
    "--eh-goal-7": goals[6],
  };
}
