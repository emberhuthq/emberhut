import { ROOM_ICON_PALETTE } from "./brandColors.ts";
import { GOAL_COLORS } from "./builtIn.ts";
import { hexToRgba, mixHex, readableOn, theirsBubbleFill, tintedPillColors } from "./colorMath.ts";
import { QUIET_PALETTES, quietThemeFor, type QuietPalette } from "./quietThemes.ts";
import type { ChatStyle, ContrastMode, Density, FontFamily, Radius, ThemeTokens } from "./types.ts";

export type ColorScheme = "light" | "dark";

export type CssTokenMap = Record<`--eh-${string}`, string>;

export interface AppearanceCssOptions {
  density?: Density;
  radius?: Radius;
  font?: FontFamily;
  contrast?: ContrastMode;
  chatStyle?: ChatStyle;
  /** The active preset id: a quiet preset swaps in its full monochrome palette. */
  preset?: string;
}

/**
 * Shape scale. `balanced` is the house contract: r6 small chips and buttons, r9 fields, menu
 * items and default buttons, r12 cards, menus, dialogs and toasts, r8 list rows, r18 user
 * bubble, r20 composer and question card.
 */
const RADIUS_SCALE: Record<Radius, { sm: string; md: string; lg: string; bubble: string; composer: string; row: string }> = {
  sharp: { sm: "4px", md: "6px", lg: "8px", bubble: "10px", composer: "12px", row: "6px" },
  balanced: { sm: "6px", md: "9px", lg: "12px", bubble: "18px", composer: "20px", row: "8px" },
  rounded: { sm: "10px", md: "14px", lg: "20px", bubble: "24px", composer: "32px", row: "12px" },
};

const DENSITY_SCALE: Record<
  Density,
  { fontSize: string; lineHeight: string; smH: string; mdH: string; lgH: string; cardPad: string; msgGap: string }
> = {
  compact: { fontSize: "13px", lineHeight: "1.42", smH: "26px", mdH: "30px", lgH: "34px", cardPad: "11px", msgGap: "4px" },
  comfortable: { fontSize: "14px", lineHeight: "1.5", smH: "28px", mdH: "32px", lgH: "36px", cardPad: "14px", msgGap: "8px" },
  spacious: { fontSize: "14px", lineHeight: "1.6", smH: "32px", mdH: "36px", lgH: "40px", cardPad: "18px", msgGap: "12px" },
};

const FONT_FAMILIES: Record<FontFamily, string> = {
  sans: '"Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif',
  geometric: '"Plus Jakarta Sans", "Avenir Next", "Avenir", "Century Gothic", "Inter", system-ui, sans-serif',
  editorial: '"Newsreader", "Iowan Old Style", "Charter", "Georgia", "Times New Roman", serif',
  mono: '"JetBrains Mono", "SF Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

const LEGACY_AGENT_HUES = {
  light: ["#D45494", "#E88C30", "#3B9B7B", "#9061D1", "#E45E44", "#2B95CA"],
  dark: ["#E87DB3", "#F0A44C", "#53C69F", "#AB85E0", "#ED765E", "#52B1E0"],
} as const;

/** Builds the quiet ladder/status/brand tokens for an earlier accent preset from its 14 colours. */
function derivedPalette(tokens: ThemeTokens, dark: boolean): QuietPalette {
  const successPill = tintedPillColors(tokens.success, tokens.surface);
  const warnPill = tintedPillColors(tokens.warn, tokens.surface);
  const dangerPill = tintedPillColors(tokens.danger, tokens.surface);
  const infoPill = tintedPillColors(tokens.info, tokens.surface);
  const hues = dark ? LEGACY_AGENT_HUES.dark : LEGACY_AGENT_HUES.light;
  return {
    bgPrimary: tokens.background,
    bgSecondary: tokens.background,
    bgTertiary: tokens.surfaceRaised,
    bgScrim: hexToRgba(dark ? tokens.background : tokens.text, dark ? 0.72 : 0.4),
    surfaceL1: tokens.surface,
    surfaceL2: dark ? tokens.surfaceRaised : tokens.surface,
    surfaceL3: dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.06) : tokens.surfaceRaised,
    surfaceL4: mixHex(tokens.text, tokens.surfaceRaised, dark ? 0.12 : 0.05),
    borderLight: hexToRgba(tokens.text, 0.06),
    borderDefault: hexToRgba(tokens.text, dark ? 0.11 : 0.1),
    borderHeavy: hexToRgba(tokens.text, dark ? 0.2 : 0.25),
    textPrimary: tokens.text,
    textSecondary: tokens.muted,
    textTertiary: tokens.faint,
    brand: tokens.accent,
    brandHover: mixHex(tokens.text, tokens.accent, 0.12),
    brandFg: tokens.onAccent,
    brandAccent: tokens.accent,
    brandAccentBg: tokens.accentSoft,
    focal: tokens.accent,
    focalSoft: tokens.accentSoft,
    focalText: tokens.text,
    cta: tokens.accent,
    ctaHover: mixHex(tokens.text, tokens.accent, 0.12),
    ctaFg: tokens.onAccent,
    controlRest: tokens.surface,
    controlFill: dark ? tokens.surfaceRaised : hexToRgba(tokens.text, 0.04),
    controlFillHover: dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.06) : hexToRgba(tokens.text, 0.06),
    controlActive: dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.12) : tokens.surface,
    controlEdge: hexToRgba(tokens.text, dark ? 0.2 : 0.25),
    controlOff: hexToRgba(tokens.faint, dark ? 0.42 : 0.35),
    navHover: hexToRgba(tokens.text, dark ? 0.06 : 0.045),
    popoverBg: dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.04) : tokens.surface,
    toastBg: dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.04) : tokens.surface,
    inputBg: tokens.surface,
    statusSuccess: tokens.success,
    statusWarning: tokens.warn,
    statusError: tokens.danger,
    statusInfo: tokens.info,
    statusSuccessBg: successPill.fill,
    statusWarningBg: warnPill.fill,
    statusErrorBg: dangerPill.fill,
    statusInfoBg: infoPill.fill,
    statusSuccessText: successPill.text,
    statusWarningText: warnPill.text,
    statusErrorText: dangerPill.text,
    statusInfoText: infoPill.text,
    agentHues: hues,
    desktopChrome: tokens.background,
    desktopSidebar: tokens.background,
    desktopContent: tokens.surface,
    desktopRaised: tokens.surface,
    desktopRaisedHigh: tokens.surfaceRaised,
    paneRail: tokens.background,
    insetBg: tokens.background,
    selectedBg: tokens.accentSoft,
    selectedBorder: hexToRgba(tokens.accent, 0.5),
  };
}

/** The quiet design-system tokens (ladder, hairlines, brand trio, status, hues, desktop ladder). */
function quietVars(p: QuietPalette): CssTokenMap {
  return {
    "--eh-bg-primary": p.bgPrimary,
    "--eh-bg-secondary": p.bgSecondary,
    "--eh-bg-tertiary": p.bgTertiary,
    "--eh-scrim": p.bgScrim,
    "--eh-surface-l1": p.surfaceL1,
    "--eh-surface-l2": p.surfaceL2,
    "--eh-surface-l3": p.surfaceL3,
    "--eh-surface-l4": p.surfaceL4,
    "--eh-border-light": p.borderLight,
    "--eh-border-default": p.borderDefault,
    "--eh-border-heavy": p.borderHeavy,
    "--eh-text-primary": p.textPrimary,
    "--eh-text-secondary": p.textSecondary,
    "--eh-text-tertiary": p.textTertiary,
    "--eh-brand": p.brand,
    "--eh-brand-hover": p.brandHover,
    "--eh-brand-fg": p.brandFg,
    "--eh-brand-accent": p.brandAccent,
    "--eh-brand-accent-bg": p.brandAccentBg,
    "--eh-focal": p.focal,
    "--eh-focal-soft": p.focalSoft,
    "--eh-focal-text": p.focalText,
    "--eh-cta": p.cta,
    "--eh-cta-hover": p.ctaHover,
    "--eh-cta-fg": p.ctaFg,
    "--eh-control-rest": p.controlRest,
    "--eh-control-fill": p.controlFill,
    "--eh-control-fill-hover": p.controlFillHover,
    "--eh-control-active": p.controlActive,
    "--eh-control-edge": p.controlEdge,
    "--eh-control-off": p.controlOff,
    "--eh-nav-hover": p.navHover,
    "--eh-popover-bg": p.popoverBg,
    "--eh-toast-bg": p.toastBg,
    "--eh-input-bg": p.inputBg,
    "--eh-status-success": p.statusSuccess,
    "--eh-status-warning": p.statusWarning,
    "--eh-status-error": p.statusError,
    "--eh-status-info": p.statusInfo,
    "--eh-status-success-bg": p.statusSuccessBg,
    "--eh-status-warning-bg": p.statusWarningBg,
    "--eh-status-error-bg": p.statusErrorBg,
    "--eh-status-info-bg": p.statusInfoBg,
    "--eh-status-success-text": p.statusSuccessText,
    "--eh-status-warning-text": p.statusWarningText,
    "--eh-status-error-text": p.statusErrorText,
    "--eh-status-info-text": p.statusInfoText,
    "--eh-agent-hue-1": p.agentHues[0],
    "--eh-agent-hue-2": p.agentHues[1],
    "--eh-agent-hue-3": p.agentHues[2],
    "--eh-agent-hue-4": p.agentHues[3],
    "--eh-agent-hue-5": p.agentHues[4],
    "--eh-agent-hue-6": p.agentHues[5],
    "--eh-desktop-chrome": p.desktopChrome,
    "--eh-desktop-sidebar": p.desktopSidebar,
    "--eh-desktop-content": p.desktopContent,
    "--eh-desktop-raised": p.desktopRaised,
    "--eh-desktop-raised-high": p.desktopRaisedHigh,
    "--eh-pane-rail": p.paneRail,
    "--eh-inset-bg": p.insetBg,
    "--eh-selected-bg": p.selectedBg,
    "--eh-selected-border": p.selectedBorder,
    "--eh-selected-bar": p.focal,
  };
}

/**
 * For a quiet theme, the earlier `--eh-*` names follow its palette too, so every screen goes
 * monochrome: neutral focus and selection, alpha hairlines, flat (shadowless) resting chrome.
 */
function quietOverrides(p: QuietPalette, highContrast: boolean, dark: boolean): CssTokenMap {
  return {
    "--eh-bg": p.bgPrimary,
    // The inset panel and every page ground paint the content step, so the sidebar and chrome sit apart from it.
    "--eh-surface": p.desktopContent,
    "--eh-surface-raised": p.bgTertiary,
    "--eh-surface-popover": p.popoverBg,
    "--eh-sidebar-bg": p.desktopSidebar,
    // The earlier ink names follow the quiet three tiers (high contrast lifts tertiary to secondary).
    "--eh-text": p.textPrimary,
    "--eh-text-muted": p.textSecondary,
    "--eh-text-faint": highContrast ? p.textSecondary : p.textTertiary,
    "--eh-on-bubble-mine": p.textPrimary,
    // The earlier accent names stay neutral slate in a quiet theme: only the focal tokens carry hue.
    "--eh-accent": p.textPrimary,
    "--eh-on-accent": p.brandFg,
    "--eh-selection": p.borderHeavy,
    "--eh-border": highContrast ? p.borderHeavy : p.borderDefault,
    "--eh-border-subtle": highContrast ? p.borderDefault : p.borderLight,
    "--eh-outline": p.borderHeavy,
    "--eh-accent-soft": p.brandAccentBg,
    "--eh-hover": p.navHover,
    "--eh-pressed": p.controlFillHover,
    "--eh-track": p.controlFill,
    "--eh-raised": p.controlActive,
    "--eh-raised-edge": p.borderDefault,
    "--eh-switch-track": p.controlOff,
    "--eh-success-soft": p.statusSuccessBg,
    "--eh-success-text": p.statusSuccessText,
    "--eh-warn-soft": p.statusWarningBg,
    "--eh-warn-text": p.statusWarningText,
    "--eh-danger-soft": p.statusErrorBg,
    "--eh-danger-text": p.statusErrorText,
    "--eh-info-soft": p.statusInfoBg,
    "--eh-info-text": p.statusInfoText,
    "--eh-bubble-mine": p.surfaceL3,
    "--eh-bubble-mine-edge": p.borderLight,
    "--eh-composer-bg": p.surfaceL2,
    "--eh-composer-border": p.borderHeavy,
    "--eh-composer-focus-border": p.borderHeavy,
    "--eh-focus-ring": p.focal,
    "--eh-glow": "transparent",
    "--eh-overlay": p.bgScrim,
    // Four elevation planes: borderless wells (0), cards with a top highlight and a soft lift (1), the floating
    // composer and inline asks (2), and overlays with the deepest ambient lift (3). Fields sit recessed.
    // Light keeps its lifts whisper-soft and warm so the stone paper never looks grey.
    "--eh-inner-highlight": dark ? "rgba(255, 255, 255, 0.05)" : "rgba(255, 255, 255, 0.7)",
    "--eh-shadow-xs": dark ? "0 1px 2px rgba(0, 0, 0, 0.35)" : "0 1px 2px rgba(60, 48, 30, 0.05)",
    "--eh-shadow-sm": dark ? "0 1px 3px rgba(0, 0, 0, 0.4)" : "0 1px 3px rgba(60, 48, 30, 0.06)",
    "--eh-shadow-md": dark
      ? "0 8px 24px -6px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.3)"
      : "0 8px 24px -10px rgba(60, 48, 30, 0.12), 0 2px 6px rgba(60, 48, 30, 0.04)",
    "--eh-shadow-lg": dark
      ? "0 24px 56px -12px rgba(0, 0, 0, 0.72), 0 6px 16px rgba(0, 0, 0, 0.4)"
      : "0 24px 56px -16px rgba(60, 48, 30, 0.2), 0 6px 16px rgba(60, 48, 30, 0.07)",
    "--eh-shadow-inset": dark ? "inset 0 1px 2px rgba(0, 0, 0, 0.35)" : "inset 0 1px 2px rgba(60, 48, 30, 0.06)",
    // Recessed wells, inputs and code sit below the canvas in Light and on the first raised step in the dark.
    "--eh-surface-subtle": p.insetBg,
    "--eh-code-bg": dark ? p.surfaceL1 : p.inputBg,
    "--eh-code-header": dark ? p.surfaceL2 : p.bgSecondary,
    "--eh-shadow-composer": `0 0 0 1px ${p.borderHeavy}, inset 0 1px 0 ${dark ? "rgba(255, 255, 255, 0.05)" : "rgba(255, 255, 255, 0.9)"}`,
    "--eh-shadow-composer-focus": "none",
    "--eh-card-bg": p.desktopRaised,
    // Light's quote chip inside your bubble is warm card paper, never peak white.
    ...(dark ? {} : { "--eh-quote-bubble-bg": p.desktopRaised }),
  };
}

/** Maps server `ThemeTokens` + active appearance options into semantic `--eh-*` CSS custom properties. */
export function tokensToCssVars(tokens: ThemeTokens, scheme: ColorScheme, options?: AppearanceCssOptions): CssTokenMap {
  const dark = scheme === "dark";
  const density = options?.density ?? "comfortable";
  const radius = options?.radius ?? "balanced";
  const font = options?.font ?? "sans";
  const contrast = options?.contrast ?? "standard";
  const highContrast = contrast === "high";

  const radiusTokens = RADIUS_SCALE[radius];
  const densityTokens = DENSITY_SCALE[density];
  const fontUi = FONT_FAMILIES[font];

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
  const raisedEdge = dark ? hexToRgba(tokens.text, highContrast ? 0.28 : 0.14) : hexToRgba(tokens.text, highContrast ? 0.26 : 0.12);
  const outline = dark ? hexToRgba(tokens.text, highContrast ? 0.38 : 0.17) : hexToRgba(tokens.text, highContrast ? 0.34 : 0.16);

  const composerBg = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.03) : mixHex("#FFFFFF", tokens.surface, 0.92);
  const composerStripBg = dark ? mixHex(tokens.surfaceRaised, tokens.surface, 0.45) : mixHex(tokens.background, tokens.surface, 0.55);

  const popoverGround = dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.04) : tokens.surface;
  const successPill = tintedPillColors(tokens.success, tokens.surface);
  const warnPill = tintedPillColors(tokens.warn, tokens.surface);
  const dangerPill = tintedPillColors(tokens.danger, tokens.surface);
  const infoPill = tintedPillColors(tokens.info, tokens.surface);

  const goals = dark ? GOAL_COLORS.dark : GOAL_COLORS.light;
  const quietId = quietThemeFor(options?.preset ?? "", scheme);
  const palette = quietId ? QUIET_PALETTES[quietId] : derivedPalette(tokens, dark);

  const base: CssTokenMap = {
    "--eh-bg": tokens.background,
    "--eh-surface": tokens.surface,
    "--eh-surface-raised": tokens.surfaceRaised,
    "--eh-surface-popover": popoverGround,
    "--eh-sidebar-bg": tokens.background,
    "--eh-border": highContrast ? tokens.border : hexToRgba(tokens.text, dark ? 0.11 : 0.105),
    "--eh-border-subtle": hexToRgba(tokens.text, highContrast ? (dark ? 0.24 : 0.22) : dark ? 0.065 : 0.065),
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
    "--eh-bubble-mine-edge": hexToRgba(tokens.text, highContrast ? (dark ? 0.26 : 0.22) : dark ? 0.09 : 0.075),
    "--eh-on-bubble-mine": onBubbleMine,
    "--eh-bubble-theirs": bubbleTheirs,
    "--eh-bubble-theirs-edge": hexToRgba(tokens.text, highContrast ? (dark ? 0.26 : 0.22) : dark ? 0.09 : 0.08),
    "--eh-composer-bg": composerBg,
    "--eh-composer-strip-bg": composerStripBg,
    "--eh-composer-border": highContrast ? tokens.border : hexToRgba(tokens.text, dark ? 0.12 : 0.11),
    "--eh-composer-focus-border": hexToRgba(tokens.accent, dark ? 0.52 : 0.48),
    "--eh-quote-card-bg": dark ? mixHex(tokens.background, tokens.surface, 0.55) : mixHex(tokens.surfaceRaised, tokens.surface, 0.45),
    "--eh-quote-bubble-bg": dark ? mixHex(tokens.background, tokens.surface, 0.55) : tokens.surface,
    "--eh-quote-surface-bg": dark ? tokens.surfaceRaised : mixHex(tokens.surfaceRaised, tokens.surface, 0.45),
    "--eh-quote-pill-bg": dark ? mixHex(tokens.text, tokens.surfaceRaised, 0.06) : mixHex(tokens.text, tokens.surfaceRaised, 0.03),
    "--eh-quote-bar": hexToRgba(tokens.text, highContrast ? 0.42 : dark ? 0.24 : 0.22),
    "--eh-queued": queued,
    "--eh-on-queued": onQueued,
    "--eh-focus-ring": hexToRgba(tokens.accent, dark ? 0.52 : 0.42),
    "--eh-selection": hexToRgba(tokens.accent, 0.22),
    "--eh-overlay": hexToRgba(dark ? tokens.background : tokens.text, dark ? 0.64 : 0.24),
    "--eh-glow": hexToRgba(tokens.accent, dark ? 0.64 : 0.48),
    "--eh-scrollbar-thumb": hexToRgba(tokens.faint, dark ? 0.28 : 0.24),
    "--eh-scrollbar-thumb-hover": hexToRgba(tokens.faint, dark ? 0.52 : 0.48),
    "--eh-surface-subtle": mixHex(tokens.surfaceRaised, tokens.surface, 0.5),
    "--eh-code-bg": dark ? mixHex(tokens.background, tokens.surface, 0.45) : mixHex(tokens.surfaceRaised, tokens.surface, 0.6),
    "--eh-code-header": dark ? mixHex(tokens.surfaceRaised, tokens.surface, 0.45) : mixHex(tokens.surfaceRaised, tokens.surface, 0.4),
    "--eh-inner-highlight": dark ? "rgba(255, 248, 239, 0.045)" : "rgba(255, 255, 255, 0.78)",
    "--eh-shadow-inset": dark ? "inset 0 1px 2px rgba(0, 0, 0, 0.3)" : "inset 0 1px 2px rgba(29, 23, 18, 0.05)",
    "--eh-card-bg": tokens.surface,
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
    "--eh-radius-sm": radiusTokens.sm,
    "--eh-radius-md": radiusTokens.md,
    "--eh-radius-lg": radiusTokens.lg,
    "--eh-radius-bubble": radiusTokens.bubble,
    "--eh-radius-field": radiusTokens.md,
    "--eh-radius-card": radiusTokens.lg,
    "--eh-radius-composer": radiusTokens.composer,
    "--eh-radius-row": radiusTokens.row,
    "--eh-radius-pill": "9999px",
    "--eh-font-size-base": densityTokens.fontSize,
    "--eh-line-height-base": densityTokens.lineHeight,
    "--eh-control-h-sm": densityTokens.smH,
    "--eh-control-h-md": densityTokens.mdH,
    "--eh-control-h-lg": densityTokens.lgH,
    "--eh-card-pad": densityTokens.cardPad,
    "--eh-msg-gap": densityTokens.msgGap,
    "--eh-font-ui": fontUi,
    "--eh-goal-1": goals[0],
    "--eh-goal-2": goals[1],
    "--eh-goal-3": goals[2],
    "--eh-goal-4": goals[3],
    "--eh-goal-5": goals[4],
    "--eh-goal-6": goals[5],
    "--eh-goal-7": goals[6],
    // Room icons: the luminous shade of each hue in the dark, the deep one in light.
    ...Object.fromEntries(ROOM_ICON_PALETTE.map((c) => [`--eh-room-${c.id}`, dark ? c.bright : c.deep])),
  };

  return { ...base, ...quietVars(palette), ...(quietId ? quietOverrides(palette, highContrast, dark) : {}) };
}
