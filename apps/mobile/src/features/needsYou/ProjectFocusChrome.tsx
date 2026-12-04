import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { NeedsGroupingPreference } from "@/state/prefs";
import { useTheme, type Palette } from "@/theme";
import { Button, Chip, FoldRow, Icon, ListRow, Section, Segmented, Sheet, Text } from "@/ui";
import { PROGRESS_BAR_HEIGHT, TOP_CHROME_HEIGHT, visibleDotWindow } from "./deckLayout";
import { DECISION_WEIGHT_OPTIONS, type DecisionWeight, type NeedsItem, type ParkedProjectsSummary, type ProjectPillEntry } from "./model";
import type { NeedsViewMode, ResolvedDecisionEntry } from "./store";

const VIEW_MODE_OPTIONS: readonly { value: NeedsViewMode; label: string }[] = [
  { value: "deck", label: "Deck" },
  { value: "list", label: "List" },
];

const GROUPING_OPTIONS: readonly { value: NeedsGroupingPreference; label: string }[] = [
  { value: "project", label: "By project" },
  { value: "when", label: "By time" },
];

/** Deterministic swatch color for a project key. */
export function swatchColor(key: string, colors: Palette): string {
  if (key === "other") return colors.textTertiary;
  const ring = [colors.accent, colors.warning, colors.info, colors.done, colors.running];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return ring[Math.abs(hash) % ring.length]!;
}

export interface NeedsTopBarProps {
  activeProjectKey: string;
  activeProjectName: string;
  activeCount: number;
  hasBlocking: boolean;
  isFocused: boolean;
  currentIndex: number;
  totalCards: number;
  viewMode: NeedsViewMode;
  activeFilterCount: number;
  onOpenProjects: () => void;
  onToggleViewMode: () => void;
  onOpenFilters: () => void;
}

/**
 * Single ~44pt compact chrome row: Project Picker pill on the left (opens Wallet Project Stacks sheet),
 * crisp counter + Deck/List mode toggle + Filters button on the right.
 */
export function NeedsTopBar({
  activeProjectKey,
  activeProjectName,
  activeCount,
  hasBlocking,
  isFocused,
  currentIndex,
  totalCards,
  viewMode,
  activeFilterCount,
  onOpenProjects,
  onToggleViewMode,
  onOpenFilters,
}: NeedsTopBarProps) {
  const { colors, radius, spacing } = useTheme();
  const scoped = activeProjectKey !== "all";
  const dotColor = scoped ? swatchColor(activeProjectKey, colors) : hasBlocking ? colors.danger : colors.accent;
  const counterText = totalCards > 0 ? (viewMode === "deck" ? `${currentIndex + 1} / ${totalCards}` : String(totalCards)) : null;

  return (
    <View testID="needs-top-bar" style={[styles.topBar, { paddingHorizontal: spacing.md, gap: spacing.sm }]}>
      <Pressable
        testID="project-picker-pill"
        onPress={onOpenProjects}
        accessibilityRole="button"
        accessibilityLabel={`${activeProjectName}, ${activeCount} active. Switch project`}
        style={({ pressed }) => [
          styles.projectPill,
          {
            borderRadius: radius.pill,
            paddingHorizontal: spacing.md,
            backgroundColor: isFocused || scoped ? colors.accentSoft : colors.surface,
            borderColor: isFocused || scoped ? colors.accent : colors.border,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <View style={[styles.swatch, { backgroundColor: dotColor }]} />
        <Text
          variant="callout"
          weight="600"
          numberOfLines={1}
          style={[styles.projectLabel, { color: isFocused || scoped ? colors.accent : colors.text }]}
        >
          {activeProjectName}
        </Text>
        <Text variant="footnote" weight="600" tone={isFocused || scoped ? "accent" : "tertiary"} style={styles.tnums}>
          · {activeCount}
        </Text>
        <Icon name="chevron-down" size={12} color={isFocused || scoped ? colors.accent : colors.textSecondary} />
      </Pressable>

      <View style={[styles.topRight, { gap: spacing.xs }]}>
        {counterText ? (
          <Text testID="deck-counter" variant="footnote" weight="600" tone="secondary" style={styles.tnums}>
            {counterText}
          </Text>
        ) : null}

        <Pressable
          testID="view-mode-toggle"
          onPress={onToggleViewMode}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={viewMode === "deck" ? "Switch to List view" : "Switch to Deck view"}
          style={({ pressed }) => [
            styles.iconButton,
            {
              borderRadius: radius.pill,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Icon name={viewMode === "deck" ? "list-outline" : "albums-outline"} size={17} color={colors.text} />
        </Pressable>

        <Pressable
          testID="filters-trigger"
          onPress={onOpenFilters}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : "Filters"}
          style={({ pressed }) => [
            styles.iconButton,
            {
              borderRadius: radius.pill,
              backgroundColor: activeFilterCount > 0 ? colors.accentSoft : colors.surface,
              borderColor: activeFilterCount > 0 ? colors.accent : colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Icon name="options-outline" size={17} color={activeFilterCount > 0 ? colors.accent : colors.text} />
          {activeFilterCount > 0 ? (
            <View testID="filters-badge" style={[styles.badgeDot, { backgroundColor: colors.accent }]}>
              <Text variant="caption" weight="700" style={[styles.badgeText, { color: colors.onAccent }]}>
                {activeFilterCount}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

/** Subtle thin progress bar directly under the compact top bar. */
export function DeckProgressBar({ fraction, complete = false }: { fraction: number; complete?: boolean }) {
  const { colors } = useTheme();
  const clamped = Math.max(0, Math.min(1, fraction));
  return (
    <View testID="deck-progress-bar" style={[styles.progressTrack, { backgroundColor: colors.track }]}>
      <View
        style={[
          styles.progressFill,
          {
            width: `${Math.round(clamped * 100)}%`,
            backgroundColor: complete ? colors.done : colors.accent,
          },
        ]}
      />
    </View>
  );
}

/** Subtle vertical dot rail on the right edge indicating position within the snap deck. */
export function VerticalPageRail({ currentIndex, total }: { currentIndex: number; total: number }) {
  const { colors } = useTheme();
  if (total <= 1) return null;
  const win = visibleDotWindow(currentIndex, total, 7);
  const count = win.end - win.start;
  return (
    <View testID="vertical-page-rail" pointerEvents="none" style={styles.rail}>
      {Array.from({ length: count }, (_, idx) => {
        const active = idx === win.activeOffset;
        return (
          <View
            key={win.start + idx}
            style={[
              styles.railDot,
              active
                ? { height: 14, backgroundColor: colors.accent, opacity: 1 }
                : { height: 4, backgroundColor: colors.textTertiary, opacity: 0.45 },
            ]}
          />
        );
      })}
    </View>
  );
}

/** Apple Wallet-style stacked project picker sheet for switching between All and Project Focus Mode. */
export function ProjectStacksSheet({
  visible,
  onClose,
  projects,
  totalActiveCount,
  totalBlockingCount,
  focusedProject,
  selectedProject,
  parked,
  onSelectAll,
  onFocusProject,
}: {
  visible: boolean;
  onClose: () => void;
  projects: readonly ProjectPillEntry[];
  totalActiveCount: number;
  totalBlockingCount: number;
  focusedProject: string | null;
  selectedProject: string;
  parked: ParkedProjectsSummary;
  onSelectAll: () => void;
  onFocusProject: (projectKey: string) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const allActive = focusedProject === null && selectedProject === "all";

  return (
    <Sheet visible={visible} title="Projects" onClose={onClose} right={{ label: "Done", onPress: onClose, strong: true }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xl }}
      >
        {focusedProject && parked.projectCount > 0 ? (
          <Text variant="footnote" tone="secondary">
            {parked.projectCount} other {parked.projectCount === 1 ? "project" : "projects"} parked ({parked.itemCount}{" "}
            {parked.itemCount === 1 ? "item" : "items"})
          </Text>
        ) : null}

        <Pressable
          testID="project-stack-all"
          onPress={() => {
            onSelectAll();
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel={`All projects, ${totalActiveCount} open`}
          style={({ pressed }) => [
            styles.allStackCard,
            {
              borderRadius: radius.lg,
              borderColor: allActive ? colors.accent : colors.border,
              backgroundColor: allActive ? colors.accentSoft : colors.surface,
              padding: spacing.md,
              gap: spacing.sm,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <View style={[styles.rowBetween, { gap: spacing.sm }]}>
            <View style={[styles.rowLeft, { gap: spacing.xs }]}>
              <View style={[styles.swatch, { backgroundColor: colors.accent }]} />
              <Text variant="headline" weight="600" style={styles.flex} numberOfLines={1}>
                All projects
              </Text>
              {allActive ? <Icon name="checkmark-circle" size={16} color={colors.accent} /> : null}
            </View>
            <View style={[styles.rowEnd, { gap: spacing.xs }]}>
              {totalBlockingCount > 0 ? <Chip label={`${totalBlockingCount} blocking`} tone="danger" strong /> : null}
              <Chip label={`${totalActiveCount} open`} tone={allActive ? "needsYou" : "muted"} />
            </View>
          </View>
          <Text variant="caption" tone="secondary">
            Work across every active queue ordered by urgency
          </Text>
        </Pressable>

        {projects.length > 0 ? (
          <View style={[styles.walletStack, { paddingTop: spacing.xs }]}>
            {projects.map((entry, idx) => {
              const isFocused = focusedProject === entry.key || (!focusedProject && selectedProject === entry.key);
              const accent = swatchColor(entry.key, colors);
              const breakdown =
                [
                  entry.blockingCount > 0 ? `${entry.blockingCount} blocking` : null,
                  entry.todayCount > 0 ? `${entry.todayCount} today` : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || `${entry.count} this week`;

              return (
                <Pressable
                  key={entry.key}
                  testID={`project-stack-${entry.key}`}
                  onPress={() => {
                    onFocusProject(entry.key);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Focus ${entry.name}, ${entry.count} open, ${entry.blockingCount} blocking`}
                  style={({ pressed }) => [
                    styles.walletCard,
                    {
                      marginTop: idx === 0 || isFocused ? 0 : -10,
                      marginBottom: isFocused ? 14 : 0,
                      zIndex: isFocused ? projects.length + 1 : idx + 1,
                      borderRadius: radius.lg,
                      borderColor: isFocused ? accent : colors.border,
                      backgroundColor: isFocused ? colors.surfaceRaised : colors.surface,
                      opacity: pressed ? 0.9 : 1,
                    },
                  ]}
                >
                  <View style={[styles.walletBar, { backgroundColor: accent }]} />
                  <View style={{ padding: spacing.md, paddingBottom: spacing.lg, gap: spacing.xs }}>
                    <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                      <View style={[styles.rowLeft, { gap: spacing.xs }]}>
                        <View style={[styles.swatch, { backgroundColor: accent }]} />
                        <Text variant="headline" weight="700" numberOfLines={1} style={styles.flex}>
                          {entry.name}
                        </Text>
                        {isFocused ? <Chip label="Focused" tone="needsYou" strong /> : null}
                      </View>
                      <View style={[styles.rowEnd, { gap: spacing.xs }]}>
                        {entry.blockingCount > 0 ? <Chip label={`${entry.blockingCount} blocking`} tone="danger" strong /> : null}
                        <Chip label={`${entry.count} open`} tone={isFocused ? "needsYou" : "muted"} />
                      </View>
                    </View>
                    <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                      <Text variant="footnote" tone="secondary" style={styles.tnums}>
                        {breakdown}
                      </Text>
                      <Text variant="caption" weight="600" tone={isFocused ? "accent" : "tertiary"}>
                        {isFocused ? "In focus" : "Tap to focus"}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

/** 4-way Decision Weight segmented filter: All · Quick · Choices · Only you. */
export function WeightFilterBar({ value, onChange }: { value: DecisionWeight; onChange: (next: DecisionWeight) => void }) {
  return <Segmented options={DECISION_WEIGHT_OPTIONS} value={value} onChange={onChange} accessibilityLabel="Filter by decision weight" />;
}

/** Bottom sheet housing View mode (Deck/List), Decision Weight, Ordering (By project / By time), and Later items. */
export function FiltersSheet({
  visible,
  onClose,
  viewMode,
  onChangeViewMode,
  weightFilter,
  onChangeWeight,
  grouping,
  onChangeGrouping,
  onReset,
  laterItems,
  laterExpanded,
  onToggleLater,
  onOpenLaterItem,
  approvalsRow,
}: {
  visible: boolean;
  onClose: () => void;
  viewMode: NeedsViewMode;
  onChangeViewMode: (mode: NeedsViewMode) => void;
  weightFilter: DecisionWeight;
  onChangeWeight: (next: DecisionWeight) => void;
  grouping: NeedsGroupingPreference;
  onChangeGrouping: (next: NeedsGroupingPreference) => void;
  onReset: () => void;
  laterItems: readonly NeedsItem[];
  laterExpanded: boolean;
  onToggleLater: () => void;
  onOpenLaterItem: (item: NeedsItem) => void;
  approvalsRow?: ReactNode;
}) {
  const { spacing } = useTheme();
  const hasActiveFilters = weightFilter !== "all" || grouping === "when";

  return (
    <Sheet
      visible={visible}
      title="Filters"
      onClose={onClose}
      left={hasActiveFilters ? { label: "Reset", onPress: onReset } : undefined}
      right={{ label: "Done", onPress: onClose, strong: true }}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl }}
      >
        <View style={{ gap: spacing.xs }}>
          <Text variant="footnote" weight="600" tone="secondary">
            View
          </Text>
          <Segmented options={VIEW_MODE_OPTIONS} value={viewMode} onChange={onChangeViewMode} accessibilityLabel="View mode" />
        </View>

        <View style={{ gap: spacing.xs }}>
          <Text variant="footnote" weight="600" tone="secondary">
            Decision weight
          </Text>
          <WeightFilterBar value={weightFilter} onChange={onChangeWeight} />
        </View>

        <View style={{ gap: spacing.xs }}>
          <Text variant="footnote" weight="600" tone="secondary">
            Ordering
          </Text>
          <Segmented options={GROUPING_OPTIONS} value={grouping} onChange={onChangeGrouping} accessibilityLabel="Order Needs you" />
        </View>

        {laterItems.length > 0 ? (
          <Section footer="More than a month out, or in a paused project: not counted, so it waits quietly.">
            <FoldRow key="later-fold" title={`Later · ${laterItems.length}`} open={laterExpanded} onToggle={onToggleLater} />
            {laterExpanded
              ? laterItems.map((item) => (
                  <ListRow
                    key={item.itemKey}
                    title={item.headline}
                    subtitle={[item.keyLabel, item.projectName, item.decideBy].filter(Boolean).join(" · ")}
                    onPress={() => onOpenLaterItem(item)}
                  />
                ))
              : null}
          </Section>
        ) : null}

        {approvalsRow}
      </ScrollView>
    </Sheet>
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
  fullHeight,
}: {
  projectName: string;
  agentName: string;
  resolvedDecisions: readonly ResolvedDecisionEntry[];
  laterCount: number;
  parked: ParkedProjectsSummary;
  nextProject: ProjectPillEntry | null;
  onContinueNext: (projectKey: string) => void;
  onDone: () => void;
  fullHeight?: number;
}) {
  const { colors, radius, spacing } = useTheme();
  const count = resolvedDecisions.length;
  const summaryBody =
    count > 0
      ? `All ${count} ${count === 1 ? "decision" : "decisions"} handled cleanly. Nothing remains blocking ${agentName} in ${projectName}.`
      : `Nothing active needs your decision in ${projectName}.`;
  const laterNote = laterCount > 0 ? ` (${laterCount} non-urgent ${laterCount === 1 ? "item remains" : "items remain"} in Later.)` : "";
  const isFull = fullHeight !== undefined && fullHeight > 0;

  const summaryContent = (
    <>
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
    </>
  );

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
        isFull ? { height: fullHeight, justifyContent: "space-between" } : null,
      ]}
    >
      {isFull ? (
        <ScrollView
          style={styles.closureScroll}
          contentContainerStyle={[styles.closureScrollContent, { gap: spacing.md }]}
          showsVerticalScrollIndicator={false}
        >
          {summaryContent}
        </ScrollView>
      ) : (
        summaryContent
      )}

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
  topBar: {
    minHeight: TOP_CHROME_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  projectPill: {
    minHeight: 34,
    maxWidth: "62%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
  },
  projectLabel: { flexShrink: 1 },
  topRight: { flexDirection: "row", alignItems: "center" },
  iconButton: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  badgeDot: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { fontSize: 10, lineHeight: 12 },
  progressTrack: { height: PROGRESS_BAR_HEIGHT, width: "100%", overflow: "hidden" },
  progressFill: { height: "100%" },
  rail: {
    position: "absolute",
    right: 4,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    alignItems: "center",
    gap: 4,
  },
  railDot: { width: 4, borderRadius: 2 },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  tnums: { fontVariant: ["tabular-nums"] },
  allStackCard: { borderWidth: 1 },
  walletStack: { paddingBottom: 4 },
  walletCard: {
    borderWidth: 1,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 },
    elevation: 4,
  },
  walletBar: { height: 3, width: "100%" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLeft: { flexDirection: "row", alignItems: "center", flex: 1 },
  rowEnd: { flexDirection: "row", alignItems: "center" },
  flex: { flex: 1 },
  closureCard: { borderWidth: 1, alignItems: "center" },
  closureScroll: { width: "100%", flex: 1 },
  closureScrollContent: { alignItems: "center", paddingBottom: 4 },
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
