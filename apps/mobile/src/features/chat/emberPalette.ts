const TINT_HEX: Readonly<Record<string, { core: string; glow: string }>> = {
  ember: { core: "#E85D2A", glow: "#FFB076" },
  amber: { core: "#E8922D", glow: "#FFD48A" },
  coral: { core: "#F06A5E", glow: "#FFB5A7" },
  blue: { core: "#3B82F6", glow: "#93C5FD" },
};

function isColorLiteral(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith("#") || trimmed.startsWith("rgb(") || trimmed.startsWith("rgba(") || trimmed.startsWith("hsl(");
}

/**
 * Resolves a tint token (`"ember"`, `"amber"`, `"coral"`, `"blue"`) or CSS color string into valid hex/CSS fills.
 * Prevents passing symbolic tint names directly into SVG `fill`, which renders blank on iOS.
 */
export function resolveEmberPalette(color: string | null | undefined, fallbackHex = TINT_HEX.ember!.core): { core: string; glow: string } {
  const clean = color?.trim().toLowerCase() ?? "";
  if (clean && TINT_HEX[clean]) return TINT_HEX[clean]!;
  if (color && isColorLiteral(color)) {
    return { core: color.trim(), glow: fallbackHex };
  }
  const resolvedFallback = isColorLiteral(fallbackHex) ? fallbackHex.trim() : TINT_HEX.ember!.core;
  return { core: resolvedFallback, glow: TINT_HEX.ember!.glow };
}
