import { Pressable, StyleSheet, View } from "react-native";
import { minTap, useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import type { ModelRow } from "./model";

/** A model picker's lines: each model, the one in use checked; one that can't answer now dimmed, with why under it. */
export function ModelRows({ rows, onChoose, busy = false }: { rows: ModelRow[]; onChoose: (row: ModelRow) => void; busy?: boolean }) {
  const { colors, spacing } = useTheme();
  return (
    <>
      {rows.map((row, i) => (
        <View key={row.key}>
          {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: spacing.lg }} />}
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
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: minTap + 4, flexDirection: "row", alignItems: "center" },
  text: { flex: 1, gap: 2 },
});
