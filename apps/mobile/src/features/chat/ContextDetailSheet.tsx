import { ScrollView, StyleSheet, View } from "react-native";
import type { RoomContextUsage } from "@/api";
import { useTheme } from "@/theme";
import { Button, Chip, ListRow, ProgressBar, Section, Sheet, Text } from "@/ui";
import {
  clampContextPercent,
  contextSeverity,
  formatCompactedLabel,
  formatTokenCount,
  hasDisplayableContext,
  type ContextSeverity,
} from "./contextFormat";

export interface ContextDetailSheetProps {
  visible: boolean;
  usage: RoomContextUsage | null | undefined;
  onClose: () => void;
  onHide: () => void;
}

function severityColorFor(severity: ContextSeverity, colors: ReturnType<typeof useTheme>["colors"]): string {
  if (severity === "danger") return colors.danger;
  if (severity === "warning") return colors.warning;
  return colors.accent;
}

/** Bottom sheet displaying room context window occupancy, token breakdown, and quick hide control. */
export function ContextDetailSheet({ visible, usage, onClose, onHide }: ContextDetailSheetProps) {
  const { colors, radius, spacing } = useTheme();
  const displayable = hasDisplayableContext(usage);

  if (!displayable || !usage) {
    return (
      <Sheet visible={false} title="Conversation context" onClose={onClose} right={{ label: "Done", onPress: onClose, strong: true }}>
        <View />
      </Sheet>
    );
  }

  const pct = clampContextPercent(usage.percent);
  const severity = contextSeverity(pct);
  const accentColor = severityColorFor(severity, colors);
  const textTone = severity === "danger" ? "danger" : severity === "warning" ? "warning" : "primary";
  const compactedLabel = formatCompactedLabel(usage.compactedAt);
  const hasBreakdown =
    (usage.inputTokens ?? null) !== null || (usage.cacheReadTokens ?? null) !== null || (usage.cacheWriteTokens ?? null) !== null;
  const hasMetadata = Boolean(usage.model || compactedLabel);

  return (
    <Sheet
      visible={visible}
      title="Conversation context"
      onClose={onClose}
      right={{ label: "Done", onPress: onClose, strong: true }}
      footer={<Button label="Hide context indicator" variant="secondary" block onPress={onHide} />}
    >
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.lg }}>
        <View style={{ gap: spacing.sm }}>
          <View style={styles.heroRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="title" tone={textTone} style={styles.tabular}>
                {`${pct}%`}
              </Text>
              <Text variant="footnote" tone="secondary" style={styles.tabular}>
                {`${formatTokenCount(usage.usedTokens)} / ${formatTokenCount(usage.maxTokens)} tokens`}
              </Text>
            </View>
            {usage.estimated ? <Chip label="Estimated" tone="muted" /> : null}
          </View>
          <ProgressBar value={pct / 100} color={accentColor} label={`Context usage ${pct}%`} />
        </View>

        {pct >= 80 ? (
          <View
            style={[
              styles.notice,
              {
                backgroundColor: `${accentColor}18`,
                borderColor: `${accentColor}4D`,
                borderRadius: radius.md,
                padding: spacing.md,
              },
            ]}
          >
            <Text variant="footnote" tone={severity === "danger" ? "danger" : "warning"}>
              {pct >= 90
                ? "Context window is nearly full. Earlier turns may compact automatically on the next turn."
                : "Conversation context is above 80% capacity and may compact automatically soon."}
            </Text>
          </View>
        ) : null}

        {hasBreakdown ? (
          <Section title="Token breakdown">
            {usage.inputTokens != null ? (
              <ListRow
                key="input"
                title="Input"
                trailing={
                  <Text variant="callout" weight="600" style={styles.tabular}>
                    {formatTokenCount(usage.inputTokens)}
                  </Text>
                }
              />
            ) : null}
            {usage.cacheReadTokens != null ? (
              <ListRow
                key="cache-read"
                title="Cache read"
                trailing={
                  <Text variant="callout" weight="600" style={styles.tabular}>
                    {formatTokenCount(usage.cacheReadTokens)}
                  </Text>
                }
              />
            ) : null}
            {usage.cacheWriteTokens != null ? (
              <ListRow
                key="cache-write"
                title="Cache write"
                trailing={
                  <Text variant="callout" weight="600" style={styles.tabular}>
                    {formatTokenCount(usage.cacheWriteTokens)}
                  </Text>
                }
              />
            ) : null}
          </Section>
        ) : null}

        {hasMetadata ? (
          <Section title="Session details">
            {usage.model ? (
              <ListRow
                key="model"
                title="Model"
                trailing={
                  <Text variant="footnote" tone="secondary" numberOfLines={1} style={styles.metaValue}>
                    {usage.model}
                  </Text>
                }
              />
            ) : null}
            {compactedLabel ? (
              <ListRow
                key="compacted"
                title="Last compacted"
                trailing={
                  <Text variant="footnote" tone="secondary" numberOfLines={1}>
                    {compactedLabel}
                  </Text>
                }
              />
            ) : null}
          </Section>
        ) : null}

        <Text variant="footnote" tone="secondary">
          You can show or hide this indicator anytime in Settings → Your ember.
        </Text>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heroRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  tabular: {
    fontVariant: ["tabular-nums"],
  },
  notice: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  metaValue: {
    maxWidth: "60%",
  },
});
