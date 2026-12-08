import { useState } from "react";
import { LayoutAnimation, Pressable, StyleSheet, View } from "react-native";
import { LiveDot } from "@/features/sessions/StatusMark";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { roomIslandTone, roomThreadStep, type RoomThread } from "./roomThreads";

/** The space the compact island takes at the top of a room (its pill and the air around it). */
export const ROOM_ISLAND_CLEARANCE = 50;

const PILL_HEIGHT = 34;

export interface RoomIslandProps {
  threads: readonly RoomThread[];
  roomName: string;
  onOpen: (thread: RoomThread) => void;
  /** Starts open (for previews and tests); a tap toggles it after that. */
  initiallyOpen?: boolean;
}

function Dot({ tone }: { tone: "waiting" | "working" | "idle" }) {
  const { colors } = useTheme();
  if (tone === "idle") return <View style={[styles.dot, { backgroundColor: colors.textTertiary }]} />;
  return <LiveDot color={tone === "waiting" ? colors.statusWarning : colors.focal} />;
}

function Hairline({ done, total, width }: { done: number; total: number; width?: number }) {
  const { colors } = useTheme();
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <View style={[styles.track, { backgroundColor: colors.borderDefault, width: width ?? "100%" }]}>
      <View style={[styles.fill, { backgroundColor: colors.focal, width: `${pct}%` }]} />
    </View>
  );
}

const threadTone = (t: RoomThread) => (t.waiting ? "waiting" : t.running ? "working" : "idle");

/**
 * A room's own agent work as a Dynamic Island: a small centered pill floating under the room's header (the lead thread,
 * its n/m and +N more) that opens into a floating card listing every thread. Nothing at all when the room has none.
 */
export function RoomIsland({ threads, roomName, onOpen, initiallyOpen = false }: RoomIslandProps) {
  const { colors, spacing, scheme } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  if (threads.length === 0) return null;
  const lead = threads[0]!;
  const more = threads.length - 1;
  const tone = roomIslandTone(threads);
  const toggle = (next: boolean) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen(next);
  };
  const lift = {
    backgroundColor: colors.surfaceL1,
    borderColor: colors.borderDefault,
    shadowColor: colors.shadow,
    shadowOpacity: scheme === "dark" ? 0.45 : 0.12,
  };

  return (
    <View testID="room-island" pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {open ? (
        <Pressable
          testID="room-island-backdrop"
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={() => toggle(false)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View pointerEvents="box-none" style={[styles.anchor, { paddingHorizontal: spacing.md }]}>
        {open ? (
          <View testID="room-island-card" style={[styles.card, lift]}>
            <Pressable
              onPress={() => toggle(false)}
              accessibilityRole="button"
              accessibilityLabel="Collapse"
              style={[styles.head, { gap: spacing.sm, paddingHorizontal: spacing.md }]}
            >
              <Dot tone={tone} />
              <Text variant="footnote" weight="600" numberOfLines={1} style={styles.shrink}>
                Active in {roomName}
              </Text>
              <Text variant="footnote" tone="tertiary" style={styles.count}>
                {threads.length}
              </Text>
              <View style={styles.flex} />
              <Icon name="chevron-up" size={16} color={colors.textTertiary} />
            </Pressable>
            <View style={[styles.list, { borderTopColor: colors.borderLight }]}>
              {threads.map((t) => (
                <Pressable
                  key={t.task}
                  testID={`room-thread-${t.task}`}
                  onPress={() => {
                    setOpen(false);
                    onOpen(t);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.title}, ${roomThreadStep(t)}`}
                  accessibilityHint="Opens the task thread"
                  style={({ pressed }) => [styles.row, { gap: spacing.sm, paddingHorizontal: spacing.md, opacity: pressed ? 0.7 : 1 }]}
                >
                  <View style={styles.rowDot}>
                    <Dot tone={threadTone(t)} />
                  </View>
                  <View style={[styles.flex, { gap: 3 }]}>
                    <Text variant="callout" numberOfLines={1}>
                      {t.title}
                    </Text>
                    <Text variant="caption" tone="secondary" numberOfLines={1}>
                      {roomThreadStep(t)}
                    </Text>
                    {t.planTotal ? <Hairline done={t.planDone ?? 0} total={t.planTotal} /> : null}
                  </View>
                  <Icon name="chevron-forward" size={14} color={colors.textTertiary} />
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <Pressable
            testID="room-island-pill"
            onPress={() => toggle(true)}
            accessibilityRole="button"
            accessibilityState={{ expanded: false }}
            accessibilityLabel={`Active in ${roomName}: ${lead.title}${more > 0 ? `, and ${more} more` : ""}`}
            style={[styles.pill, lift, { gap: spacing.sm }]}
          >
            <Dot tone={tone} />
            <Text variant="footnote" weight="500" numberOfLines={1} style={styles.shrink}>
              {lead.title}
            </Text>
            {lead.planTotal ? (
              <View style={styles.progress}>
                <Text variant="caption" weight="600" tone="secondary" style={styles.count}>
                  {lead.planDone ?? 0}/{lead.planTotal}
                </Text>
                <Hairline done={lead.planDone ?? 0} total={lead.planTotal} width={24} />
              </View>
            ) : null}
            {more > 0 ? (
              <View testID="room-island-more" style={[styles.more, { backgroundColor: colors.controlFill }]}>
                <Text variant="caption" weight="600" tone="secondary" style={styles.count}>
                  +{more}
                </Text>
              </View>
            ) : null}
            <Icon name="chevron-down" size={13} color={colors.textTertiary} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { alignItems: "center", paddingTop: 8 },
  pill: {
    height: PILL_HEIGHT,
    maxWidth: 440,
    borderRadius: PILL_HEIGHT / 2,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 10,
    flexDirection: "row",
    alignItems: "center",
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    elevation: 4,
  },
  card: {
    width: "100%",
    maxWidth: 468,
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 24,
    elevation: 8,
  },
  head: { minHeight: 44, flexDirection: "row", alignItems: "center" },
  list: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 4 },
  row: { minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center" },
  rowDot: { alignSelf: "flex-start", paddingTop: 4 },
  dot: { width: 8, height: 8, margin: 3, borderRadius: 4 },
  track: { height: 2, borderRadius: 1, overflow: "hidden" },
  fill: { height: 2, borderRadius: 1 },
  progress: { flexDirection: "row", alignItems: "center", gap: 6 },
  more: { borderRadius: 999, paddingHorizontal: 6 },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  count: { fontVariant: ["tabular-nums"] },
});
