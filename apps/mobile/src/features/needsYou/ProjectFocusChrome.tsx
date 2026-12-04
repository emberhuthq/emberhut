import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { minTap, useTheme, type Palette } from "@/theme";
import { Button, Chip, Icon, ProgressBar, Segmented, Text } from "@/ui";
import { DECISION_WEIGHT_OPTIONS, type DecisionWeight, type ParkedProjectsSummary, type ProjectPillEntry } from "./model";
import type { ResolvedDecisionEntry } from "./store";

function swatchColor(key: string, colors: Palette): string {
  if (key === "other") return colors.textTertiary;
  const ring = [colors.accent, colors.warning, colors.info, colors.done, colors.running];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return ring[Math.abs(hash) % ring.length]!;
}

/**
 * Active-only horizontal project filter pills with an edge-faded scroll strip. Projects with zero active asks are
 * excluded automatically, and the counts update live as decisions are handled.
 */
export function ProjectFilterBar({
  pills,
  totalCount,
  selectedProject,
  focusedProject,
  onSelectProject,
  onFocusProject,
}: {
  pills: readonly ProjectPillEntry[];
  totalCount: number;
  selectedProject: string;
  focusedProject: string | null;
  onSelectProject: (projectKey: string) => void;
  onFocusProject?: (projectKey: string) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [height, setHeight] = useState(0);
  const isFocused = focusedProject !== null;
  const activeSelected = !isFocused && selectedProject === "all";

  return (
    <View onLayout={(e) => setHeight(e.nativeEvent.layout.height)} style={{ marginHorizontal: -spacing.lg }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel="Filter by project"
        contentContainerStyle={{ gap: spacing.xs, paddingHorizontal: spacing.lg, paddingRight: spacing.xl }}
      >
        <Pressable
          testID="project-pill-all"
          onPress={() => onSelectProject("all")}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeSelected }}
          accessibilityLabel={`All projects, ${totalCount}`}
          style={({ pressed }) => [
            styles.pill,
            {
              borderRadius: radius.pill,
              paddingHorizontal: spacing.md,
              backgroundColor: activeSelected ? colors.raised : colors.surface,
              borderColor: activeSelected ? colors.raisedEdge : colors.border,
              opacity: pressed ? 0.75 : isFocused ? 0.55 : 1,
            },
          ]}
        >
          <Text variant="footnote" weight={activeSelected ? "600" : "500"} tone={activeSelected ? "primary" : "secondary"}>
            All
          </Text>
          {!isFocused ? (
            <Text variant="caption" weight="600" tone="tertiary" style={styles.tnums}>
              {totalCount}
            </Text>
          ) : null}
        </Pressable>

        {pills.map((entry) => {
          const selected = isFocused ? focusedProject === entry.key : selectedProject === entry.key;
          const muted = isFocused && focusedProject !== entry.key;
          const dot = swatchColor(entry.key, colors);
          return (
            <View key={entry.key} style={[styles.pillGroup, { gap: spacing.xs }]}>
              <Pressable
                testID={`project-pill-${entry.key}`}
                onPress={() => (isFocused && onFocusProject ? onFocusProject(entry.key) : onSelectProject(entry.key))}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={`${entry.name}, ${entry.count}`}
                style={({ pressed }) => [
                  styles.pill,
                  {
                    borderRadius: radius.pill,
                    paddingHorizontal: spacing.md,
                    backgroundColor: isFocused && selected ? colors.accentSoft : selected ? colors.raised : colors.surface,
                    borderColor: isFocused && selected ? colors.accent : selected ? colors.raisedEdge : colors.border,
                    opacity: pressed ? 0.75 : muted ? 0.52 : 1,
                  },
                ]}
              >
                <View style={[styles.swatch, { backgroundColor: dot }]} />
                <Text
                  variant="footnote"
                  weight={selected ? "600" : "500"}
                  style={{ color: isFocused && selected ? colors.accent : colors.text }}
                  numberOfLines={1}
                >
                  {entry.name}
                </Text>
                {!muted ? (
                  <Text variant="caption" weight="600" tone="tertiary" style={styles.tnums}>
                    {entry.count}
                  </Text>
                ) : null}
              </Pressable>
              {!isFocused && selected && onFocusProject ? (
                <Pressable
                  testID={`focus-project-pill-${entry.key}`}
                  onPress={() => onFocusProject(entry.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Focus ${entry.name}`}
                  style={({ pressed }) => [
                    styles.focusChip,
                    {
                      borderRadius: radius.pill,
                      paddingHorizontal: spacing.sm,
                      backgroundColor: colors.accentSoft,
                      borderColor: colors.accent,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <Icon name="albums-outline" size={12} color={colors.accent} />
                  <Text variant="caption" weight="600" tone="accent">
                    Focus
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {height > 0 ? (
        <Svg pointerEvents="none" width={36} height={height} style={styles.fade}>
          <Defs>
            <LinearGradient id="needsProjFade" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={colors.background} stopOpacity={0} />
              <Stop offset="1" stopColor={colors.background} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width={36} height={height} fill="url(#needsProjFade)" />
        </Svg>
      ) : null}
    </View>
  );
}

/** 4-way Decision Weight segmented filter: All · Quick · Choices · Only you. */
export function WeightFilterBar({ value, onChange }: { value: DecisionWeight; onChange: (next: DecisionWeight) => void }) {
  return <Segmented options={DECISION_WEIGHT_OPTIONS} value={value} onChange={onChange} accessibilityLabel="Filter by decision weight" />;
}

/**
 * Project Focus Mode header bar showing live project progress, parked projects switcher ("M other projects parked"),
 * and Exit control.
 */
export function ProjectFocusBanner({
  projectName,
  remainingCount,
  initialTotal,
  parked,
  onSwitchProject,
  onExitFocus,
}: {
  projectName: string;
  remainingCount: number;
  initialTotal: number;
  parked: ParkedProjectsSummary;
  onSwitchProject: (projectKey: string) => void;
  onExitFocus: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const total = Math.max(initialTotal, remainingCount);
  const handled = Math.max(0, total - remainingCount);
  const fraction = total > 0 ? handled / total : 1;

  return (
    <View
      testID="project-focus-banner"
      style={[
        styles.focusBanner,
        {
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderColor: `${colors.accent}55`,
          padding: spacing.md,
          gap: spacing.sm,
        },
      ]}
    >
      <View style={[styles.rowBetween, { gap: spacing.sm }]}>
        <View style={[styles.rowLeft, { gap: spacing.xs }]}>
          <Icon name="albums-outline" size={16} color={colors.accent} />
          <Text variant="callout" weight="600" numberOfLines={1} style={styles.flex}>
            Focus: {projectName} · {remainingCount === 0 ? "Clear" : `${remainingCount} left`}
          </Text>
        </View>
        <Pressable
          testID="exit-project-focus"
          onPress={onExitFocus}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Exit Project Focus Mode"
          style={({ pressed }) => [
            styles.pillSmall,
            {
              borderRadius: radius.pill,
              paddingHorizontal: spacing.sm,
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Text variant="caption" weight="600" tone="secondary">
            Exit
          </Text>
        </Pressable>
      </View>

      <View style={[styles.rowBetween, { gap: spacing.sm }]}>
        <View style={styles.flex}>
          <ProgressBar
            value={fraction}
            color={remainingCount === 0 ? colors.done : colors.accent}
            label={`${handled} of ${total} handled`}
          />
        </View>
        <Text variant="caption" tone="secondary" style={styles.tnums}>
          {handled}/{total} handled
        </Text>
      </View>

      {parked.projectCount > 0 ? (
        <View style={{ gap: spacing.xs }}>
          <Pressable
            testID="parked-switcher-btn"
            onPress={() => setSwitcherOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: switcherOpen }}
            accessibilityLabel={`${parked.projectCount} other ${parked.projectCount === 1 ? "project" : "projects"} parked (${parked.itemCount} items). Switch project`}
            style={[
              styles.rowBetween,
              {
                paddingVertical: spacing.xs,
                paddingHorizontal: spacing.sm,
                borderRadius: radius.sm,
                backgroundColor: colors.surfaceRaised,
              },
            ]}
          >
            <Text variant="footnote" tone="secondary" weight="500">
              {parked.projectCount} other {parked.projectCount === 1 ? "project" : "projects"} parked ({parked.itemCount})
            </Text>
            <Icon name={switcherOpen ? "chevron-up" : "chevron-down"} size={14} color={colors.textSecondary} />
          </Pressable>
          {switcherOpen ? (
            <View
              testID="parked-switcher-list"
              style={[
                styles.switcherBox,
                {
                  borderRadius: radius.md,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                  padding: spacing.xs,
                  gap: 2,
                },
              ]}
            >
              {parked.projects.map((entry) => {
                const hint = entry.hasBlocking ? "Blocking" : entry.hasToday ? "Today" : "This week";
                return (
                  <Pressable
                    key={entry.key}
                    onPress={() => {
                      setSwitcherOpen(false);
                      onSwitchProject(entry.key);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Switch focus to ${entry.name}, ${entry.count} ${hint}`}
                    style={({ pressed }) => [
                      styles.switcherRow,
                      {
                        borderRadius: radius.sm,
                        paddingHorizontal: spacing.sm,
                        paddingVertical: spacing.xs + 2,
                        backgroundColor: pressed ? colors.surfaceRaised : "transparent",
                      },
                    ]}
                  >
                    <View style={[styles.rowLeft, { gap: spacing.xs }]}>
                      <View style={[styles.swatch, { backgroundColor: swatchColor(entry.key, colors) }]} />
                      <Text variant="footnote" weight="500" numberOfLines={1} style={styles.flex}>
                        {entry.name}
                      </Text>
                    </View>
                    <View style={[styles.rowLeft, { gap: spacing.xs, flex: 0 }]}>
                      <Text variant="caption" tone="tertiary">
                        {hint}
                      </Text>
                      <Chip label={String(entry.count)} tone="muted" />
                    </View>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => {
                  setSwitcherOpen(false);
                  onExitFocus();
                }}
                accessibilityRole="button"
                accessibilityLabel="Show all projects"
                style={[styles.switcherRow, { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs + 2 }]}
              >
                <Text variant="footnote" tone="accent" weight="600">
                  Show all projects
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : (
        <Text variant="caption" tone="tertiary">
          All other projects clear
        </Text>
      )}
    </View>
  );
}

/**
 * Zeigarnik closure screen displayed once a focused or filtered project reaches 0 active asks, giving closure
 * and offering one-tap progression to the next open project or Done for now.
 */
export function ProjectClosureCard({
  projectName,
  agentName,
  resolvedDecisions,
  laterCount,
  parked,
  nextProject,
  onContinueNext,
  onDone,
}: {
  projectName: string;
  agentName: string;
  resolvedDecisions: readonly ResolvedDecisionEntry[];
  laterCount: number;
  parked: ParkedProjectsSummary;
  nextProject: ProjectPillEntry | null;
  onContinueNext: (projectKey: string) => void;
  onDone: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const count = resolvedDecisions.length;
  const summaryBody =
    count > 0
      ? `All ${count} ${count === 1 ? "decision" : "decisions"} handled cleanly. Nothing remains blocking ${agentName} in ${projectName}.`
      : `Nothing active needs your decision in ${projectName}.`;
  const laterNote = laterCount > 0 ? ` (${laterCount} non-urgent ${laterCount === 1 ? "item remains" : "items remain"} in Later.)` : "";

  return (
    <View
      testID="project-closure-screen"
      style={[
        styles.closureCard,
        {
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          borderColor: `${colors.done}55`,
          padding: spacing.xl,
          gap: spacing.md,
        },
      ]}
    >
      <View style={[styles.closureEmblem, { backgroundColor: `${colors.done}20`, borderColor: `${colors.done}44` }]}>
        <Icon name="checkmark-circle" size={30} color={colors.done} />
      </View>

      <Chip label={`${projectName} · Clear`} tone="done" strong />

      <View style={{ gap: spacing.xs, alignItems: "center" }}>
        <Text variant="title" style={styles.centerText}>
          {projectName} is clear
        </Text>
        <Text variant="callout" tone="secondary" style={styles.centerText}>
          {summaryBody}
          {laterNote}
        </Text>
      </View>

      {count > 0 ? (
        <View
          testID="closure-decisions-list"
          style={[
            styles.decisionsBox,
            {
              borderRadius: radius.md,
              borderColor: colors.border,
              backgroundColor: colors.background,
              padding: spacing.md,
              gap: spacing.sm,
            },
          ]}
        >
          {resolvedDecisions.map((entry) => (
            <View key={entry.itemKey} style={[styles.rowBetween, { gap: spacing.sm }]}>
              <View style={[styles.rowLeft, { gap: spacing.xs }]}>
                <Icon name="checkmark-circle" size={14} color={colors.done} />
                <Text variant="caption" tone="tertiary" style={styles.tnums}>
                  {entry.keyLabel}
                </Text>
                <Text variant="footnote" weight="500" numberOfLines={1} style={styles.flex}>
                  {entry.headline}
                </Text>
              </View>
              <Text variant="caption" tone="done" weight="600" numberOfLines={1}>
                {entry.outcome}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Text variant="caption" tone="tertiary" style={[styles.centerText, styles.tnums]}>
        {[
          `${count} ${count === 1 ? "decision" : "decisions"} resolved`,
          "0 blocking",
          parked.projectCount > 0
            ? `${parked.projectCount} other ${parked.projectCount === 1 ? "project" : "projects"} parked (${parked.itemCount})`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>

      <View style={styles.closureActions}>
        {nextProject ? (
          <Button
            label={`Continue to next project: ${nextProject.name} (${nextProject.count})`}
            icon="arrow-forward"
            onPress={() => onContinueNext(nextProject.key)}
            block
          />
        ) : null}
        <Button label="Done for now" variant="secondary" onPress={onDone} block />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pillGroup: { flexDirection: "row", alignItems: "center" },
  pill: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
  },
  pillSmall: {
    minHeight: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  focusChip: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
  },
  swatch: { width: 7, height: 7, borderRadius: 4 },
  fade: { position: "absolute", right: 0, top: 0 },
  tnums: { fontVariant: ["tabular-nums"] },
  focusBanner: { borderWidth: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLeft: { flexDirection: "row", alignItems: "center", flex: 1 },
  flex: { flex: 1 },
  switcherBox: { borderWidth: 1 },
  switcherRow: { minHeight: minTap - 6, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  closureCard: { borderWidth: 1, alignItems: "center" },
  closureEmblem: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  centerText: { textAlign: "center" },
  decisionsBox: { width: "100%", borderWidth: 1 },
  closureActions: { width: "100%", gap: 8 },
});
