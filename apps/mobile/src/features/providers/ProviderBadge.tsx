import { View } from "react-native";
import type { ProviderInstance } from "@/api";
import { useTheme } from "@/theme";
import { Text } from "@/ui";
import { badgeLook } from "./badge";

/**
 * A provider instance's badge: its initials on its accent, in black or white by contrast; neutral without an accent.
 * Decorative beside its label unless `announce` (then it says the instance's name).
 */
export function ProviderBadge({
  instance,
  size = 28,
  announce = false,
}: {
  instance: Pick<ProviderInstance, "label" | "initials" | "accent">;
  size?: number;
  announce?: boolean;
}) {
  const { colors } = useTheme();
  const look = badgeLook(instance);
  return (
    <View
      accessible={announce}
      accessibilityLabel={announce ? look.label : undefined}
      importantForAccessibility={announce ? "yes" : "no-hide-descendants"}
      accessibilityElementsHidden={!announce}
      style={{
        width: size,
        height: size,
        borderRadius: size / 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: look.fill ?? colors.surfaceRaised,
        borderWidth: look.fill ? 0 : 1,
        borderColor: colors.border,
      }}
    >
      <Text
        weight="700"
        style={{ color: look.ink ?? colors.textSecondary, fontSize: Math.round(size * 0.4), lineHeight: Math.round(size * 0.5) }}
        numberOfLines={1}
        allowFontScaling={false}
      >
        {look.initials}
      </Text>
    </View>
  );
}
