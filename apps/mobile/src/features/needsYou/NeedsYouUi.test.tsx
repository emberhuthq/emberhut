import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ASSISTANT, taskKey, type Approval, type EmberhutState, type Issue, type Project, type WorkRow } from "@/api";
import { buildNeedsItems } from "./model";
import { NeedsCard } from "./NeedsCard";
import { NeedsYouScreen } from "./NeedsYouScreen";
import { ProjectClosureCard, ProjectFilterBar, ProjectFocusBanner, WeightFilterBar } from "./ProjectFocusChrome";
import { createNeedsUiStore } from "./store";
import { UndoToast } from "./UndoToast";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

vi.mock("react-native", () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 1,
    absoluteFill: {},
  },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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

vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { children?: ReactNode }) => <defs>{children}</defs>,
  LinearGradient: ({ children }: { children?: ReactNode }) => <linearGradient>{children}</linearGradient>,
  Rect: () => <rect />,
  Stop: () => <stop />,
}));

vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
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
  FoldRow: ({ title }: { title: string }) => <div>{title}</div>,
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  ListRow: ({ title }: { title: string }) => <div>{title}</div>,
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
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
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
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 20, left: 0 }),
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
    sel({ needsGrouping: "project", setNeedsGrouping: () => undefined }),
  useNeedsUi: (sel: (s: ReturnType<ReturnType<typeof createNeedsUiStore>["getState"]>) => unknown) => {
    const store = createNeedsUiStore();
    if (mockState.focusedProject) store.getState().enterProjectFocus(mockState.focusedProject, 1);
    return sel(store.getState());
  },
}));

describe("NeedsCard 4 typed gates, 3 risk tiers, and progressive disclosure UI", () => {
  const projects: Project[] = [
    { id: 1, name: "Emberhut", priority: 1, kind: "deliverable", hard: false, status: "active", open: 3, doneWeek: 0, hoursLeft: 0 },
    { id: 2, name: "Launch", priority: 2, kind: "deliverable", hard: false, status: "active", open: 1, doneWeek: 0, hoursLeft: 0 },
  ];

  it("enforces Tier 3 1.2s hold-to-confirm and omits single-tap primary approval button", () => {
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
    const html = renderToStaticMarkup(<NeedsCard item={item} agentName="Ember" />);

    expect(html).toContain('data-testid="tier3-hold-btn"');
    expect(html).toContain("Hold to approve");
    expect(html).toContain("1.2s");
    expect(html).toContain("4.59 EUR");
    expect(html).not.toContain(">Approve</button>");
    expect(html).toContain("Show evidence &amp; details");
  });

  it("renders Tier 2 Approve outbound draft preview and Consequence Preview", () => {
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
      who: "Ember",
      state: "waiting",
      need: "approve",
      action: "Send launch update",
      draft: true,
      checked: "2026-12-04T05:55:00Z",
    };
    const state = { projects, issues: [issue], working: [row] } as unknown as EmberhutState;
    const item = buildNeedsItems(state, new Set(), now).active[0]!;
    const html = renderToStaticMarkup(<NeedsCard item={item} agentName="Nova" />);

    expect(html).toContain("Drafted by Nova");
    expect(html).toContain("Friday beta build is ready for testing.");
    expect(html).toContain("Copies draft to clipboard and sends your approval");
    expect(html).toContain('data-testid="evidence-toggle-task:t41"');
  });

  it("renders Choose option cards with Recommended badge, Take Over handoff, and Verify audit gates", () => {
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

    const chooseHtml = renderToStaticMarkup(<NeedsCard item={built.active.find((i) => i.gate === "choose")!} agentName="Nova" />);
    expect(chooseHtml).toContain("Recommended");
    expect(chooseHtml).toContain("Hearth Squircle");
    expect(chooseHtml).toContain("Confirm · Hearth Squircle");

    const handoffHtml = renderToStaticMarkup(<NeedsCard item={built.active.find((i) => i.gate === "handoff")!} agentName="Nova" />);
    expect(handoffHtml).toContain("Take Over");
    expect(handoffHtml).toContain("Opened console login");

    const verifyHtml = renderToStaticMarkup(<NeedsCard item={built.active.find((i) => i.gate === "verify")!} agentName="Nova" />);
    expect(verifyHtml).toContain("Verify");
    expect(verifyHtml).toContain("Ready to verify");
  });
});

describe("ProjectFilterBar, ProjectFocusBanner, and ProjectClosureCard UI", () => {
  it("renders active-only project pills and parked switcher + closure screen", () => {
    const pillsHtml = renderToStaticMarkup(
      <ProjectFilterBar
        pills={[
          { key: "1", name: "Garden", count: 3, hasBlocking: true, hasToday: true, priority: 1 },
          { key: "2", name: "Studio", count: 1, hasBlocking: false, hasToday: false, priority: 2 },
        ]}
        totalCount={4}
        selectedProject="all"
        focusedProject={null}
        onSelectProject={() => undefined}
      />,
    );
    expect(pillsHtml).toContain("All");
    expect(pillsHtml).toContain("Garden");
    expect(pillsHtml).toContain("Studio");

    const parked = {
      projectCount: 2,
      itemCount: 5,
      projects: [
        { key: "2", name: "Studio", count: 3, hasBlocking: false, hasToday: true, priority: 2 },
        { key: "3", name: "Ops", count: 2, hasBlocking: false, hasToday: false, priority: 3 },
      ],
    };
    const bannerHtml = renderToStaticMarkup(
      <ProjectFocusBanner
        projectName="Garden"
        remainingCount={2}
        initialTotal={3}
        parked={parked}
        onSwitchProject={() => undefined}
        onExitFocus={() => undefined}
      />,
    );
    expect(bannerHtml).toContain("Focus: Garden");
    expect(bannerHtml).toContain("1/3 handled");
    expect(bannerHtml).toContain("2 other projects parked (5)");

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
      />,
    );
    expect(closureHtml).toContain("Garden is clear");
    expect(closureHtml).toContain("Nothing remains blocking Nova in Garden");
    expect(closureHtml).toContain("Continue to next project: Studio (3)");
    expect(closureHtml).toContain("Done for now");
  });

  it("renders WeightFilterBar, UndoToast drain bar, and NeedsYouScreen project-blocked sections", () => {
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

    mockState.emberState = {
      emberName: { name: "Nova", custom: true, at: null },
      projects: [
        { id: 1, name: "Emberhut", priority: 1, kind: "deliverable", hard: false, status: "active", open: 1, doneWeek: 0, hoursLeft: 0 },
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
      ],
    } as unknown as EmberhutState;
    mockState.focusedProject = null;
    const screenHtml = renderToStaticMarkup(<NeedsYouScreen />);
    expect(screenHtml).toContain("Nova");
    expect(screenHtml).toContain("Emberhut");
    expect(screenHtml).toContain('data-testid="project-block-1"');
  });
});
