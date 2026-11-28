import { useState } from "react";
import { Pressable, View } from "react-native";
import type { TaskSort } from "@/api";
import { useTheme } from "@/theme";
import { Icon, PickChip, Text } from "@/ui";
import { pillRow, sortLabel, type FilterPill } from "./filters";

/**
 * The row under the views strip: "+ Filter", a removable pill per facet ("State: Blocked ×"), folded into
 * "3 filters ▾ · Clear" past two, and the Sort button on the right ("↓ Deadline").
 */
export function FilterBar({
  pills,
  sort,
  onFilter,
  onRemove,
  onClear,
  onSort,
}: {
  pills: readonly FilterPill[];
  sort: TaskSort | null;
  onFilter: () => void;
  onRemove: (pill: FilterPill) => void;
  onClear: () => void;
  onSort: () => void;
}) {
  const { colors, spacing } = useTheme();
  const [unfolded, setUnfolded] = useState(false);
  const row = pillRow(pills, unfolded);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing.sm }}>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm }}>
        <PickChip label="Filter" icon="add" outlined onPress={onFilter} accessibilityLabel="Filter the tasks" />
        {row.shown.map((pill) => (
          <PickChip
            key={pill.key}
            name={pill.name}
            label={pill.values}
            onPress={onFilter}
            onRemove={() => onRemove(pill)}
            accessibilityLabel={`${pill.name}: ${pill.values}. Change the filter`}
          />
        ))}
        {row.folded !== null ? (
          <PickChip
            label={`${row.folded} filters ▾`}
            onPress={() => setUnfolded(true)}
            accessibilityLabel={`${row.folded} filters. Show them`}
          />
        ) : null}
        {pills.length > 2 ? (
          <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel="Clear every filter" hitSlop={8}>
            <Text variant="footnote" tone="accent" weight="600">
              Clear
            </Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable
        onPress={onSort}
        accessibilityRole="button"
        accessibilityLabel={`Sort: ${sortLabel(sort) === "Sort" ? "the board's order" : sortLabel(sort)}`}
        hitSlop={8}
        style={{ flexDirection: "row", alignItems: "center", gap: 2, minHeight: 34 }}
      >
        <Icon name={sort && sort !== "board" ? "arrow-down" : "swap-vertical"} size={15} color={colors.textSecondary} />
        <Text variant="footnote" tone="secondary" weight="500">
          {sortLabel(sort)}
        </Text>
      </Pressable>
    </View>
  );
}
