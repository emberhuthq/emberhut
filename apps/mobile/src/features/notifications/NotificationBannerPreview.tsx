import { StyleSheet, View } from "react-native";
import type { RoomNotificationPrefs } from "@/api";
import { useTheme } from "@/theme";
import { Chip, Icon, Text } from "@/ui";
import { formatNotificationBannerPreview, normalizeRoomNotificationPrefs } from "./model";
import { RoomIconBadge } from "./RoomIconBadge";

export interface NotificationBannerPreviewProps {
  roomName: string;
  /** Stable key for the room's default geometry (its id). */
  roomKey?: string;
  prefs: Partial<RoomNotificationPrefs>;
}

/** Crisp live preview of how a room notification banner looks with the current title, preview, urgency, sound, and icon. */
export function NotificationBannerPreview({ roomName, roomKey, prefs }: NotificationBannerPreviewProps) {
  const { colors, radius, spacing } = useTheme();
  const normalized = normalizeRoomNotificationPrefs(prefs);
  const banner = formatNotificationBannerPreview({ roomName, prefs: normalized });

  const statusText = banner.muted
    ? "Muted — push alerts paused"
    : normalized.mode === "important"
      ? `Important only · Sound: ${banner.soundLabel}`
      : `All messages · Sound: ${banner.soundLabel}`;

  return (
    <View
      accessibilityRole="summary"
      accessibilityLabel={`Banner preview: ${banner.title}, ${banner.body}. ${statusText}`}
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.border,
          borderRadius: radius.lg,
          padding: spacing.md,
          gap: spacing.md,
          opacity: banner.muted ? 0.78 : 1,
        },
      ]}
    >
      <RoomIconBadge icon={normalized.icon} roomName={banner.title} roomKey={roomKey} size={42} muted={banner.muted} />
      <View style={styles.content}>
        <View style={styles.headerRow}>
          <Text variant="callout" weight="600" numberOfLines={1} style={styles.title}>
            {banner.title}
          </Text>
          {banner.priority === "time_sensitive" ? (
            <Chip label="Time-Sensitive" tone="warning" />
          ) : banner.priority === "passive" ? (
            <Chip label="Passive" tone="muted" />
          ) : null}
          <Text variant="caption" tone="tertiary">
            now
          </Text>
        </View>
        <Text variant="footnote" tone={banner.muted ? "tertiary" : "secondary"} numberOfLines={2}>
          {banner.body}
        </Text>
        <View style={[styles.metaRow, { gap: spacing.xs }]}>
          <Icon
            name={banner.muted ? "notifications-off-outline" : banner.sound === "silent" ? "volume-mute-outline" : "notifications-outline"}
            size={12}
            color={colors.textTertiary}
          />
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {statusText}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { flex: 1, gap: 3 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1 },
  metaRow: { flexDirection: "row", alignItems: "center", marginTop: 2 },
});
