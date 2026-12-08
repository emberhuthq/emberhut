import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "@/theme";

export interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  /** Tinted along its edge: what waits on you, a warning. */
  accent?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Card({ children, onPress, accent, style, accessibilityLabel }: CardProps) {
  const { colors, radius, spacing, contrast, scheme } = useTheme();
  const look: StyleProp<ViewStyle> = [
    {
      // r16 on the first raised step, one crisp hairline and a soft lift, so a card reads above the screen.
      backgroundColor: colors.surfaceL1,
      borderRadius: radius.lg,
      padding: spacing.lg,
      gap: spacing.sm,
      borderWidth: contrast === "high" ? 1.5 : 1,
      borderColor: accent ?? colors.borderDefault,
      shadowColor: colors.shadow,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: scheme === "dark" ? 0.35 : 0.06,
      shadowRadius: 3,
      elevation: 1,
    },
    style,
  ];
  if (!onPress) return <View style={look}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [look, pressed && { backgroundColor: colors.surfaceL2 }]}
    >
      {children}
    </Pressable>
  );
}
