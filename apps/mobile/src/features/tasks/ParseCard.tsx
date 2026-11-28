import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import type { ParsedFilter, TaskFilter } from "@/api";
import { useTaskParse, useTaskQuery } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, Icon, PickChip, Text } from "@/ui";
import { offerFilter, sourceNote, type FilterLabels } from "./filters";

/**
 * Typed words read as a filter, offered above the search's results: the chips it would make (each with its × to take
 * it off), the words that stay a text search, the words it wouldn't guess, and who read them. Known words answer at
 * once; the assistant's model's reading takes its place when it comes. Nothing applies until "Apply".
 */
export function ParseCard({
  text,
  labels,
  onApply,
  onWords,
}: {
  text: string;
  labels: FilterLabels;
  onApply: (filter: TaskFilter, parsed: ParsedFilter) => void;
  /** "Search the words": the card goes, the search stays. */
  onWords: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const quick = useTaskParse(text, true);
  const full = useTaskParse(text, false);
  const parsed = full.data ?? quick.data;
  const reading = full.isFetching && !full.data;
  // The chips taken off, by place, for this reading only.
  const [removed, setRemoved] = useState<{ of: ParsedFilter | undefined; places: Set<number> }>({ of: undefined, places: new Set() });
  const places = removed.of === parsed ? removed.places : new Set<number>();
  const offer = parsed ? offerFilter(parsed, places) : null;
  const facets = offer?.facets.length ?? 0;
  const count = useTaskQuery({ filter: offer ?? { text: "", facets: [] }, limit: 1 }, facets > 0);
  const kept = parsed?.chips.filter((_, i) => !places.has(i)) ?? [];
  if (!parsed && !reading) return null;
  if (parsed && parsed.chips.length === 0 && !reading) return null;
  const n = count.data?.total;
  return (
    <View
      accessibilityLabel="Filter from your words"
      style={{
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        padding: spacing.md,
        gap: spacing.sm,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
        <Icon name="funnel-outline" size={14} color={colors.textSecondary} />
        <Text variant="footnote" tone="secondary" weight="600" style={{ flex: 1 }}>
          Filter
        </Text>
        {reading ? <ActivityIndicator size="small" accessibilityLabel="Ember is reading your words" /> : null}
        <Icon name={parsed?.source === "model" ? "sparkles-outline" : "text-outline"} size={12} color={colors.textTertiary} />
        <Text variant="caption" tone="tertiary">
          {parsed ? sourceNote(parsed, reading) : "ember is reading"}
        </Text>
      </View>
      {parsed && parsed.chips.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
          {parsed.chips.map((chip, i) =>
            places.has(i) ? null : (
              <PickChip
                key={`${chip.facet}-${i}`}
                name={labels.facet(chip.facet)}
                label={chip.label}
                onRemove={() => setRemoved({ of: parsed, places: new Set([...places, i]) })}
                accessibilityLabel={`${labels.facet(chip.facet)}: ${chip.label}, from “${chip.from}”`}
              />
            ),
          )}
        </View>
      ) : null}
      {parsed && parsed.rest.trim() ? (
        <Line icon="text-outline">{`“${parsed.rest.trim()}” isn't a filter: it stays a search of titles and notes.`}</Line>
      ) : null}
      {(parsed?.unsure ?? []).map((word) => (
        <Line key={word} icon="help-circle-outline">{`${word} could mean more than one thing, so it stays words.`}</Line>
      ))}
      {parsed && kept.length > 0 && offer ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, paddingTop: spacing.xs }}>
          <Button label={n === undefined ? "Apply" : `Apply · ${n} ${n === 1 ? "task" : "tasks"}`} onPress={() => onApply(offer, parsed)} />
          <Button label="Search the words" variant="secondary" onPress={onWords} />
        </View>
      ) : null}
    </View>
  );
}

function Line({ icon, children }: { icon: "text-outline" | "help-circle-outline"; children: string }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: spacing.xs }}>
      <Icon name={icon} size={14} color={colors.textTertiary} />
      <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}
