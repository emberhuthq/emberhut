import { useNavigation } from "@react-navigation/native";
import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Approval } from "@/api";
import { approvalGroups, approvalsSummary } from "@/features/approvals/model";
import { agentDisplayName } from "@/features/tasks/locus";
import { inBackground } from "@/log";
import { needsUiStore } from "@/services";
import { selectActionGone } from "@/state/actions";
import { offlineReason } from "@/state/connection";
import { useActions, useConnection, useNeedsUi, usePrefs } from "@/state/hooks";
import { selectNeedsGrouping, selectSetNeedsGrouping, type NeedsGroupingPreference } from "@/state/prefs";
import { useEmberhutState } from "@/state/queries";
import { useTheme } from "@/theme";
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  FoldRow,
  Icon,
  ListRow,
  Loading,
  Screen,
  Section,
  SectionHeading,
  Segmented,
  Text,
  usePullRefresh,
} from "@/ui";
import {
  activeProjectPills,
  buildNeedsItems,
  nextProjectAfter,
  parkedProjectsSummary,
  projectBlockedView,
  whenNames,
  type NeedsItem,
  type When,
} from "./model";
import { NeedsCard } from "./NeedsCard";
import { ProjectClosureCard, ProjectFilterBar, ProjectFocusBanner, WeightFilterBar } from "./ProjectFocusChrome";
import {
  selectDeckIndex,
  selectFocusedInitialTotal,
  selectFocusedProject,
  selectProjectDecisions,
  selectSelectedProject,
  selectSkippedKeys,
  selectWeightFilter,
  type NeedsUiState,
  type ResolvedDecisionEntry,
} from "./store";

const groupings: readonly { value: NeedsGroupingPreference; label: string }[] = [
  { value: "project", label: "By project" },
  { value: "when", label: "By time" },
];

/**
 * Needs you Focus & Project-Blocked Triage Screen:
 * - Active-only horizontal Project Filter pills (`All (N)` + only projects with open asks)
 * - 4-way Decision-Weight segmented filter (`All · Quick · Choices · Only you`)
 * - Project-blocked default ordering (`Blocking now` at top, then grouped by project with tap-to-focus) + `Later` folded
 * - Project Focus Mode with live progress, `"M other projects parked"` switcher, single-card thumb-reach deck, and
 *   Zeigarnik `<Project> is clear` closure screen (`Continue to next project` / `Done for now`).
 */
export function NeedsYouScreen() {
  const { colors, radius, spacing } = useTheme();
  const state = useEmberhutState();
  const pull = usePullRefresh(state.refetch);
  const gone = useActions(selectActionGone);
  const offline = useConnection(offlineReason);
  const grouping = usePrefs(selectNeedsGrouping);
  const setGrouping = usePrefs(selectSetNeedsGrouping);

  const selectedProject = useNeedsUi(selectSelectedProject);
  const focusedProject = useNeedsUi(selectFocusedProject);
  const focusedInitialTotal = useNeedsUi(selectFocusedInitialTotal);
  const weightFilter = useNeedsUi(selectWeightFilter);
  const deckIndex = useNeedsUi(selectDeckIndex);
  const skippedKeys = useNeedsUi(selectSkippedKeys);

  const closureKey = focusedProject ?? (selectedProject !== "all" ? selectedProject : null);
  const selectClosureDecisions = useCallback((s: NeedsUiState) => selectProjectDecisions(s, closureKey), [closureKey]);
  const resolvedDecisions = useNeedsUi(selectClosureDecisions);

  const [laterOpen, setLaterOpen] = useState(false);
  const navigation = useNavigation();

  const agentName = agentDisplayName(state.data);
  const built = useMemo(() => buildNeedsItems(state.data, gone), [state.data, gone]);
  const pills = useMemo(() => activeProjectPills(built.active, weightFilter), [built.active, weightFilter]);
  const allPills = useMemo(() => activeProjectPills(built.active, "all"), [built.active]);
  const view = useMemo(
    () =>
      projectBlockedView(built.active, built.later, {
        selectedProject,
        focusedProject,
        weightFilter,
        skippedKeys,
      }),
    [built.active, built.later, selectedProject, focusedProject, weightFilter, skippedKeys],
  );

  const parked = useMemo(
    () => (closureKey ? parkedProjectsSummary(built.active, closureKey) : { projectCount: 0, itemCount: 0, projects: [] }),
    [closureKey, built.active],
  );
  const nextProject = useMemo(() => (closureKey ? nextProjectAfter(built.active, closureKey) : null), [closureKey, built.active]);

  const whenSections = useMemo(() => {
    const order: When[] = ["today", "week", "month"];
    return order.map((when) => ({ when, items: view.visibleActive.filter((it) => it.when === when) })).filter((g) => g.items.length > 0);
  }, [view.visibleActive]);

  if (!state.data) {
    return (
      <Screen>
        {state.isError && offline ? (
          <ErrorState message={offline} onRetry={() => inBackground(state.refetch(), "NeedsYouScreen: refetch")} />
        ) : (
          <Loading label="Reaching Emberhut" />
        )}
      </Screen>
    );
  }

  const projectNameFor = (key: string): string => {
    if (key === "other") return "Other";
    return state.data.projects?.find((p) => String(p.id) === key)?.name ?? key;
  };

  const ui = needsUiStore.getState();
  const byProject = grouping !== "when";
  const hiddenProjects = state.data.ui?.hideProjects === true;
  const approvals = state.data.approvals ?? [];
  const waitingApprovals = approvalGroups(approvals).yours.length;
  const approvalsForOthers = built.approvalsForOthers;

  const isFocused = focusedProject !== null;
  const focusedCleared = isFocused && !allPills.some((p) => p.key === focusedProject);
  const filteredCleared = !isFocused && selectedProject !== "all" && !allPills.some((p) => p.key === selectedProject);
  const showClosure = focusedCleared || filteredCleared;

  const handleEnterFocus = (projectKey: string) => {
    const total = allPills.find((p) => p.key === projectKey)?.count ?? 0;
    ui.enterProjectFocus(projectKey, total);
  };

  const handleResolved = (projectKey: string, entry: ResolvedDecisionEntry) => {
    ui.recordResolved(projectKey, entry);
  };

  const selectedFilterCount =
    selectedProject !== "all" ? (allPills.find((p) => p.key === selectedProject)?.count ?? 0) : built.active.length;

  const clampedDeckIdx = view.visibleActive.length > 0 ? Math.min(deckIndex, view.visibleActive.length - 1) : 0;
  const focusedItem: NeedsItem | null = isFocused ? (view.visibleActive[clampedDeckIdx] ?? null) : null;

  const renderCard = (item: NeedsItem, opts: { showProject?: boolean; tierDeadline?: boolean; focusMode?: boolean } = {}) => (
    <NeedsCard
      key={item.itemKey}
      item={item}
      agentName={agentName}
      stateData={state.data}
      showProject={opts.showProject ?? !(hiddenProjects && !byProject)}
      tierDeadline={opts.tierDeadline}
      focusMode={opts.focusMode}
      onResolved={handleResolved}
      onSkip={opts.focusMode ? () => ui.skipItem(item.itemKey) : undefined}
    />
  );

  const approvalsRow =
    approvalsForOthers.length > 0 || (built.active.length === 0 && approvals.length > 0) ? (
      <ApprovalsRow approvals={approvals} onPress={() => navigation.navigate("Approvals")} />
    ) : null;

  if (built.active.length === 0 && built.later.length === 0 && !showClosure) {
    return (
      <Screen scroll {...pull}>
        {approvalsRow}
        {waitingApprovals > 0 ? null : (
          <EmptyState
            icon="checkmark-circle-outline"
            title="Nothing needs you"
            message={`When ${agentName} needs a decision, or something only you can do, it shows here.`}
          />
        )}
      </Screen>
    );
  }

  return (
    <Screen scroll {...pull}>
      <View style={[styles.topStrip, { gap: spacing.sm }]}>
        <View style={[styles.topLeft, { gap: spacing.xs }]}>
          <Chip
            label={isFocused ? `${view.visibleActive.length} in focus` : `${built.active.length} active`}
            tone={built.active.length > 0 ? "needsYou" : "muted"}
            strong={built.active.length > 0}
          />
          <Chip label={agentName} tone="working" icon="flame-outline" />
        </View>
        {!isFocused && selectedProject !== "all" && !filteredCleared ? (
          <Pressable
            testID="header-focus-project"
            onPress={() => handleEnterFocus(selectedProject)}
            accessibilityRole="button"
            accessibilityLabel={`Focus ${projectNameFor(selectedProject)}`}
            style={({ pressed }) => [
              styles.focusTrigger,
              {
                borderRadius: radius.pill,
                paddingHorizontal: spacing.md,
                backgroundColor: colors.accentSoft,
                borderColor: `${colors.accent}55`,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Icon name="albums-outline" size={14} color={colors.accent} />
            <Text variant="footnote" weight="600" tone="accent">
              Focus ({selectedFilterCount})
            </Text>
          </Pressable>
        ) : null}
      </View>

      <ProjectFilterBar
        pills={pills}
        totalCount={pills.reduce((sum, p) => sum + p.count, 0)}
        selectedProject={selectedProject}
        focusedProject={focusedProject}
        onSelectProject={(key) => ui.setSelectedProject(key)}
        onFocusProject={handleEnterFocus}
      />

      <WeightFilterBar value={weightFilter} onChange={(w) => ui.setWeightFilter(w)} />

      {!isFocused && built.active.length > 0 ? (
        <Segmented options={groupings} value={byProject ? "project" : "when"} onChange={setGrouping} accessibilityLabel="Group Needs you" />
      ) : null}

      {isFocused ? (
        <ProjectFocusBanner
          projectName={projectNameFor(focusedProject)}
          remainingCount={allPills.find((p) => p.key === focusedProject)?.count ?? 0}
          initialTotal={focusedInitialTotal}
          parked={parked}
          onSwitchProject={handleEnterFocus}
          onExitFocus={() => ui.exitProjectFocus()}
        />
      ) : null}

      {showClosure && closureKey ? (
        <ProjectClosureCard
          projectName={projectNameFor(closureKey)}
          agentName={agentName}
          resolvedDecisions={resolvedDecisions}
          laterCount={built.later.filter((it) => it.projectKey === closureKey).length}
          parked={parked}
          nextProject={nextProject}
          onContinueNext={handleEnterFocus}
          onDone={() => ui.exitProjectFocus()}
        />
      ) : isFocused ? (
        focusedItem ? (
          <View style={{ gap: spacing.sm }}>
            {view.visibleActive.length > 1 ? (
              <View style={[styles.deckHeader, { paddingHorizontal: spacing.xs }]}>
                <Text variant="footnote" tone="secondary" style={styles.tnums}>
                  Card {clampedDeckIdx + 1} of {view.visibleActive.length}
                </Text>
                <View style={[styles.deckArrows, { gap: spacing.xs }]}>
                  <Pressable
                    onPress={() => ui.setDeckIndex((clampedDeckIdx - 1 + view.visibleActive.length) % view.visibleActive.length)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Previous card"
                    style={[styles.arrowBtn, { borderColor: colors.border, backgroundColor: colors.surface, borderRadius: radius.sm }]}
                  >
                    <Icon name="chevron-back" size={16} color={colors.text} />
                  </Pressable>
                  <Pressable
                    onPress={() => ui.setDeckIndex((clampedDeckIdx + 1) % view.visibleActive.length)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Next card"
                    style={[styles.arrowBtn, { borderColor: colors.border, backgroundColor: colors.surface, borderRadius: radius.sm }]}
                  >
                    <Icon name="chevron-forward" size={16} color={colors.text} />
                  </Pressable>
                </View>
              </View>
            ) : null}
            {renderCard(focusedItem, { showProject: true, tierDeadline: true, focusMode: true })}
          </View>
        ) : (
          <View
            style={[
              styles.emptyFilterBox,
              {
                borderRadius: radius.lg,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                padding: spacing.lg,
                gap: spacing.sm,
              },
            ]}
          >
            <Text weight="600">No items match this weight filter</Text>
            <Text variant="footnote" tone="secondary">
              Switch back to All to see the remaining asks in {projectNameFor(focusedProject)}.
            </Text>
            <Button label="Show all weights" variant="secondary" onPress={() => ui.setWeightFilter("all")} />
          </View>
        )
      ) : view.visibleActive.length === 0 && weightFilter !== "all" ? (
        <View
          style={[
            styles.emptyFilterBox,
            { borderRadius: radius.lg, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.lg, gap: spacing.sm },
          ]}
        >
          <Text weight="600">No items match this weight filter</Text>
          <Button label="Show all weights" variant="secondary" onPress={() => ui.setWeightFilter("all")} />
        </View>
      ) : byProject ? (
        <>
          {view.blockingNow.length > 0 ? (
            <View testID="blocking-now-section" style={{ gap: spacing.sm }}>
              <View style={styles.sectionBar}>
                <SectionHeading tone="danger">Blocking now · {view.blockingNow.length}</SectionHeading>
              </View>
              {view.blockingNow.map((item) => renderCard(item, { showProject: true, tierDeadline: true }))}
            </View>
          ) : null}

          {view.projectBlocks.map((block) => (
            <View key={block.key} testID={`project-block-${block.key}`} style={{ gap: spacing.sm }}>
              <View style={[styles.sectionBar, { gap: spacing.sm }]}>
                <View style={[styles.topLeft, { gap: spacing.xs, flex: 1 }]}>
                  <SectionHeading tone="needsYou">
                    {block.name} · {block.rows.length}
                  </SectionHeading>
                  {block.blockingCount > 0 ? (
                    <Text variant="caption" tone="tertiary">
                      +{block.blockingCount} blocking
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  testID={`focus-block-${block.key}`}
                  onPress={() => handleEnterFocus(block.key)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Focus ${block.name}`}
                  style={({ pressed }) => [
                    styles.focusMini,
                    {
                      borderRadius: radius.pill,
                      paddingHorizontal: spacing.sm,
                      backgroundColor: colors.accentSoft,
                      borderColor: `${colors.accent}44`,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <Icon name="albums-outline" size={12} color={colors.accent} />
                  <Text variant="caption" weight="600" tone="accent">
                    Focus
                  </Text>
                </Pressable>
              </View>
              {block.rows.map((item) => renderCard(item, { showProject: false, tierDeadline: true }))}
            </View>
          ))}
        </>
      ) : (
        whenSections.map((group) => (
          <View key={group.when} style={{ gap: spacing.sm }}>
            <SectionHeading tone="needsYou">
              {whenNames[group.when]} · {group.items.length}
            </SectionHeading>
            {group.items.map((item) => renderCard(item, { showProject: !hiddenProjects, tierDeadline: false }))}
          </View>
        ))
      )}

      {!isFocused && view.visibleLater.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <Section
            footer={
              hiddenProjects
                ? "More than a month out: not counted, so it waits quietly."
                : "More than a month out, or in a paused project: not counted, so it waits quietly."
            }
          >
            <FoldRow title={`Later · ${view.visibleLater.length}`} open={laterOpen} onToggle={() => setLaterOpen(!laterOpen)} />
          </Section>
          {laterOpen ? view.visibleLater.map((item) => renderCard(item, { showProject: true })) : null}
        </View>
      ) : null}

      {approvalsRow}
    </Screen>
  );
}

/** Pending approvals waiting on others (or full Approvals inspection entry). */
function ApprovalsRow({ approvals, onPress }: { approvals: readonly Approval[]; onPress: () => void }) {
  const summary = approvalsSummary(approvals);
  return (
    <Section title="Approvals" tone={summary.yours > 0 ? "needsYou" : "secondary"}>
      <ListRow
        key="approvals"
        icon="shield-checkmark-outline"
        iconWeight={summary.yours > 0 ? "duotone" : "regular"}
        title={summary.title}
        subtitle={summary.subtitle ?? undefined}
        trailing={summary.yours > 0 ? <Chip label={String(summary.yours)} tone="needsYou" strong /> : undefined}
        onPress={onPress}
      />
    </Section>
  );
}

const styles = StyleSheet.create({
  topStrip: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  topLeft: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  focusTrigger: { minHeight: 30, flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1 },
  focusMini: { minHeight: 26, flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1 },
  sectionBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  deckHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  deckArrows: { flexDirection: "row", alignItems: "center" },
  arrowBtn: { width: 32, height: 28, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  emptyFilterBox: { borderWidth: 1, alignItems: "flex-start" },
  tnums: { fontVariant: ["tabular-nums"] },
});
