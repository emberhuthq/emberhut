import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { RoomNotificationIcon } from "@/api";
import { api } from "@/services";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { accessibleBadgeTextColor, imageIconServerPath, isValidBadgeColor, roomBadgeFallback } from "./model";

export interface RoomIconBadgeProps {
  icon?: RoomNotificationIcon | null;
  roomName: string;
  size?: number;
  muted?: boolean;
  accentColor?: string;
}

/** Circular room avatar showing a custom glyph badge, cached/server room image, or room initial fallback. */
export function RoomIconBadge({ icon, roomName, size = 36, muted = false, accentColor }: RoomIconBadgeProps) {
  const { colors } = useTheme();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const radius = size / 2;

  if (icon?.kind === "badge") {
    const bg = isValidBadgeColor(icon.color) ? icon.color : colors.accent;
    const fg = accessibleBadgeTextColor(bg);
    const fontSize = Math.max(12, Math.round(size * 0.48));
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.circle,
          {
            width: size,
            height: size,
            borderRadius: radius,
            backgroundColor: bg,
            borderColor: colors.border,
            opacity: muted ? 0.55 : 1,
          },
        ]}
      >
        <Text
          weight="700"
          numberOfLines={1}
          style={{
            color: fg,
            fontSize,
            lineHeight: Math.round(fontSize * 1.15),
            textAlign: "center",
          }}
        >
          {icon.glyph}
        </Text>
      </View>
    );
  }

  if (icon?.kind === "image" && failedPath !== icon.path) {
    const serverPath = imageIconServerPath(icon.path);
    const source = api.files?.source?.(serverPath);
    if (source) {
      return (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.circle,
            {
              width: size,
              height: size,
              borderRadius: radius,
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              opacity: muted ? 0.55 : 1,
            },
          ]}
        >
          <Image
            source={source}
            resizeMode="cover"
            onError={() => setFailedPath(icon.path)}
            style={{ width: size, height: size, borderRadius: radius }}
          />
        </View>
      );
    }
  }

  const fallbackBg = accentColor ? `${accentColor}24` : colors.surfaceRaised;
  const fallbackBorder = accentColor ?? colors.border;
  const fallbackColor = accentColor ?? colors.textSecondary;
  const initialSize = Math.max(12, Math.round(size * 0.42));

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: fallbackBg,
          borderColor: fallbackBorder,
          opacity: muted ? 0.55 : 1,
        },
      ]}
    >
      {muted ? (
        <Icon name="notifications-off-outline" size={Math.max(14, Math.round(size * 0.46))} color={colors.textTertiary} />
      ) : (
        <Text weight="700" style={{ color: fallbackColor, fontSize: initialSize, lineHeight: Math.round(initialSize * 1.15) }}>
          {roomBadgeFallback(roomName)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
});
