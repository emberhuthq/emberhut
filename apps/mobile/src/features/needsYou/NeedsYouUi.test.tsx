import { createRequire } from "node:module";
import { createContext, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ASSISTANT, taskKey, type Approval, type EmberhutState, type Issue, type Project, type WorkRow } from "@/api";
import { buildNeedsItems, type DecisionWeight } from "./model";
import { NeedsCard } from "./NeedsCard";
import { NeedsYouScreen } from "./NeedsYouScreen";
import { FiltersSheet, NeedsTopBar, ProjectClosureCard, ProjectStacksSheet, WeightFilterBar } from "./ProjectFocusChrome";
import { createNeedsUiStore, type NeedsViewMode } from "./store";
import { UndoToast } from "./UndoToast";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }),
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 1,
    absoluteFill: {},
  },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  ScrollView: ({ children, horizontal, testID }: { children?: ReactNode; horizontal?: boolean; testID?: string }) => (
    <div data-testid={testID} data-scroll-dir={horizontal ? "horizontal" : "vertical"}>
      {children}
    </div>
  ),
  FlatList: <T,>({
    data,
    renderItem,
    keyExtractor,
    testID,
    pagingEnabled,
    snapToInterval,
  }: {
    data: readonly T[];
    renderItem: (info: { item: T; index: number }) => ReactNode;
    keyExtractor?: (item: T, index: number) => string;
    testID?: string;
    pagingEnabled?: boolean;
    snapToInterval?: number;
  }) => (
    <div data-testid={testID} data-paging={String(Boolean(pagingEnabled))} data-snap-interval={snapToInterval}>
      {data.map((item, index) => (
        <div key={keyExtractor ? keyExtractor(item, index) : index}>{renderItem({ item, index })}</div>
      ))}
    </div>
  ),
  RefreshControl: () => null,
  Pressable: ({ children, testID, accessibilityLabel }: { children?: ReactNode; testID?: string; accessibilityLabel?: string }) => (
    <button type="button" data-testid={testID} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  ActivityIndicator: () => <span data-spinner="true" />,
  Animated: {
    Value: class {
      interpolate() {
        return "0%";
      }
      setValue() {}
    },
    timing: () => ({ start: () => undefined, stop: () => undefined }),
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  Easing: { linear: (v: number) => v },
}));

vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
  selectionAsync: vi.fn(async () => undefined),
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
}));

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => undefined),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), push: vi.fn() }),
}));

vi.mock("@tanstack/react-query", () => ({
  QueryClient: class {},
  useQueryClient: () => ({ setQueryData: vi.fn(), invalidateQueries: vi.fn(async () => undefined) }),
}));

vi.mock("@/features/files/ServerImage", () => ({
  ServerImage: ({ path }: { path: string }) => <img src={path} alt="" />,
}));

vi.mock("@/features/tasks/DeadlineChip", () => ({
  DeadlineChip: ({ day }: { day?: string | null }) => (day ? <span data-deadline={day}>{day}</span> : null),
}));

vi.mock("@/log", () => ({
  inBackground: vi.fn(),
}));

vi.mock("@/services", () => ({
  actionsStore: { getState: () => ({ decide: vi.fn(), later: vi.fn(), archive: vi.fn(), undo: vi.fn(), dismiss: vi.fn() }) },
  api: { approvals: { decide: vi.fn(async () => ({})) } },
  needsUiStore: { getState: () => createNeedsUiStore().getState() },
  prefsStore: { getState: () => ({ setRoom: vi.fn() }) },
}));

vi.mock("@/theme", () => ({
  minTap: 44,
  monoFont: "monospace",
  useTheme: () => ({
    scheme: "dark",
    colors: {
      background: "#0B0C0E",
      surface: "#111215",
      surfaceRaised: "#181A1F",
      border: "#262830",
      text: "#F2F3F5",
      textSecondary: "#9BA1AE",
      textTertiary: "#858C9B",
      accent: "#818CF8",
      accentSoft: "#262A44",
      onAccent: "#0B0C0E",
      primary: "#5E6AD2",
      onPrimary: "#FFFFFF",
      danger: "#F87171",
      warning: "#F59E0B",
      done: "#4ADE80",
      needsYou: "#818CF8",
      working: "#60A5FA",
      info: "#60A5FA",
      running: "#F59E0B",
      track: "#181A1F",
      raised: "#262A44",
      raisedEdge: "#3B4268",
    },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  }),
}));

vi.mock("@/ui", () => ({
  ActionSheet: () => null,
  Button: ({ label }: { label: string }) => <button type="button">{label}</button>,
  Chip: ({ label }: { label: string }) => <span data-chip={label}>{label}</span>,
  EmptyState: ({ title }: { title: string }) => <div data-empty={title}>{title}</div>,
  ErrorState: ({ message }: { message: string }) => <div>{message}</div>,
  FoldRow: ({ title }: { title: string }) => <div data-fold={title}>{title}</div>,
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  ListRow: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <div data-listrow={title}>
      {title}
      {subtitle ? ` · ${subtitle}` : ""}
    </div>
  ),
  Loading: ({ label }: { label: string }) => <div>{label}</div>,
  ProgressBar: ({ label }: { label?: string }) => <div role="progressbar" aria-label={label} />,
  Screen: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
  Section: ({ title, children }: { title?: string; children?: ReactNode }) => (
    <section>
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  ),
  SectionHeading: ({ children }: { children?: ReactNode }) => <h3>{children}</h3>,
  Segmented: ({ options, value }: { options: readonly { value: string; label: string }[]; value: string }) => (
    <div data-segmented={value}>{options.map((o) => o.label).join(",")}</div>
  ),
  Sheet: ({
    visible,
    title,
    left,
    right,
    children,
  }: {
    visible: boolean;
    title: string;
    left?: { label: string };
    right?: { label: string };
    children?: ReactNode;
  }) =>
    visible ? (
      <div data-sheet={title}>
        {left?.label}
        {children}
        {right?.label}
      </div>
    ) : null,
  Text: ({ children, testID }: { children?: ReactNode; testID?: string }) => <span data-testid={testID}>{children}</span>,
  TranslucentBars: createContext(true),
  useBarInsets: () => ({ top: 0, bottom: 83 }),
  usePullRefresh: () => ({ refreshing: false, onRefresh: vi.fn() }),
}));

const now = new Date("2026-12-04T06:00:00Z");

const mockState = vi.hoisted(() => ({
  toast: null as {
    id: number;
    task: number;
    text: string;
    warn: boolean;
    sending: boolean;
    failed: boolean;
    startedAt: number;
    durationMs: number;
  } | null,
  gone: new Set<number>(),
  emberState: undefined as EmberhutState | undefined,
  focusedProject: null as string | null,
  viewMode: "deck" as NeedsViewMode,
  weightFilter: "all" as DecisionWeight,
  grouping: "project" as "project" | "when",
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div data-safe-area="true">{children}</div>,
  useSafeAreaInsets: () => ({ top: 59, right: 0, bottom: 34, left: 0 }),
}));

vi.mock("@/state/connection", () => ({
  offlineReason: () => null,
}));

vi.mock("@/state/queries", () => ({
  useEmberhutState: () => ({ data: mockState.emberState, isError: false, refetch: vi.fn(async () => undefined) }),
}));

vi.mock("@/state/hooks", () => ({
  useActions: (sel: (s: { toast: typeof mockState.toast; gone: ReadonlySet<number>; sending: ReadonlySet<number> }) => unknown) =>
    sel({ toast: mockState.toast, gone: mockState.gone, sending: new Set() }),
  useConnection: () => null,
  usePrefs: (sel: (s: { needsGrouping: string; setNeedsGrouping: () => void }) => unknown) =>
    sel({ needsGrouping: mockState.grouping, setNeedsGrouping: () => undefined }),
  useNeedsUi: (sel: (s: ReturnType<ReturnType<typeof createNeedsUiStore>["getState"]>) => unknown) => {
    const store = createNeedsUiStore();
    if (mockState.focusedProject) store.getState().enterProjectFocus(mockState.focusedProject, 1);
    store.getState().setViewMode(mockState.viewMode);
    store.getState().setWeightFilter(mockState.weightFilter);
    return sel(store.getState());
  },
}));

describe("NeedsCard 4 typed gates, 3 risk tiers, horizontal Choose carousel & Pinned Thumb Dock", () => {
  const projects: Project[] = [
    { id: 1, name: "Emberhut", priority: 1, kind: "deliverable", hard: false, status: "active", open: 3, doneWeek: 0, hoursLeft: 0 },
    { id: 2, name: "Launch", priority: 2, kind: "deliverable", hard: false, status: "active", open: 1, doneWeek: 0, hoursLeft: 0 },
  ];

  it("enforces Tier 3 1.2s hold-to-confirm inside both List and Deck Pinned Thumb Dock", () => {
    const approval: Approval = {
      id: 7,
      agent: "ops",
      kind: "payment",
      target: "Hetzner CX22",
      summary: "Provision EU server (€4.59/mo)",
      payloadHash: "8f4e2a1c90b7d3188f4e2a1c90b7d3188f4e2a1c90b7d3188f4e2a1c90b7d318",
      approver: "owner",
      waitsOnOwner: true,
      amountCents: 459,
      amountCurrency: "EUR",
      state: "pending",
      createdAt: "2026-12-04T05:50:00Z",
    };
    const state = { projects, issues: [], working: [], approvals: [approval] } as unknown as EmberhutState;
    const item = buildNeedsItems(state, new Set(), now).active[0]!;

    const deckHtml = renderToStaticMarkup(<NeedsCard layout="deck" item={item} agentName="Nova" onSkip={() => undefined} />);
    expect(deckHtml).toContain('data-testid="thumb-dock-approval:7"');
    expect(deckHtml).toContain('data-testid="tier3-hold-btn"');
    expect(deckHtml).toContain("Hold to approve");
    expect(deckHtml).toContain("1.2s");
    expect(deckHtml).toContain("4.59 EUR");
    expect(deckHtml).not.toContain(">Approve</button>");
    expect(deckHtml).toContain("Reject");
    expect(deckHtml).toContain("Skip");
    expect(deckHtml).toContain("Evidence");
    expect(deckHtml).toContain("Open");

    const listHtml = renderToStaticMarkup(<NeedsCard item={item} agentName="Nova" />);
    expect(listHtml).toContain("Show evidence &amp; details");
  });

  it("renders Tier 2 Approve outbound draft preview with Copy + Edit in Pinned Thumb Dock", () => {
    const issue: Issue = {
      id: 41,
      key: taskKey(41),
      title: "Send launch update",
      owner: ASSISTANT,
      status: "waiting",
      priority: 1,
      today: true,
      pid: 2,
      updated: "2026-12-04T05:55:00Z",
      decision: {
        question: "Send this update to the team?",
        options: ["Send it", "Skip"],
        draft: "Friday beta build is ready for testing.",
        context: "Team waits for the TestFlight link.",
        brief: ["Build signed", "Notes checked"],
      },
    };
    const row: WorkRow = {
      id: "t41",
      kind: "task",
      task: 41,
      pid: 2,
      title: issue.title,
      who: "Nova",
      state: "waiting",
      need: "approve",
      action: "Send launch update",
      draft: true,
      checked: "2026-12-04T05:55:00Z",
    };
    const state = { projects, issues: [issue], working: [row] } as unknown as EmberhutState;
    const item = buildNeedsItems(state, new Set(), now).active[0]!;
    const html = renderToStaticMarkup(<NeedsCard layout="deck" cardWidth={369} item={item} agentName="Nova" onSkip={() => undefined} />);

    expect(html).toContain("Drafted by Nova");
    expect(html).toContain("Friday beta build is ready for testing.");
    expect(html).toContain("Copies draft to clipboard and sends your approval");
    expect(html).toContain('data-testid="thumb-dock-task:t41"');
    expect(html).toContain("Send it");
    expect(html).toContain("Later");
    expect(html).toContain("Skip");
    expect(html).toContain("Copy");
    expect(html).toContain("Edit");
    expect(html).toContain('data-testid="evidence-toggle-task:t41"');
  });

  it("renders horizontal Choose carousel with Recommended badge, Take Over handoff, and Verify audit gates in Deck mode", () => {
    const chooseIssue: Issue = {
      id: 42,
      key: taskKey(42),
      title: "Pick app icon",
      owner: ASSISTANT,
      status: "waiting",
      priority: 1,
      today: true,
      pid: 2,
      updated: "2026-12-04T05:55:00Z",
      decision: {
        question: "Pick icon variant",
        options: ["Hearth Squircle", "Mono Glyph"],
        recommend: 0,
        choices: [
          { label: "Hearth Squircle", title: "Hearth Squircle", why: "Crisp at 16px", fields: [{ k: "Style", v: "Obsidian" }] },
          { label: "Mono Glyph", title: "Mono Glyph", why: "Minimal silhouette" },
        ],
      },
    };
    const handoffIssue: Issue = {
      id: 43,
      key: taskKey(43),
      title: "Complete 2FA sign-in",
      owner: ASSISTANT,
      status: "waiting",
      priority: 1,
      today: true,
      pid: 1,
      updated: "2026-12-04T05:55:00Z",
      decision: {
        question: "Sign in via passkey",
        options: ["Done"],
        kind: "do",
        brief: ["Opened console login", "Staged SSH key"],
        context: "Hardware passkey required.",
      },
    };
    const verifyIssue: Issue = {
      id: 44,
      key: taskKey(44),
      title: "Review release notes before publishing",
      owner: ASSISTANT,
      status: "waiting",
      priority: 2,
      today: false,
      pid: 1,
      updated: "2026-12-04T05:55:00Z",
      decision: {
        question: "Review v0.1.0 release notes before publishing",
        options: ["Publish release"],
      },
    };
    const state = {
      projects,
      issues: [chooseIssue, handoffIssue, verifyIssue],
      working: [
        {
          id: "t42",
          kind: "task",
          task: 42,
          pid: 2,
          title: chooseIssue.title,
          who: "Nova",
          state: "waiting",
          need: "choose",
          action: "Pick app icon",
          checked: "2026-12-04T05:55:00Z",
        },
        {
          id: "t43",
          kind: "task",
          task: 43,
          pid: 1,
          title: handoffIssue.title,
          who: "Nova",
          state: "waiting",
          need: "do",
          action: "Complete 2FA sign-in",
          checked: "2026-12-04T05:55:00Z",
        },
        {
          id: "t44",
          kind: "task",
          task: 44,
          pid: 1,
          title: verifyIssue.title,
          who: "Nova",
          state: "waiting",
          need: "approve",
          action: "Review release notes before publishing",
          checked: "2026-12-04T05:55:00Z",
        },
      ],
    } as unknown as EmberhutState;
    const built = buildNeedsItems(state, new Set(), now);

    const chooseHtml = renderToStaticMarkup(
      <NeedsCard layout="deck" cardWidth={369} item={built.active.find((i) => i.gate === "choose")!} agentName="Nova" />,
    );
    expect(chooseHtml).toContain('data-scroll-dir="horizontal"');
    expect(chooseHtml).toContain("Swipe options · 1 of 2");
    expect(chooseHtml).toContain("Recommended");
    expect(chooseHtml).toContain("Hearth Squircle");
    expect(chooseHtml).toContain("Confirm · Hearth Squircle");

    const handoffHtml = renderToStaticMarkup(
      <NeedsCard layout="deck" item={built.active.find((i) => i.gate === "handoff")!} agentName="Nova" />,
    );
    expect(handoffHtml).toContain("Take Over");
    expect(handoffHtml).toContain("Opened console login");

    const verifyHtml = renderToStaticMarkup(
      <NeedsCard layout="deck" item={built.active.find((i) => i.gate === "verify")!} agentName="Nova" />,
    );
    expect(verifyHtml).toContain("Verify");
    expect(verifyHtml).toContain("Ready to verify");
  });
});

describe("NeedsTopBar, ProjectStacksSheet, FiltersSheet, and full-height ProjectClosureCard", () => {
  it("renders compact 1-row top chrome with project picker pill, counter, mode toggle, and filter badge", () => {
    const html = renderToStaticMarkup(
      <NeedsTopBar
        activeProjectKey="1"
        activeProjectName="Garden"
        activeCount={3}
        hasBlocking
        isFocused
        currentIndex={0}
        totalCards={3}
        viewMode="deck"
        activeFilterCount={2}
        onOpenProjects={() => undefined}
        onToggleViewMode={() => undefined}
        onOpenFilters={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="needs-top-bar"');
    expect(html).toContain('data-testid="project-picker-pill"');
    expect(html).toContain("Garden");
    expect(html).toContain("· 3");
    expect(html).toContain('data-testid="deck-counter"');
    expect(html).toContain("1 / 3");
    expect(html).toContain('data-testid="view-mode-toggle"');
    expect(html).toContain('data-testid="filters-trigger"');
    expect(html).toContain('data-testid="filters-badge"');
    expect(html).toContain(">2<");
  });

  it("renders Apple Wallet stacked project cards and FiltersSheet options", () => {
    const projects = [
      { key: "1", name: "Garden", count: 3, blockingCount: 2, todayCount: 2, hasBlocking: true, hasToday: true, priority: 1 },
      { key: "2", name: "Studio", count: 1, blockingCount: 0, todayCount: 0, hasBlocking: false, hasToday: false, priority: 2 },
    ];
    const parked = {
      projectCount: 1,
      itemCount: 1,
      projects: [projects[1]!],
    };

    const stacksHtml = renderToStaticMarkup(
      <ProjectStacksSheet
        visible
        onClose={() => undefined}
        projects={projects}
        totalActiveCount={4}
        totalBlockingCount={2}
        focusedProject="1"
        selectedProject="1"
        parked={parked}
        onSelectAll={() => undefined}
        onFocusProject={() => undefined}
      />,
    );
    expect(stacksHtml).toContain('data-sheet="Projects"');
    expect(stacksHtml).toContain('data-testid="project-stack-all"');
    expect(stacksHtml).toContain('data-testid="project-stack-1"');
    expect(stacksHtml).toContain('data-testid="project-stack-2"');
    expect(stacksHtml).toContain("3 open");
    expect(stacksHtml).toContain("2 blocking");
    expect(stacksHtml).toContain("Focused");
    expect(stacksHtml).toContain("1 other project parked (1 item)");

    const filtersHtml = renderToStaticMarkup(
      <FiltersSheet
        visible
        onClose={() => undefined}
        viewMode="deck"
        onChangeViewMode={() => undefined}
        weightFilter="quick"
        onChangeWeight={() => undefined}
        grouping="project"
        onChangeGrouping={() => undefined}
        onReset={() => undefined}
        laterItems={[
          {
            itemKey: "task:t99",
            kind: "task",
            projectKey: "2",
            projectName: "Studio",
            projectPriority: 2,
            when: "later",
            blocking: false,
            gate: "approve",
            tier: 2,
            weight: "quick",
            headline: "Future check",
            whyNow: null,
            stale: false,
            askedAt: null,
            decideBy: "2027-02-01",
            keyLabel: taskKey(99),
            row: { id: "t99", kind: "task", task: 99, title: "Future check", who: "Nova", state: "waiting" },
            issue: null,
            targetIssue: null,
            answers: null,
            choiceDecision: null,
          },
        ]}
        laterExpanded
        onToggleLater={() => undefined}
        onOpenLaterItem={() => undefined}
      />,
    );
    expect(filtersHtml).toContain('data-sheet="Filters"');
    expect(filtersHtml).toContain("Deck,List");
    expect(filtersHtml).toContain("All,Quick,Choices,Only you");
    expect(filtersHtml).toContain("By project,By time");
    expect(filtersHtml).toContain("Later · 1");
    expect(filtersHtml).toContain("Future check");
  });

  it("renders full-height Zeigarnik closure screen with Continue to next project and Done for now", () => {
    const parked = {
      projectCount: 1,
      itemCount: 3,
      projects: [{ key: "2", name: "Studio", count: 3, blockingCount: 0, todayCount: 1, hasBlocking: false, hasToday: true, priority: 2 }],
    };
    const closureHtml = renderToStaticMarkup(
      <ProjectClosureCard
        projectName="Garden"
        agentName="Nova"
        resolvedDecisions={[
          { itemKey: "task:t1", taskId: 1, keyLabel: taskKey(1), headline: "Approve irrigation", outcome: "Approved", gate: "approve" },
        ]}
        laterCount={1}
        parked={parked}
        nextProject={parked.projects[0]!}
        onContinueNext={() => undefined}
        onDone={() => undefined}
        fullHeight={640}
      />,
    );
    expect(closureHtml).toContain('data-testid="project-closure-screen"');
    expect(closureHtml).toContain("Garden is clear");
    expect(closureHtml).toContain("Nothing remains blocking Nova in Garden");
    expect(closureHtml).toContain("Continue to next project: Studio (3)");
    expect(closureHtml).toContain("Done for now");
  });
});

describe("NeedsYouScreen Deck snap pager, List toggle, UndoToast, and Zeigarnik closure", () => {
  const sampleState = {
    emberName: { name: "Nova", custom: true, at: null },
    projects: [
      { id: 1, name: "Emberhut", priority: 1, kind: "deliverable", hard: false, status: "active", open: 2, doneWeek: 0, hoursLeft: 0 },
      { id: 2, name: "Launch", priority: 2, kind: "deliverable", hard: false, status: "active", open: 1, doneWeek: 0, hoursLeft: 0 },
    ],
    issues: [
      {
        id: 50,
        key: taskKey(50),
        title: "Approve release notes",
        owner: ASSISTANT,
        status: "waiting",
        priority: 1,
        today: true,
        pid: 1,
        updated: "2026-12-04T05:50:00Z",
        decision: { question: "Approve?", options: ["Approve"] },
      },
      {
        id: 51,
        key: taskKey(51),
        title: "Pick launch color",
        owner: ASSISTANT,
        status: "waiting",
        priority: 2,
        today: false,
        pid: 2,
        updated: "2026-12-04T05:45:00Z",
        decision: { question: "Pick?", options: ["Indigo", "Amber"] },
      },
    ],
    working: [
      {
        id: "t50",
        kind: "task",
        task: 50,
        pid: 1,
        title: "Approve release notes",
        who: "Nova",
        state: "waiting",
        need: "approve",
        action: "Approve release notes",
        checked: "2026-12-04T05:50:00Z",
      },
      {
        id: "t51",
        kind: "task",
        task: 51,
        pid: 2,
        title: "Pick launch color",
        who: "Nova",
        state: "waiting",
        need: "choose",
        action: "Pick launch color",
        checked: "2026-12-04T05:45:00Z",
      },
    ],
  } as unknown as EmberhutState;

  it("renders WeightFilterBar, UndoToast drain bar, and Deck vertical snap pager by default without stacked header rows", () => {
    const weightHtml = renderToStaticMarkup(<WeightFilterBar value="quick" onChange={() => undefined} />);
    expect(weightHtml).toContain("All,Quick,Choices,Only you");

    mockState.toast = {
      id: 1,
      task: 10,
      text: "Moved to next week",
      warn: false,
      sending: false,
      failed: false,
      startedAt: Date.now(),
      durationMs: 4000,
    };
    const toastHtml = renderToStaticMarkup(<UndoToast />);
    expect(toastHtml).toContain('data-testid="undo-toast"');
    expect(toastHtml).toContain("Moved to next week");
    expect(toastHtml).toContain("Reversible · Tap Undo to cancel");
    expect(toastHtml).toContain('data-testid="undo-toast-btn"');

    mockState.emberState = sampleState;
    mockState.focusedProject = null;
    mockState.viewMode = "deck";
    const deckHtml = renderToStaticMarkup(<NeedsYouScreen />);
    expect(deckHtml).toContain('data-testid="needs-top-bar"');
    expect(deckHtml).toContain('data-testid="deck-progress-bar"');
    expect(deckHtml).toContain('data-testid="needs-deck-pager"');
    expect(deckHtml).toContain('data-paging="true"');
    expect(deckHtml).toContain('data-testid="vertical-page-rail"');
    expect(deckHtml).toContain('data-testid="thumb-dock-task:t50"');
    expect(deckHtml).toContain("1 / 2");
    expect(deckHtml).not.toContain('data-testid="project-focus-banner"');
    expect(deckHtml).not.toContain('data-testid="header-focus-project"');
  });

  it("supports List view mode and full-height Zeigarnik closure when focused project clears", () => {
    mockState.emberState = sampleState;
    mockState.focusedProject = null;
    mockState.viewMode = "list";
    const listHtml = renderToStaticMarkup(<NeedsYouScreen />);
    expect(listHtml).toContain('data-testid="needs-list-scroll"');
    expect(listHtml).toContain('data-testid="project-block-1"');
    expect(listHtml).toContain('data-testid="project-block-2"');

    // Focused project with 0 open asks triggers full-height Zeigarnik closure card in Deck mode.
    mockState.focusedProject = "3";
    mockState.viewMode = "deck";
    const closureHtml = renderToStaticMarkup(<NeedsYouScreen />);
    expect(closureHtml).toContain('data-testid="project-closure-screen"');
    expect(closureHtml).toContain("3 is clear");
    expect(closureHtml).toContain("Done for now");
    mockState.focusedProject = null;
  });
});
