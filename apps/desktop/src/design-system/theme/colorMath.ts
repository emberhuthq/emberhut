const HEX_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

/** Validates and expands `#RGB` or `#RRGGBB` to uppercase `#RRGGBB`; returns `null` if invalid. */
export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  const match = HEX_RE.exec(trimmed);
  if (!match) return null;
  const digits = match[1]!;
  if (digits.length === 3) {
    return `#${digits
      .split("")
      .map((ch) => `${ch}${ch}`)
      .join("")
      .toUpperCase()}`;
  }
  return `#${digits.toUpperCase()}`;
}

function rgbChannels(hex: string): [number, number, number] {
  const norm = normalizeHex(hex) ?? "#808080";
  return [parseInt(norm.slice(1, 3), 16), parseInt(norm.slice(3, 5), 16), parseInt(norm.slice(5, 7), 16)];
}

/** WCAG 2.1 relative luminance in `[0, 1]`. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = rgbChannels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
}

/** APCA screen luminance (Y) for one sRGB colour: a simple 2.4 power curve, no linear toe. */
function apcaLuminance(hex: string): number {
  const [r, g, b] = rgbChannels(hex).map((c) => (c / 255) ** 2.4);
  return 0.2126729 * r! + 0.7151522 * g! + 0.072175 * b!;
}

/**
 * APCA (W3 0.0.98G-4g) lightness contrast of text on a ground, as a signed Lc: positive for dark text on a light
 * ground, negative for light text on a dark ground. |Lc| 90 is fluent body text, 60 the floor for body text, 45 for
 * large text, 30 for spot text; near 108 on pure black, light text starts to halate.
 */
export function apcaContrast(fgHex: string, bgHex: string): number {
  const clamp = (y: number) => (y < 0.022 ? y + (0.022 - y) ** 1.414 : y);
  const txt = clamp(apcaLuminance(fgHex));
  const bg = clamp(apcaLuminance(bgHex));
  if (Math.abs(bg - txt) < 0.0005) return 0;
  if (bg > txt) {
    const sapc = (bg ** 0.56 - txt ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (bg ** 0.65 - txt ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

/** OKLCH (OKLab) perceptual lightness in `[0, 1]`: equal steps of it look like equal steps of light. */
export function oklchLightness(hex: string): number {
  const [r, g, b] = rgbChannels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r! + 0.5363325363 * g! + 0.0514459929 * b!);
  const m = Math.cbrt(0.2119034982 * r! + 0.6806995451 * g! + 0.1073969566 * b!);
  const s = Math.cbrt(0.0883024619 * r! + 0.2817188376 * g! + 0.6299787005 * b!);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720453 * s;
}

/** WCAG 2.1 contrast ratio in `[1, 21]`. */
export function contrastRatio(a: string, b: string): number {
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

/** Linearly mixes `share` (`0..1`) of color `a` into color `b`. */
export function mixHex(a: string, b: string, share: number): string {
  const clamped = Math.max(0, Math.min(1, share));
  const ca = rgbChannels(a);
  const cb = rgbChannels(b);
  return `#${[0, 1, 2]
    .map((i) => Math.round(ca[i]! * clamped + cb[i]! * (1 - clamped)))
    .map((c) => c.toString(16).toUpperCase().padStart(2, "0"))
    .join("")}`;
}

/** Formats `#RRGGBB` with alpha `[0..1]` as `rgba(...)`. */
export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = rgbChannels(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(3))})`;
}

const DARK_INK = "#0B0D10";
const WHITE_INK = "#FFFFFF";

/** Picks white or near-black ink for highest readability over `fill`. */
export function readableOn(fill: string): string {
  return contrastRatio(WHITE_INK, fill) >= contrastRatio(DARK_INK, fill) ? WHITE_INK : DARK_INK;
}

/** Minimum contrast ratio between assistant message bubble and surface/background in dark mode. */
export const THEIRS_MIN_CONTRAST = 1.18;

/**
 * Computes assistant message bubble background.
 * Light mode uses `surfaceRaised` or `surface` against `background`; dark mode lifts `surfaceRaised`
 * toward `text` until it stands at least `THEIRS_MIN_CONTRAST` from `surface`.
 */
export function theirsBubbleFill(
  tokens: { surface: string; surfaceRaised: string; text: string; background: string },
  dark: boolean,
): string {
  if (!dark) return tokens.surface;
  let fill = tokens.surfaceRaised;
  for (let share = 0.01; share <= 0.5; share += 0.01) {
    if (contrastRatio(fill, tokens.surface) >= THEIRS_MIN_CONTRAST && contrastRatio(fill, tokens.background) >= 1.25) {
      break;
    }
    fill = mixHex(tokens.text, tokens.surfaceRaised, share);
  }
  return fill;
}

/** Derives a subtle soft background and AA-readable (`>= 4.5:1`) foreground from an arbitrary hue. */
export function tintedPillColors(ink: string, ground: string): { fill: string; text: string } {
  const fill = mixHex(ink, ground, 0.14);
  const toward = relativeLuminance(fill) > 0.18 ? "#000000" : "#FFFFFF";
  let text = normalizeHex(ink) ?? "#808080";
  for (let share = 0; share <= 1; share += 0.05) {
    if (contrastRatio(text, fill) >= 4.5) break;
    text = mixHex(toward, ink, share);
  }
  return { fill, text };
}

/** Boosts `border`, `muted`, and `faint` token contrast toward `text`, matching `opensecond-core`'s high-contrast derivation. */
export function applyHighContrastTokens<T extends { text: string; border: string; muted: string; faint: string }>(tokens: T): T {
  return {
    ...tokens,
    border: mixHex(tokens.text, tokens.border, 0.42),
    muted: mixHex(tokens.text, tokens.muted, 0.45),
    faint: mixHex(tokens.text, tokens.faint, 0.35),
  };
}
