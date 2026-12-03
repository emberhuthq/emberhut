import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { minTap, useTheme } from "@/theme";
import { Text } from "@/ui";
import { SOCIAL_PROVIDERS, type SocialStrategy } from "./ssoFlow";

export interface SocialSignInButtonsProps {
  activeProvider: SocialStrategy | null;
  disabled: boolean;
  onSelect: (strategy: SocialStrategy) => void;
}

/** Apple, Google, and GitHub sign-in buttons ordered per Apple HIG (Apple first, equal height and width). */
export function SocialSignInButtons({ activeProvider, disabled, onSelect }: SocialSignInButtonsProps) {
  const { colors, radius, scheme, spacing } = useTheme();
  const inactive = disabled || activeProvider !== null;

  return (
    <View style={{ gap: spacing.sm }}>
      {SOCIAL_PROVIDERS.map((provider) => {
        const loading = activeProvider === provider.strategy;
        const apple = provider.strategy === "oauth_apple";
        const backgroundColor = apple ? (scheme === "dark" ? "#FFFFFF" : "#000000") : colors.surfaceRaised;
        const foregroundColor = apple ? (scheme === "dark" ? "#000000" : "#FFFFFF") : colors.text;
        const borderColor = apple ? backgroundColor : colors.outline;

        return (
          <Pressable
            key={provider.strategy}
            onPress={() => onSelect(provider.strategy)}
            disabled={inactive}
            accessibilityRole="button"
            accessibilityLabel={provider.label}
            accessibilityState={{ disabled: inactive, busy: loading }}
            style={({ pressed }) => [
              styles.button,
              {
                backgroundColor,
                borderColor,
                borderRadius: radius.md,
                paddingHorizontal: spacing.lg,
              },
              (pressed || inactive) && { opacity: inactive ? (loading ? 0.8 : 0.5) : 0.78 },
            ]}
          >
            {loading ? (
              <ActivityIndicator color={foregroundColor} />
            ) : (
              <View style={[styles.row, { gap: spacing.sm }]}>
                <ProviderMark strategy={provider.strategy} color={foregroundColor} />
                <Text variant="headline" style={{ color: foregroundColor }}>
                  {provider.label}
                </Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

function ProviderMark({ strategy, color }: { strategy: SocialStrategy; color: string }) {
  switch (strategy) {
    case "oauth_apple":
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Path
            d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"
            fill={color}
          />
        </Svg>
      );
    case "oauth_google":
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill="#4285F4"
          />
          <Path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <Path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC05"
          />
          <Path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </Svg>
      );
    case "oauth_github":
      return (
        <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.51 0-.25-.01-1.08-.01-1.96-2.92.63-3.54-1.24-3.54-1.24-.48-1.21-1.17-1.53-1.17-1.53-.95-.65.07-.64.07-.64 1.06.07 1.61 1.08 1.61 1.08.94 1.6 2.46 1.14 3.06.87.09-.68.37-1.14.67-1.4-2.33-.26-4.78-1.16-4.78-5.18 0-1.14.41-2.08 1.08-2.81-.11-.27-.47-1.33.1-2.77 0 0 .88-.28 2.89 1.07a10.04 10.04 0 0 1 5.26 0c2.01-1.35 2.89-1.07 2.89-1.07.57 1.44.21 2.5.1 2.77.67.73 1.08 1.67 1.08 2.81 0 4.03-2.46 4.91-4.8 5.17.38.32.72.97.72 1.95 0 1.41-.01 2.55-.01 2.89 0 .28.19.62.73.51C19.49 20.57 22.5 16.64 22.5 12 22.5 6.2 17.8 1.5 12 1.5z"
            fill={color}
          />
        </Svg>
      );
  }
}

const styles = StyleSheet.create({
  button: { minHeight: Math.max(minTap, 48), alignSelf: "stretch", alignItems: "center", justifyContent: "center", borderWidth: 1 },
  row: { flexDirection: "row", alignItems: "center" },
});
