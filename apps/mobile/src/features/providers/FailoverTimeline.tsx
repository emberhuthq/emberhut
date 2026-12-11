import { Pressable, StyleSheet, View } from "react-native";
import type { FailoverEventView, PoolView, ProviderInstance } from "@/api";
import { useTheme, type Palette } from "@/theme";
import { Chip, Icon, SectionHeading, Text, type ChipTone } from "@/ui";
import {
  exhaustionCountdownLabel,
  failoverLocationLabel,
  failoverTransitionLabel,
  formatEventTime,
  groupFailoverEvents,
  outcomeLook,
} from "./failover";
import { ProviderBadge } from "./ProviderBadge";
import { useNow } from "./useNow";

export interface FailoverTimelineProps {
  events: readonly FailoverEventView[];
  pools?: readonly PoolView[];
  instances?: readonly ProviderInstance[];
  compact?: boolean;
  emptyMessage?: string;
  onPressEvent?: (event: FailoverEventView) => void;
}

function dotColor(tone: ChipTone, colors: Palette): string {
  if (tone === "danger") return colors.danger;
  if (tone === "warning") return colors.warning;
  if (tone === "done") return colors.done;
  return colors.textTertiary;
}

function resolveBadge(
  id: string,
  fallbackLabel: string,
  device: string,
  instances?: readonly ProviderInstance[],
): Pick<ProviderInstance, "label" | "initials" | "accent"> {
  const found = instances?.find((i) => i.id === id && i.device === device) ?? instances?.find((i) => i.id === id);
  if (found) return found;
  const clean = fallbackLabel.trim() || id;
  const words = clean.split(/\s+/).filter(Boolean);
  const initials = words.length >= 2 ? `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase() : clean.slice(0, 2).toUpperCase();
  return { label: clean, initials: initials || "?", accent: null };
}

/**
 * Vertical timeline of failover transitions grouped by day, showing From → To provider badges,
 * trigger reason chip, continuation outcome pill, timestamp, room/session context, and cooldown countdown.
 */
export function FailoverTimeline({
  events,
  pools,
  instances,
  compact = false,
  emptyMessage = "No failover events recorded yet.",
  onPressEvent,
}: FailoverTimelineProps) {
  const { colors, radius, spacing } = useTheme();
  const now = useNow();

  if (events.length === 0) {
    return (
      <View style={{ padding: spacing.lg }}>
        <Text variant="footnote" tone="secondary">
          {emptyMessage}
        </Text>
      </View>
    );
  }

  const groups = groupFailoverEvents(events, now);
  const poolLabelById = new Map<string, string>();
  for (const pool of pools ?? []) poolLabelById.set(pool.id, pool.label);

  return (
    <View style={{ gap: compact ? spacing.sm : spacing.lg }}>
      {groups.map((group) => (
        <View key={group.key} style={{ gap: spacing.xs }}>
          {!compact ? <SectionHeading style={{ paddingHorizontal: spacing.xs }}>{group.title}</SectionHeading> : null}
          <View style={{ gap: spacing.sm }}>
            {group.events.map((event, idx) => {
              const look = outcomeLook(event.outcome);
              const { from, to } = failoverTransitionLabel(event);
              const fromBadge = resolveBadge(event.fromInstance, from, event.device, instances);
              const toBadge = event.toInstance && to ? resolveBadge(event.toInstance, to, event.device, instances) : null;
              const time = formatEventTime(event.at);
              const countdown = exhaustionCountdownLabel(event.resumeAt, now);
              const location = failoverLocationLabel(event, poolLabelById.get(event.poolId));
              const isLast = idx === group.events.length - 1;
              const markerColor = dotColor(look.tone, colors);

              return (
                <View key={event.id} style={styles.timelineRow}>
                  <View style={styles.railCol}>
                    <View style={[styles.dot, { backgroundColor: markerColor }]} />
                    {!isLast ? <View style={[styles.connector, { backgroundColor: colors.border }]} /> : null}
                  </View>

                  <Pressable
                    onPress={onPressEvent ? () => onPressEvent(event) : undefined}
                    disabled={!onPressEvent}
                    accessibilityRole={onPressEvent ? "button" : undefined}
                    accessibilityLabel={`${from}${to ? ` to ${to}` : ""}, ${event.reason}, ${look.label}`}
                    style={({ pressed }) => [
                      styles.card,
                      {
                        flex: 1,
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        borderRadius: radius.md,
                        padding: compact ? spacing.sm : spacing.md,
                        gap: spacing.xs + 2,
                        opacity: pressed && onPressEvent ? 0.72 : 1,
                      },
                    ]}
                  >
                    <View style={[styles.rowBetween, { gap: spacing.xs }]}>
                      <View style={[styles.rowCenter, { gap: spacing.xs, flex: 1, flexWrap: "wrap" }]}>
                        <ProviderBadge instance={fromBadge} size={20} />
                        <Text variant="footnote" weight="600" numberOfLines={1}>
                          {from}
                        </Text>
                        <Icon name="arrow-forward" size={14} color={colors.textTertiary} />
                        {toBadge && to ? (
                          <>
                            <ProviderBadge instance={toBadge} size={20} />
                            <Text variant="footnote" weight="600" numberOfLines={1}>
                              {to}
                            </Text>
                          </>
                        ) : (
                          <Text variant="footnote" weight="600" tone="danger">
                            No ready fallback
                          </Text>
                        )}
                      </View>
                      {time ? (
                        <Text variant="caption" tone="tertiary">
                          {time}
                        </Text>
                      ) : null}
                    </View>

                    <View style={[styles.rowCenter, { gap: spacing.xs, flexWrap: "wrap" }]}>
                      <Chip label={event.reason} tone="muted" />
                      <Chip label={look.label} tone={look.tone} />
                      {countdown ? <Chip label={countdown} tone="warning" /> : null}
                    </View>

                    {event.detail && !compact ? (
                      <Text variant="footnote" tone="secondary">
                        {event.detail}
                      </Text>
                    ) : null}

                    <Text variant="caption" tone="tertiary" numberOfLines={1}>
                      {location}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  timelineRow: { flexDirection: "row", alignItems: "stretch", gap: 10 },
  railCol: { width: 14, alignItems: "center", paddingTop: 12 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  connector: { width: StyleSheet.hairlineWidth, flex: 1, marginTop: 4 },
  card: { borderWidth: StyleSheet.hairlineWidth },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowCenter: { flexDirection: "row", alignItems: "center" },
});
