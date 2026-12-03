import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import type { PresetCardModel } from "./appearanceModel";

export interface PresetCardProps {
  preset: PresetCardModel;
  scheme: "light" | "dark";
  onPress: () => void;
}

/**
 * Miniature UI window card for a theme preset: renders sidebar, header, surface card, accent pill,
 * and ink lines in the active light or dark scheme so each palette reads at a glance.
 */
export function PresetCard({ preset, scheme, onPress }: PresetCardProps) {
  const { colors, radius, spacing, borderWidth } = useTheme();
  const preview = preset[scheme];
  const windowRadius = Math.max(4, radius.sm);

  return (
    <Pressable
      testID={`preset-card-${preset.id}`}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: preset.selected }}
      accessibilityLabel={preset.isDefault ? `${preset.name}, default preset` : preset.name}
      style={({ pressed }) => [
        styles.card,
        {
          borderRadius: radius.md,
          borderColor: preset.selected ? colors.accent : colors.outline,
          borderWidth: preset.selected ? 1.5 : borderWidth,
          backgroundColor: preset.selected ? colors.accentSoft : colors.surface,
          padding: spacing.sm,
          gap: spacing.xs + 2,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View
        testID={`preset-preview-${preset.id}`}
        style={[
          styles.window,
          {
            backgroundColor: preview.background,
            borderColor: preview.border,
            borderRadius: windowRadius,
          },
        ]}
      >
        <View
          style={[
            styles.sidebar,
            {
              backgroundColor: preview.surfaceRaised,
              borderRightColor: preview.border,
            },
          ]}
        >
          <View style={[styles.navActive, { backgroundColor: preview.accent }]} />
          <View style={[styles.navLine, { backgroundColor: preview.faint, width: "65%" }]} />
          <View style={[styles.navLine, { backgroundColor: preview.faint, width: "50%" }]} />
        </View>
        <View style={styles.main}>
          <View
            style={[
              styles.header,
              {
                backgroundColor: preview.surface,
                borderBottomColor: preview.border,
              },
            ]}
          >
            <View style={[styles.headerInk, { backgroundColor: preview.text }]} />
            <View style={[styles.headerPill, { backgroundColor: preview.accent }]} />
          </View>
          <View
            style={[
              styles.surfaceCard,
              {
                backgroundColor: preview.surface,
                borderColor: preview.border,
              },
            ]}
          >
            <View style={[styles.inkPrimary, { backgroundColor: preview.text }]} />
            <View style={[styles.inkMuted, { backgroundColor: preview.muted }]} />
            <View style={styles.pillRow}>
              <View style={[styles.ctaPill, { backgroundColor: preview.accent }]}>
                <View style={[styles.ctaInk, { backgroundColor: preview.onAccent }]} />
              </View>
              <View style={[styles.softPill, { backgroundColor: preview.accentSoft }]} />
            </View>
          </View>
        </View>
      </View>

      <View style={styles.meta}>
        <View style={[styles.titleRow, { gap: spacing.xs }]}>
          <Text variant="callout" weight="600" numberOfLines={1} style={[styles.title, preset.selected && { color: colors.accent }]}>
            {preset.name}
          </Text>
          {preset.selected ? (
            <Icon name="checkmark-circle" size={16} color={colors.accent} />
          ) : preset.isDefault ? (
            <View style={[styles.defaultBadge, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
              <Text variant="caption" tone="secondary" style={styles.defaultText}>
                Default
              </Text>
            </View>
          ) : null}
        </View>
        {preset.tagline ? (
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {preset.tagline}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexBasis: "47%",
    flexGrow: 1,
    maxWidth: "50%",
  },
  window: {
    height: 68,
    borderWidth: 1,
    overflow: "hidden",
    flexDirection: "row",
  },
  sidebar: {
    width: "26%",
    borderRightWidth: 1,
    padding: 5,
    gap: 4,
  },
  navActive: {
    height: 4,
    width: "85%",
    borderRadius: 2,
  },
  navLine: {
    height: 3,
    borderRadius: 1.5,
    opacity: 0.6,
  },
  main: {
    flex: 1,
  },
  header: {
    height: 14,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
  },
  headerInk: {
    height: 3,
    width: 22,
    borderRadius: 1.5,
  },
  headerPill: {
    height: 5,
    width: 14,
    borderRadius: 999,
  },
  surfaceCard: {
    flex: 1,
    margin: 5,
    padding: 5,
    borderWidth: 1,
    borderRadius: 4,
    gap: 4,
    justifyContent: "center",
  },
  inkPrimary: {
    height: 3.5,
    width: "76%",
    borderRadius: 2,
  },
  inkMuted: {
    height: 3,
    width: "54%",
    borderRadius: 1.5,
  },
  pillRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 1,
  },
  ctaPill: {
    height: 7,
    width: 22,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaInk: {
    height: 2,
    width: 10,
    borderRadius: 1,
  },
  softPill: {
    height: 7,
    width: 14,
    borderRadius: 999,
  },
  meta: {
    gap: 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    flexShrink: 1,
  },
  defaultBadge: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  defaultText: {
    fontSize: 10,
    lineHeight: 13,
  },
});
