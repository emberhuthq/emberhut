import { Pressable, StyleSheet, View } from "react-native";
import { shortEmberName } from "@/features/ember/name";
import { needsLineText, needsPartsText, type NeedsSummary } from "@/features/needsYou/model";
import { minTap, useTheme } from "@/theme";
import { Chip, Icon, Text, type IconName } from "@/ui";
import { type TaskLocus, type TaskLocusCounts } from "./locus";

export interface LocusBarProps {
  locus: TaskLocus;
  agentName: string;
  counts: TaskLocusCounts;
  onChange: (locus: TaskLocus) => void;
}

/**
 * Three-way Locus of Control switcher for the Tasks tab: All open tasks, My Tasks (owned by you), and With <AgentName>
 * (owned by the assistant), keeping tabular live counts visible at a glance.
 */
export function LocusBar({ locus, agentName, counts, onChange }: LocusBarProps) {
  const { colors, radius, spacing } = useTheme();
  const shortAgent = shortEmberName(agentName, 12);
  const items: readonly { value: TaskLocus; label: string; count: number; icon?: IconName; tint?: string }[] = [
    { value: "all", label: "All", count: counts.all },
    { value: "mine", label: "My Tasks", count: counts.mine, icon: "person-outline", tint: colors.accent },
    { value: "agent", label: `With ${shortAgent}`, count: counts.agent, icon: "flame-outline", tint: colors.running },
  ];
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel="Task owner filter"
      style={[
        styles.bar,
        {
          backgroundColor: colors.insetBg,
          borderWidth: 1,
          borderColor: colors.borderDefault,
          borderRadius: radius.md,
          padding: 3,
          gap: 3,
        },
      ]}
    >
      {items.map((item) => {
        const selected = item.value === locus;
        const iconColor = selected ? (item.tint ?? colors.text) : colors.textSecondary;
        return (
          <Pressable
            key={item.value}
            testID={`locus-tab-${item.value}`}
            onPress={() => onChange(item.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`${item.label}, ${item.count}`}
            style={({ pressed }) => [
              styles.segment,
              {
                minHeight: minTap - 4,
                borderRadius: radius.sm,
                paddingHorizontal: spacing.sm,
                gap: spacing.xs,
                borderWidth: 1,
                borderColor: selected ? colors.raisedEdge : "transparent",
                backgroundColor: selected ? colors.raised : "transparent",
                opacity: pressed ? 0.78 : 1,
              },
            ]}
          >
            {item.icon ? <Icon name={item.icon} size={14} color={iconColor} weight={selected ? "duotone" : "regular"} /> : null}
            <Text
              variant="footnote"
              weight={selected ? "600" : "500"}
              tone={selected ? "primary" : "secondary"}
              numberOfLines={1}
              style={styles.label}
            >
              {item.label}
            </Text>
            <Text
              variant="caption"
              weight={selected ? "600" : "500"}
              style={[styles.count, { color: selected ? colors.text : colors.textTertiary }]}
            >
              {item.count}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Prominent calm summary card bridging Tasks directly into the Needs you tab. */
export function NeedsSummaryRow({ needs, onPress }: { needs: NeedsSummary; onPress: () => void }) {
  const { colors, radius, spacing } = useTheme();
  const title = needsLineText(needs);
  if (!title) return null;
  const subtitle = needsPartsText(needs);
  return (
    <Pressable
      testID="tasks-needs-summary"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}${subtitle ? `, ${subtitle}` : ""}`}
      accessibilityHint="Opens Needs you"
      style={({ pressed }) => [
        styles.summary,
        {
          backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: `${colors.needsYou}44`,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          gap: spacing.md,
        },
      ]}
    >
      <Icon name="hand-left" size={20} color={colors.needsYou} weight="duotone" />
      <View style={styles.summaryText}>
        <Text weight="600" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="footnote" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {needs.total > 0 ? <Chip label={String(needs.total)} tone="needsYou" strong /> : null}
      <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

/** Compact live-status header shown when the user narrows Tasks to "With <AgentName>". */
export function AgentStatusBanner({
  agentName,
  openCount,
  runningCount,
  needsCount,
  onOpenNeeds,
}: {
  agentName: string;
  openCount: number;
  runningCount: number;
  needsCount: number;
  onOpenNeeds: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const statusText =
    runningCount > 0
      ? `${runningCount} running · ${openCount} open`
      : openCount > 0
        ? `${openCount} open · standby`
        : "No active agent tasks";
  return (
    <View
      testID="agent-status-banner"
      style={[
        styles.banner,
        {
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.border,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          gap: spacing.sm,
        },
      ]}
    >
      <Icon name="flame-outline" size={18} color={runningCount > 0 ? colors.running : colors.textSecondary} weight="duotone" />
      <View style={styles.summaryText}>
        <Text variant="callout" weight="600" numberOfLines={1}>
          With {agentName}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {statusText}
        </Text>
      </View>
      {needsCount > 0 ? (
        <Pressable onPress={onOpenNeeds} accessibilityRole="button" accessibilityLabel={`Open ${needsCount} asks in Needs you`} hitSlop={6}>
          <Chip label={`${needsCount} needs you`} tone="needsYou" />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center" },
  segment: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  label: { flexShrink: 1 },
  count: { fontVariant: ["tabular-nums"] },
  summary: { minHeight: minTap, flexDirection: "row", alignItems: "center" },
  summaryText: { flex: 1, gap: 2 },
  banner: { flexDirection: "row", alignItems: "center" },
});
