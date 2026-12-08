import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import type { RoomNotificationIcon } from "@/api";
import { api } from "@/services";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { accessibleBadgeTextColor, imageIconServerPath, isValidBadgeColor } from "./model";
import { RoomGeometryMark } from "./RoomGeometryMark";
import { defaultRoomGeometry, parseRoomGeometryShape, roomGeometryColor } from "./roomGeometries";

export interface RoomIconBadgeProps {
  icon?: RoomNotificationIcon | null;
  roomName: string;
  /** Stable key for the room's default geometry (its id); falls back to the room name. */
  roomKey?: string;
  size?: number;
  muted?: boolean;
}

/**
 * Room avatar: a custom glyph badge, a cached/server room image, a filled colourful geometric emblem (custom or the
 * room's deterministic default, always in a palette hue), or a muted bell for a muted room without a custom icon.
 */
export function RoomIconBadge({ icon, roomName, roomKey, size = 36, muted = false }: RoomIconBadgeProps) {
  const { colors, scheme } = useTheme();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const radius = size / 2;
  const geometryKey = roomKey ?? roomName;
  const defaultShape = defaultRoomGeometry(geometryKey);

  if (icon?.kind === "geometry") {
    const shape = parseRoomGeometryShape(icon.shape) ?? defaultShape;
    const ink = roomGeometryColor(icon.color, geometryKey, scheme);
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.bare, { width: size, height: size }]}
      >
        <RoomGeometryMark shape={shape} size={Math.round(size * 0.86)} color={ink} muted={muted} />
      </View>
    );
  }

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
          weight="600"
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

  if (muted) {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.circle,
          { width: size, height: size, borderRadius: radius, backgroundColor: colors.surfaceRaised, borderColor: colors.border },
        ]}
      >
        <Icon name="notifications-off-outline" size={Math.max(14, Math.round(size * 0.46))} color={colors.textTertiary} />
      </View>
    );
  }

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.bare, { width: size, height: size }]}>
      <RoomGeometryMark shape={defaultShape} size={Math.round(size * 0.86)} color={roomGeometryColor(null, geometryKey, scheme)} />
    </View>
  );
}

const styles = StyleSheet.create({
  bare: { alignItems: "center", justifyContent: "center" },
  circle: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
});
