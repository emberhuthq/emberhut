import type { ViewStyle } from "react-native";
import type { Theme } from "@/theme/ThemeProvider";
import type { RadiusScale } from "@/theme/tokens";

/** Derived chat bubble outer radius and corner-tail radius from the active corner style. */
export function bubbleRadii(radius: Pick<RadiusScale, "sm" | "lg">): { outer: number; tail: number } {
  return {
    outer: radius.lg + 3,
    tail: Math.max(2, Math.round(radius.sm * 0.75)),
  };
}

/** Container and surface styles for assistant responses under `open` editorial canvas vs `bubbles` framing. */
export function assistantSurfaceStyle(
  theme: Pick<Theme, "colors" | "spacing" | "radius" | "chatStyle" | "borderWidth">,
  rich: boolean,
): { container: ViewStyle; surface: ViewStyle } {
  if (theme.chatStyle === "open") {
    return {
      container: { alignSelf: "stretch", alignItems: "stretch", maxWidth: "100%", width: "100%" },
      surface: {
        backgroundColor: "transparent",
        borderColor: "transparent",
        borderWidth: 0,
        borderRadius: 0,
        paddingHorizontal: theme.spacing.xs,
        paddingVertical: theme.spacing.xs,
      },
    };
  }
  const { outer, tail } = bubbleRadii(theme.radius);
  return {
    container: rich
      ? { alignSelf: "flex-start", alignItems: "stretch", width: "88%", maxWidth: "88%" }
      : { alignSelf: "flex-start", alignItems: "flex-start", maxWidth: "88%" },
    surface: {
      alignSelf: rich ? "stretch" : "flex-start",
      backgroundColor: theme.colors.bubbleTheirs,
      borderColor: theme.colors.bubbleTheirsEdge,
      borderWidth: theme.borderWidth,
      borderRadius: outer,
      borderBottomLeftRadius: tail,
      paddingHorizontal: theme.spacing.md + 2,
      paddingVertical: theme.spacing.sm + 1,
    },
  };
}
