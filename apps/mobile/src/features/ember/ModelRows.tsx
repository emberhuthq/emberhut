import { Pressable, StyleSheet, View } from "react-native";
import type { ProviderInstance } from "@/api";
import { ProviderBadge } from "@/features/providers/ProviderBadge";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import type { ModelRow } from "./model";

/**
 * A model picker's lines: each model, the one in use checked; one that can't answer now dimmed, with why under it, and
 * a "Set up" button beside it when Ember can set it up (`onSetup`). `badgeFor`: the provider instance whose badge shows
 * before a row (none: no badge).
 */
export function ModelRows({
  rows,
  onChoose,
  onSetup,
  busy = false,
  badgeFor,
}: {
  rows: ModelRow[];
  onChoose: (row: ModelRow) => void;
  onSetup?: (row: ModelRow) => void;
  busy?: boolean;
  badgeFor?: (row: ModelRow) => ProviderInstance | undefined;
}) {
  const { colors, radius, spacing } = useTheme();
  return (
    <>
      {rows.map((row, i) => {
        const badge = badgeFor?.(row);
        return (
          <View key={row.key}>
            {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: spacing.lg }} />}
            <View style={[styles.line, { paddingRight: row.setup && onSetup ? spacing.lg : 0 }]}>
              <Pressable
                onPress={() => onChoose(row)}
                disabled={row.disabled || busy}
                accessibilityRole="radio"
                accessibilityState={{ checked: row.checked, disabled: row.disabled }}
                accessibilityLabel={row.detail ? `${row.label}, ${row.detail}` : row.label}
                style={({ pressed }) => [
                  styles.row,
                  {
                    gap: spacing.md,
                    paddingHorizontal: spacing.lg,
                    paddingVertical: spacing.sm,
                    backgroundColor: pressed ? colors.surfaceRaised : "transparent",
                    opacity: row.disabled ? 0.55 : 1,
                  },
                ]}
              >
                {badge ? <ProviderBadge instance={badge} size={24} /> : null}
                <View style={styles.text}>
                  <Text tone={row.checked ? "accent" : "primary"} weight={row.checked ? "600" : undefined} numberOfLines={1}>
                    {row.label}
                  </Text>
                  {row.detail ? (
                    <Text variant="footnote" tone={row.disabled ? "warning" : "secondary"} numberOfLines={2}>
                      {row.detail}
                    </Text>
                  ) : null}
                </View>
                {row.checked ? <Icon name="checkmark" size={20} color={colors.accent} /> : null}
              </Pressable>
              {row.setup && onSetup ? (
                <Pressable
                  onPress={() => onSetup(row)}
                  accessibilityRole="button"
                  accessibilityLabel={`Set up ${row.label}`}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.setup,
                    { backgroundColor: colors.accent, borderRadius: radius.pill, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text variant="footnote" weight="600" tone="onPrimary">
                    Set up
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center" },
  row: { flex: 1, minHeight: minTap + 4, flexDirection: "row", alignItems: "center" },
  text: { flex: 1, gap: 2 },
  setup: { paddingHorizontal: 12, paddingVertical: 6 },
});
