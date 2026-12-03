import type { ThemeContrastMode, ThemeTokens } from "@/api";

/** What the screens paint with, mapped from one appearance of the server's theme tokens (GET /api/theme). */
export interface Palette {
  /** The screen behind everything. */
  background: string;
  /** Cards, rows, sheets. */
  surface: string;
  /** A surface on a surface: a pressed row, an input. */
  surfaceRaised: string;
  border: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  /** The theme's colour: links, selection, progress. */
  accent: string;
  /** A pale accent fill behind accent text or a selected thing. */
  accentSoft: string;
  /** Text and icons on an accent fill. */
  onAccent: string;
  /** The primary button's fill and the text on it. */
  primary: string;
  onPrimary: string;
  /** Text and icons on a status fill (done, danger, warning, working). */
  onStatus: string;
  /** An on switch's thumb, on the accent track and still seen against the dark rows. */
  switchThumb: string;
  /** What waits on you: the theme's accent. */
  needsYou: string;
  /** Work going on: a busy room, the assistant's steps, a run's chip. The theme's info. */
  working: string;
  /**
   * Running, in the task plans' views: a run going on a task, a step being worked on. The theme's warn, as on the
   * desktop; always drawn with a shape (a spinner, a ring), so it isn't colour alone.
   */
  running: string;
  /** Queued, and other quiet information. */
  info: string;
  done: string;
  warning: string;
  danger: string;
  /** Your own chat bubble and its text. */
  bubbleMine: string;
  onBubbleMine: string;
  /** The assistant's chat bubble and its edge; its words keep the theme's text and link colours. */
  bubbleTheirs: string;
  bubbleTheirsEdge: string;
  /** A segmented switch's track: set into the row in light, lifted off it in dark. */
  track: string;
  /** The chosen segment, raised off the track, and its edge. */
  raised: string;
  raisedEdge: string;
  /** The edge of a choice not chosen (a look's card): the border in light; in dark, a line lifted off the row so it shows. */
  outline: string;
}

/** How far the assistant's bubble stands from the chat's background, at least: enough to see where it ends. */
export const THEIRS_APART = 1.2;

/** In dark, the share of the text colour lifted into a row for a switch's track, its chosen segment, that segment's edge,
 * and the edge of a choice not chosen. */
const lifted = { track: 0.05, raised: 0.12, raisedEdge: 0.2, outline: 0.09 } as const;

/** Derives server-equivalent high-contrast border, muted, and faint tokens from standard tokens. */
export function applyHighContrastTokens(t: ThemeTokens): ThemeTokens {
  return {
    ...t,
    border: mix(t.text, t.border, 0.42),
    muted: mix(t.text, t.muted, 0.45),
    faint: mix(t.text, t.faint, 0.35),
  };
}

/** The palette of one appearance, optionally adapted for high-contrast controls. */
export function paletteFrom(t: ThemeTokens, scheme: "light" | "dark", contrastMode: ThemeContrastMode = "standard"): Palette {
  const dark = scheme === "dark";
  const high = contrastMode === "high";
  return {
    background: t.background,
    surface: t.surface,
    surfaceRaised: t.surfaceRaised,
    border: t.border,
    text: t.text,
    textSecondary: t.muted,
    textTertiary: t.faint,
    accent: t.accent,
    accentSoft: t.accentSoft,
    onAccent: t.onAccent,
    primary: t.accent,
    onPrimary: t.onAccent,
    // The status colours are deep in light (white reads on them) and light in dark (the background reads on them).
    onStatus: dark ? t.background : t.surface,
    switchThumb: dark ? t.text : t.surface,
    needsYou: t.accent,
    working: t.info,
    running: t.warn,
    info: t.info,
    done: t.success,
    warning: t.warn,
    danger: t.danger,
    // Light: the accent itself, as in the reference client. Dark: a bright accent fill with dark text shouts in a long chat, so
    // a calmer one, the accent sunk into the surface; at 35% the light text still reads 4.5:1 on it for any accent.
    bubbleMine: dark ? mix(t.accent, t.surface, 0.35) : t.accent,
    onBubbleMine: dark ? t.text : t.onAccent,
    bubbleTheirs: theirsFill(t, dark),
    bubbleTheirsEdge: theirsEdge(t, dark),
    track: dark ? mix(t.text, t.surface, high ? 0.09 : lifted.track) : t.surfaceRaised,
    raised: dark ? mix(t.text, t.surface, high ? 0.16 : lifted.raised) : t.surface,
    raisedEdge: high ? t.border : dark ? mix(t.text, t.surface, lifted.raisedEdge) : t.border,
    outline: high ? t.border : dark ? mix(t.text, t.surface, lifted.outline) : t.border,
  };
}

/**
 * The assistant's bubble on the chat's background. Light: the surface, a card lighter than the page, where every text
 * colour already reads 4.5:1, its edge the border. Dark: the raised surface, lifted toward the text a step at a time
 * until it stands {@link THEIRS_APART} from the background (a dark card a shade off a dark page doesn't show).
 */
export function theirsFill(t: ThemeTokens, dark: boolean): string {
  if (!dark) return t.surface;
  let fill = t.surfaceRaised;
  for (let share = 0.01; contrast(fill, t.background) < THEIRS_APART && share <= 0.5; share += 0.01) {
    fill = mix(t.text, t.surfaceRaised, share);
  }
  return fill;
}

/**
 * The assistant's bubble edge in light mode: the border itself when the surface or border already stands
 * {@link THEIRS_APART} from the background, otherwise nudged gently toward text so subtle light surfaces keep a visible edge.
 */
export function theirsEdge(t: ThemeTokens, dark: boolean): string {
  if (dark) return t.border;
  if (Math.max(contrast(t.surface, t.background), contrast(t.border, t.background)) >= THEIRS_APART) {
    return t.border;
  }
  let edge = t.border;
  for (let share = 0.01; contrast(edge, t.background) < THEIRS_APART && share <= 0.5; share += 0.01) {
    edge = mix(t.text, t.border, share);
  }
  return edge;
}

/** WCAG 2's contrast ratio of two "#RRGGBB" colours: 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The near-black text and icons take on a light fill, as on the desktop. */
export const ink = "#0B0D10";

/** White or near-black, whichever reads better on `fill`: for text on a coloured fill that isn't the accent (which has its own). */
export function readableOn(fill: string): string {
  return contrast("#FFFFFF", fill) >= contrast(ink, fill) ? "#FFFFFF" : ink;
}

function roundTiesEven(x: number): number {
  const floored = Math.floor(x);
  if (Math.abs(x - floored - 0.5) < 1e-12) return floored % 2 === 0 ? floored : floored + 1;
  return Math.round(x);
}

/** `share` of colour `a` into `b`, both "#RRGGBB", matching server round-ties-even channel mixing. */
export function mix(a: string, b: string, share: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => roundTiesEven(Math.min(255, Math.max(0, channel(a, i) * share + channel(b, i) * (1 - share)))))
    .map((c) => c.toString(16).toUpperCase().padStart(2, "0"))
    .join("")}`;
}
