import { useNavigation } from "@react-navigation/native";
import { useLayoutEffect, useMemo, useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { ApiError, taskKey, type EmberhutState, type Issue, type Project, type TaskFilter, type TaskSort, type TaskView } from "@/api";
import { EMBERHUT_DOWNLOAD_URL } from "@/config";
import { ConnectionPill } from "@/features/connection/ConnectionPill";
import { needsSummary } from "@/features/needsYou/model";
import { inBackground } from "@/log";
import type { TabScreenProps } from "@/navigation/types";
import { syncQueueStore } from "@/services";
import { selectActionGone } from "@/state/actions";
import { useActions, useConnection, useLite, usePrefs, useSession, useSyncQueue } from "@/state/hooks";
import { offlineReason } from "@/state/connection";
import { selectSetTaskLocus, selectTaskLocus } from "@/state/prefs";
import { useApplySettings, useEmberhutState, useTaskQuery, useTasks, useTaskViewChange } from "@/state/queries";
import type { QueuedCaptureItem } from "@/state/syncQueue";
import { useTheme } from "@/theme";
import {
  ActionSheet,
  Button,
  EmptyState,
  ErrorState,
  FoldRow,
  Icon,
  ListRow,
  Loading,
  Screen,
  Section,
  Text,
  TextField,
  usePullRefresh,
  type SheetAction,
} from "@/ui";
import { AreaRow } from "./AreaRow";
import { FilterBar } from "./FilterBar";
import {
  allPick,
  filterLabels,
  filterPills,
  isBoardSort,
  isChanged,
  isNarrowed,
  keepPick,
  listLine,
  pickView,
  SORTS,
  stripViews,
  suggestedName,
  unpinnedViews,
  viewLine,
  withoutPill,
  withValues,
  type FilterPill,
  type ListPick,
} from "./filters";
import { FilterSheet } from "./FilterSheet";
import { agentDisplayName, locusTabLabel, taskLocusCounts, type TaskLocus } from "./locus";
import { LocusBar, NeedsSummaryRow } from "./LocusBar";
import { flatTasks, subtasksOf, taskOverview } from "./model";
import { ParseCard } from "./ParseCard";
import { listedCount, planLists } from "./planView";
import { PlanTaskList, type NarrowedList } from "./PlanTaskList";
import { HealthChip, PriorityMark } from "./ProjectMarks";
import { SaveViewSheet } from "./SaveViewSheet";
import { TaskRow } from "./TaskRow";
import { useDebounced } from "./useDebounced";
import { useTaskPlans } from "./useTaskPlans";
import { ViewsStrip } from "./ViewsStrip";

/**
 * Your work by project, as the reference client's Projects list: Today (ranked by Emberhut), then each project with its areas and open
 * tasks, the projects with nothing open, tasks in no project, paused and archived projects, and your archived tasks
 * folded. What needs you has its own tab. A search runs over every task, done and archived ones too.
 *
 * While the server keeps task plans, Tasks is the work by where it stands, each task with its plan (PlanTaskList).
 */
export function TasksScreen({ navigation }: TabScreenProps<"Tasks">) {
  const { colors, spacing } = useTheme();
  const state = useEmberhutState();
  const pull = usePullRefresh(state.refetch);
  const offline = useConnection(offlineReason);
  const hasServer = useSession((s) => s.serverUrl !== null);
  const mobileFirstLite = useLite((s) => s.mobileFirstMode);
  const homeName = usePrefs((s) => s.homeDeviceName) ?? "Home";
  const queueItems = useSyncQueue((s) => s.items);
  const queuedTasks = useMemo(() => queueItems.filter((item) => item.kind === "task"), [queueItems]);
  const queueMode = !hasServer || offline !== null;
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const search = useDebounced(query.trim(), 300);
  const plans = useTaskPlans();
  const gone = useActions(selectActionGone);
  const locus = usePrefs(selectTaskLocus);
  const setLocus = usePrefs(selectSetTaskLocus);
  const views = state.data?.taskViews ?? [];
  const filters = useListFilters(views, state.data, (filter) => {
    if (filter.facets.some((f) => f.facet === "owner" && f.values.length > 0)) setLocus("all");
  });
  const agentName = agentDisplayName(state.data);
  const locusCounts = useMemo(() => taskLocusCounts(state.data, gone), [state.data, gone]);
  const needs = useMemo(() => needsSummary(state.data, gone), [state.data, gone]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable
          onPress={() => setAdding((a) => !a)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="New task"
          style={{ paddingHorizontal: spacing.lg }}
        >
          <Icon name="add" size={26} color={colors.accent} weight="bold" />
        </Pressable>
      ),
    });
  }, [navigation, colors.accent, spacing.lg]);
  // The large title is the view's name, the picked locus ("My Tasks" / "With <AgentName>"), or Tasks.
  const viewName = filters.view?.name ?? (locus !== "all" ? locusTabLabel(locus, agentName) : "Tasks");
  useLayoutEffect(() => {
    navigation.setOptions({ title: viewName });
  }, [navigation, viewName]);

  if (!state.data) {
    if (mobileFirstLite || !hasServer || offline !== null) {
      return (
        <Screen scroll {...pull}>
          <ConnectionPill onRetry={hasServer ? () => inBackground(state.refetch(), "TasksScreen: refetch") : undefined} />
          {adding ? <NewTask hidden queueMode homeName={homeName} onDone={() => setAdding(false)} /> : null}
          {queuedTasks.length > 0 ? <QueuedTasksSection items={queuedTasks} hasServer={hasServer} homeName={homeName} /> : null}
          {!adding && queuedTasks.length === 0 ? (
            <EmptyState
              icon="checkbox-outline"
              title={!hasServer ? "Capture tasks on your phone" : `${homeName} is asleep`}
              message={
                !hasServer
                  ? "Add tasks anytime. They stay saved on this phone and sync automatically once you link a computer."
                  : `Add tasks while ${homeName} sleeps. They sync automatically the moment ${homeName} wakes up.`
              }
              action={
                <View style={{ gap: spacing.sm, width: "100%" }}>
                  <Button label="Capture a task" icon="add" onPress={() => setAdding(true)} block />
                  {!hasServer ? (
                    <>
                      <Button
                        label="Link a computer"
                        icon="qr-code-outline"
                        variant="secondary"
                        onPress={() => navigation.navigate("AddServer", { role: "server" })}
                        block
                      />
                      <Button
                        label="Download for computer"
                        variant="plain"
                        onPress={() => inBackground(Linking.openURL(EMBERHUT_DOWNLOAD_URL), "TasksScreen: download")}
                      />
                    </>
                  ) : null}
                </View>
              }
            />
          ) : null}
        </Screen>
      );
    }
    return (
      <Screen>
        {state.isError && offline ? (
          <ErrorState message={offline} onRetry={() => inBackground(state.refetch(), "TasksScreen: refetch")} />
        ) : (
          <Loading label="Reaching Ember" />
        )}
      </Screen>
    );
  }
  // A server with views: the strip, the pills and a typed filter's offer.
  const withViews = plans && views.length > 0;
  const offer = withViews && search !== "" && filters.wordsOnly !== search;
  const handleLocusChange = (next: TaskLocus) => {
    setLocus(next);
    if (filters.pick.filter.facets.some((f) => f.facet === "owner")) {
      filters.apply(withValues(filters.pick.filter, "owner", []));
    }
  };
  const top = (
    <>
      <ConnectionPill onRetry={hasServer ? () => inBackground(state.refetch(), "TasksScreen: refetch") : undefined} />
      {adding && (
        <NewTask hidden={state.data.ui?.hideProjects === true} queueMode={queueMode} homeName={homeName} onDone={() => setAdding(false)} />
      )}
      {queuedTasks.length > 0 ? <QueuedTasksSection items={queuedTasks} hasServer={hasServer} homeName={homeName} /> : null}
      <LocusBar locus={locus} agentName={agentName} counts={locusCounts} onChange={handleLocusChange} />
      {withViews && filters.line ? (
        <Text variant="footnote" tone="secondary" style={{ marginTop: -spacing.xs, paddingHorizontal: spacing.xs }}>
          {filters.line}
        </Text>
      ) : null}
      <TextField
        value={query}
        onChangeText={setQuery}
        placeholder={withViews ? "Find a task, or type “website blocked”" : `Find a task: ${taskKey(212)} or its title`}
        accessibilityLabel="Find a task"
        returnKeyType="search"
        autoCorrect={false}
      />
      {withViews ? (
        <>
          <ViewsStrip
            views={stripViews(views)}
            all={listedCount(planLists(state.data, gone))}
            picked={filters.pick.view}
            onPick={filters.pickView}
            onMenu={filters.openMenu}
          />
          <FilterBar
            pills={filters.pills}
            sort={filters.pick.sort}
            onFilter={filters.openSheet}
            onRemove={filters.removePill}
            onClear={filters.clear}
            onSort={filters.openSort}
          />
        </>
      ) : null}
      {offer ? (
        <ParseCard
          text={search}
          labels={filters.labels}
          onApply={(filter) => {
            filters.apply(filter);
            setQuery("");
          }}
          onWords={() => filters.setWordsOnly(search)}
        />
      ) : null}
    </>
  );
  if (plans)
    return (
      <Screen padded={false} underBars>
        <PlanTaskList
          state={state.data}
          gone={gone}
          header={top}
          found={search ? <Found query={search} plans /> : null}
          footer={<ArchivedTasks plans />}
          needs={needs}
          narrowed={withViews ? filters.narrowed : null}
          locus={locus}
          agentName={agentName}
          onResetLocus={() => setLocus("all")}
          refreshing={pull.refreshing}
          onRefresh={pull.onRefresh}
        />
        {withViews ? <FilterSheets filters={filters} views={views} /> : null}
      </Screen>
    );
  return (
    <Screen scroll {...pull}>
      {top}
      {!search ? <NeedsSummaryRow needs={needs} onPress={() => navigation.navigate("Tabs", { screen: "NeedsYou" })} /> : null}
      {search ? <Found query={search} /> : <Lists state={state.data} gone={gone} locus={locus} agentName={agentName} />}
    </Screen>
  );
}

type Saving = { filter: TaskFilter; sort: TaskSort | null; renaming?: TaskView };

/** A second sheet waits for the first to go: iOS shows one modal at a time. */
const nextSheetMs = Platform.OS === "ios" ? 400 : 0;

/**
 * What the Tasks list is narrowed to (a view, the pills, an order), the server's answer to it, and the sheets and menus
 * that change it.
 */
function useListFilters(views: readonly TaskView[], state: EmberhutState | undefined, onFilterApplied?: (filter: TaskFilter) => void) {
  const [picked, setPick] = useState<ListPick>(allPick);
  const [sheet, setSheet] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [saving, setSaving] = useState<Saving | null>(null);
  const [menu, setMenu] = useState<TaskView | null>(null);
  const [wordsOnly, setWordsOnly] = useState<string | null>(null);
  const pick = keepPick(picked, views);
  const narrowing = views.length > 0 && isNarrowed(pick);
  const answer = useTaskQuery({ filter: pick.filter, sort: pick.sort, limit: 200 }, narrowing);
  const labels = filterLabels(answer.data?.facets, [], state ?? undefined);
  const view = views.find((v) => v.id === pick.view) ?? null;
  const changed = isChanged(pick, views);
  const narrowed: NarrowedList | null = narrowing
    ? {
        tasks: answer.data?.tasks ?? [],
        total: answer.data?.total ?? 0,
        line: listLine(answer.data?.total ?? 0, pick.sort),
        loading: answer.isPending,
        error: answer.isError && !answer.data ? answer.error.message : null,
      }
    : null;
  const line = view ? `${viewLine(view, labels)}${changed ? " Changed here." : ""}` : null;
  return {
    pick,
    view,
    labels,
    narrowed,
    line,
    wordsOnly,
    setWordsOnly,
    pills: filterPills(pick.filter, labels),
    pickView: (v: TaskView | null) => {
      if (v) onFilterApplied?.(v.filter);
      setPick(pickView(v));
    },
    apply: (filter: TaskFilter) => {
      onFilterApplied?.(filter);
      setPick({ view: null, filter, sort: pick.sort });
    },
    removePill: (pill: FilterPill) => setPick({ ...pick, filter: withoutPill(pick.filter, pill) }),
    clear: () => setPick({ ...pick, view: null, filter: { text: "", facets: [] } }),
    setSort: (sort: TaskSort | null) => setPick({ ...pick, sort }),
    show: (filter: TaskFilter, sort: TaskSort | null) => {
      setSheet(false);
      onFilterApplied?.(filter);
      setPick({ ...pick, filter, sort });
    },
    sheet,
    openSheet: () => setSheet(true),
    closeSheet: () => setSheet(false),
    sorting,
    openSort: () => setSorting(true),
    closeSort: () => setSorting(false),
    saving,
    startSave: (filter: TaskFilter, sort: TaskSort | null) => {
      setSheet(false);
      setTimeout(() => setSaving({ filter, sort }), nextSheetMs);
    },
    rename: (v: TaskView) => setSaving({ filter: v.filter, sort: v.sort ?? null, renaming: v }),
    saved: (v: TaskView) => {
      setSaving(null);
      setPick(pickView(v));
    },
    closeSave: () => setSaving(null),
    menu,
    openMenu: setMenu,
    closeMenu: () => setMenu(null),
    dropped: (id: string) => {
      if (pick.view === id) setPick({ ...pick, view: null });
    },
  };
}

type ListFilters = ReturnType<typeof useListFilters>;

/** The Filter sheet, the Sort menu, the Save view sheet and a saved view's long-press menu. */
function FilterSheets({ filters, views }: { filters: ListFilters; views: readonly TaskView[] }) {
  const change = useTaskViewChange();
  const menu = filters.menu;
  const sorts: SheetAction[] = SORTS.map((s) => {
    const on = s.value === "board" ? isBoardSort(filters.pick.sort) : filters.pick.sort === s.value;
    return {
      label: `${s.label === "Update" ? "Last update" : s.label === "Board" ? "Board order" : s.label}${on ? "  ✓" : ""}`,
      icon: on ? "checkmark" : undefined,
      onPress: () => filters.setSort(s.value === "board" ? null : s.value),
    };
  });
  const menuActions: SheetAction[] = menu
    ? [
        { label: "Rename", icon: "create-outline", onPress: () => filters.rename(menu) },
        {
          label: menu.pinned ? "Unpin" : "Pin to the top of Tasks",
          icon: "pin-outline",
          onPress: () => change.change.mutate({ id: menu.id, patch: { pinned: !menu.pinned } }),
        },
        {
          label: "Delete",
          icon: "trash-outline",
          destructive: true,
          onPress: () => change.drop.mutate(menu.id, { onSuccess: () => filters.dropped(menu.id) }),
        },
      ]
    : [];
  return (
    <>
      {filters.sheet ? (
        <FilterSheet
          visible
          filter={filters.pick.filter}
          sort={filters.pick.sort}
          saved={unpinnedViews(views)}
          onShow={filters.show}
          onSave={filters.startSave}
          onOpenView={(v) => {
            filters.closeSheet();
            filters.pickView(v);
          }}
          onClose={filters.closeSheet}
        />
      ) : null}
      <ActionSheet visible={filters.sorting} title="Sort by" actions={sorts} onClose={filters.closeSort} />
      <ActionSheet visible={menu !== null} title={menu?.name} actions={menuActions} onClose={filters.closeMenu} />
      {filters.saving ? (
        <SaveViewSheet
          filter={filters.saving.filter}
          sort={filters.saving.sort}
          labels={filters.labels}
          name={filters.saving.renaming?.name ?? suggestedName(filters.saving.filter, filters.labels)}
          renaming={filters.saving.renaming}
          onSaved={filters.saved}
          onClose={filters.closeSave}
        />
      ) : null}
    </>
  );
}

/** The lists without plans: by project, or one list while projects are hidden. */
function Lists({
  state,
  gone,
  locus,
  agentName,
}: {
  state: EmberhutState;
  gone: ReadonlySet<number>;
  locus: TaskLocus;
  agentName: string;
}) {
  return state.ui?.hideProjects ? (
    <FlatList state={state} gone={gone} locus={locus} agentName={agentName} />
  ) : (
    <ByProject state={state} gone={gone} locus={locus} agentName={agentName} />
  );
}

function ByProject({
  state,
  gone,
  locus,
  agentName,
}: {
  state: EmberhutState;
  gone: ReadonlySet<number>;
  locus: TaskLocus;
  agentName: string;
}) {
  const { spacing } = useTheme();
  const overview = taskOverview(state, gone, locus);
  const name = (pid: number | null | undefined) => state.projects?.find((p) => p.id === pid)?.name;
  const row = (task: Issue, project?: string | null) => (
    <TaskRow
      key={task.id}
      task={task}
      project={project}
      agentName={agentName}
      subtasks={task.sub ? subtasksOf(task.id, state, gone) : undefined}
    />
  );
  return (
    <>
      <Section title="Today">{overview.today.map((t) => row(t, name(t.pid)))}</Section>
      {overview.groups.map((group) => (
        <View key={group.project.id} style={{ gap: spacing.sm }}>
          <ProjectHeader project={group.project} />
          <Section>
            {group.areas.map((area) => (
              <AreaRow key={`a${area.id}`} area={area} />
            ))}
            {group.tasks.map((t) => row(t))}
          </Section>
        </View>
      ))}
      <ProjectList title="Nothing open" projects={overview.clear} />
      <Section title="No project">{overview.loose.map((t) => row(t))}</Section>
      <ProjectList title="Paused" projects={overview.paused} />
      <ProjectList title="Archived" projects={overview.archived} />
      <ArchivedTasks />
    </>
  );
}

/** Projects hidden (state.ui): one list, no project headers. */
function FlatList({
  state,
  gone,
  locus,
  agentName,
}: {
  state: EmberhutState;
  gone: ReadonlySet<number>;
  locus: TaskLocus;
  agentName: string;
}) {
  const { needs, today, rest } = flatTasks(state, gone, locus);
  const row = (task: Issue) => (
    <TaskRow key={task.id} task={task} agentName={agentName} subtasks={task.sub ? subtasksOf(task.id, state, gone) : undefined} />
  );
  return (
    <>
      <Section title="Needs you" tone="needsYou">
        {needs.map(row)}
      </Section>
      <Section title="Today">{today.map(row)}</Section>
      <Section title={today.length === 0 && needs.length === 0 ? "Open" : "The rest"}>{rest.map(row)}</Section>
      {needs.length + today.length + rest.length === 0 && <Text tone="secondary">Nothing open.</Text>}
      <ArchivedTasks />
    </>
  );
}

/** A project's header in the list: its priority, name, health and what it finished this week; it opens the project. */
function ProjectHeader({ project }: { project: Project }) {
  const { colors, spacing } = useTheme();
  const navigation = useNavigation();
  return (
    <Pressable
      onPress={() => navigation.navigate("Project", { id: project.id })}
      accessibilityRole="button"
      accessibilityLabel={`${project.name} project`}
      style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.xs, paddingTop: spacing.sm }}
    >
      <PriorityMark priority={project.priority} />
      <Text variant="headline" style={{ flexShrink: 1 }} numberOfLines={1}>
        {project.name}
      </Text>
      <HealthChip health={project.health} />
      <View style={{ flex: 1 }} />
      {project.doneWeek > 0 ? (
        <Text variant="footnote" tone="secondary">
          {project.doneWeek} done
        </Text>
      ) : null}
      <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
    </Pressable>
  );
}

function ProjectList({ title, projects }: { title: string; projects: Project[] }) {
  const navigation = useNavigation();
  return (
    <Section title={title}>
      {projects.map((p) => (
        <ListRow
          key={p.id}
          title={p.name}
          trailing={p.doneWeek > 0 ? <Text variant="footnote" tone="secondary">{`${p.doneWeek} done`}</Text> : undefined}
          onPress={() => navigation.navigate("Project", { id: p.id })}
        />
      ))}
    </Section>
  );
}

/** What you archived (put away for good), folded, from the server's whole list; each opens its page. */
export function ArchivedTasks({ plans = false }: { plans?: boolean }) {
  const [open, setOpen] = useState(false);
  const archived = useTasks({ archived: true, limit: 200 }, open);
  const gone = useActions(selectActionGone);
  return (
    <Section>
      <FoldRow key="fold" title="Archived tasks" open={open} onToggle={() => setOpen(!open)} />
      {open && !archived.data ? <ListRow key="loading" title="Looking…" /> : null}
      {open && archived.data?.length === 0 ? <ListRow key="none" title="Nothing archived." /> : null}
      {open ? archived.data?.filter((t) => !gone.has(t.id)).map((t) => <TaskRow key={t.id} task={t} plans={plans} />) : null}
    </Section>
  );
}

/** A search over every task, filtered by the server. */
export function Found({ query, plans = false }: { query: string; plans?: boolean }) {
  const found = useTasks({ q: query, limit: 50 });
  const gone = useActions(selectActionGone);
  const projects = useEmberhutState().data?.projects;
  if (found.isPending) return <Loading />;
  if (found.isError)
    return <ErrorState message={found.error.message} onRetry={() => inBackground(found.refetch(), "TasksScreen: refetch")} />;
  const tasks = found.data.filter((t) => !gone.has(t.id));
  if (tasks.length === 0) return <Text tone="secondary">No task matches “{query}”.</Text>;
  return (
    <Section title="Tasks">
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} project={projects?.find((p) => p.id === t.pid)?.name} plans={plans} />
      ))}
    </Section>
  );
}

function QueuedTasksSection({ items, hasServer, homeName }: { items: readonly QueuedCaptureItem[]; hasServer: boolean; homeName: string }) {
  const { colors, spacing } = useTheme();
  const hasFailed = items.some((item) => item.status === "failed");
  const destination = hasServer ? homeName : "your Home computer";
  return (
    <Section
      title={`Queued for ${destination}`}
      count={items.length}
      footer={
        hasServer
          ? `Stored safely on this phone and flushed automatically when ${homeName} wakes.`
          : "Stored safely on this phone until you link a Home computer."
      }
    >
      {items.map((item) => (
        <View
          key={item.id}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.sm + 2,
          }}
        >
          <Icon
            name={item.status === "failed" ? "warning-outline" : "time-outline"}
            size={18}
            color={item.status === "failed" ? colors.danger : colors.warning}
          />
          <View style={{ flex: 1 }}>
            <Text variant="callout" numberOfLines={2}>
              {item.text}
            </Text>
            <Text variant="caption" tone={item.status === "failed" ? "danger" : "secondary"}>
              {item.status === "syncing"
                ? `Syncing to ${destination}…`
                : item.status === "failed"
                  ? (item.lastError ?? "Refused by server")
                  : hasServer
                    ? `Waiting for ${homeName}`
                    : "Waiting for Home computer"}
            </Text>
          </View>
          <Pressable
            onPress={() => syncQueueStore.getState().remove(item.id)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove queued task ${item.text}`}
          >
            <Icon name="close" size={16} color={colors.textTertiary} />
          </Pressable>
        </View>
      ))}
      {hasFailed ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
          <Button
            label="Retry failed tasks"
            variant="secondary"
            onPress={() => inBackground(syncQueueStore.getState().retryFailed(), "TasksScreen: retryFailed")}
          />
        </View>
      ) : null}
    </Section>
  );
}

/** A new task of yours; creates immediately when Home answers, or queues durably on-device while asleep/unpaired. */
function NewTask({ hidden, queueMode, homeName, onDone }: { hidden: boolean; queueMode: boolean; homeName: string; onDone: () => void }) {
  const { spacing } = useTheme();
  const [title, setTitle] = useState("");
  const apply = useApplySettings();
  const ready = title.trim() !== "" && !apply.isPending;
  const add = () => {
    // The keyboard's Enter too: nothing to add, or one already on its way.
    const trimmed = title.trim();
    if (!ready || trimmed === "") return;
    if (queueMode) {
      syncQueueStore.getState().enqueue("task", trimmed);
      setTitle("");
      onDone();
      return;
    }
    apply.mutate(
      { taskCreate: trimmed },
      {
        onSuccess: () => {
          setTitle("");
          onDone();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.unreachable) {
            syncQueueStore.getState().enqueue("task", trimmed);
            setTitle("");
            onDone();
          }
        },
      },
    );
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <TextField
        value={title}
        onChangeText={setTitle}
        placeholder="What needs doing?"
        accessibilityLabel="New task's title"
        autoFocus
        onSubmitEditing={add}
      />
      <Text variant="footnote" tone="secondary">
        {queueMode
          ? `Saves on this phone and syncs to ${homeName} when it wakes.`
          : hidden
            ? "It's yours."
            : "It's yours. Ember puts it in a project."}
      </Text>
      {apply.isError && !(apply.error instanceof ApiError && apply.error.unreachable) ? (
        <Text variant="footnote" tone="danger">
          Not added: {apply.error.message}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Button label={queueMode ? "Queue task" : "Add"} onPress={add} disabled={!ready} loading={apply.isPending} />
        <Button label="Cancel" variant="plain" onPress={onDone} />
      </View>
    </View>
  );
}
