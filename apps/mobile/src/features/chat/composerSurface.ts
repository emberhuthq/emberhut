import type { Palette } from "@/theme/colors";
import type { radius as tokensRadius, spacing as tokensSpacing } from "@/theme/tokens";

/** Gap between the bottom dock's top edge and the scroll-to-bottom button. */
export const SCROLL_TO_BOTTOM_GAP = 12;

export interface OpaqueDockSurfaceStyle {
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
  borderRadius: number;
  paddingHorizontal: number;
  paddingVertical: number;
}

/** Corner radius matching the floating composer field. */
export function composerFieldRadius(radius: Pick<typeof tokensRadius, "lg">): number {
  return radius.lg + 4;
}

/** True when a theme color is an opaque 6-digit hex fill (no alpha or transparency). */
export function isOpaqueHexColor(value: string | undefined): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(value ?? "");
}

/** Opaque card surface for the reply quote preview floating above the composer. */
export function replyBarSurfaceStyle(
  colors: Pick<Palette, "surfaceRaised" | "border">,
  radius: Pick<typeof tokensRadius, "lg">,
  spacing: Pick<typeof tokensSpacing, "sm" | "md">,
  borderWidth = 1,
): OpaqueDockSurfaceStyle {
  return {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderWidth,
    borderRadius: composerFieldRadius(radius),
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  };
}

/** Opaque tray surface for pending attachment thumbnails floating above the composer. */
export function uploadStripSurfaceStyle(
  colors: Pick<Palette, "surfaceRaised" | "border">,
  radius: Pick<typeof tokensRadius, "lg">,
  spacing: Pick<typeof tokensSpacing, "sm">,
  borderWidth = 1,
): OpaqueDockSurfaceStyle {
  return {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderWidth,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  };
}

/** Opaque banner surface for dictation or upload errors floating above the composer. */
export function errorBannerSurfaceStyle(
  colors: Pick<Palette, "surfaceRaised" | "danger">,
  radius: Pick<typeof tokensRadius, "md">,
  spacing: Pick<typeof tokensSpacing, "sm" | "md">,
  borderWidth = 1,
): OpaqueDockSurfaceStyle {
  return {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.danger,
    borderWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  };
}

/** Cumulative bottom inset for the message list and the scroll-to-bottom button above the dock. */
export function computeChatBottomInset({ barsBottom, dockHeight }: { barsBottom: number; dockHeight: number }): {
  bottomInset: number;
  scrollButtonBottom: number;
} {
  const safeBars = Math.max(0, barsBottom);
  const safeDock = Math.max(0, Math.ceil(dockHeight));
  const bottomInset = safeBars + safeDock;
  return {
    bottomInset,
    scrollButtonBottom: bottomInset + SCROLL_TO_BOTTOM_GAP,
  };
}
