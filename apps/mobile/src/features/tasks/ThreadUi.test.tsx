import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ASSISTANT, taskKey, type Issue } from "@/api";
import { CircularProgressRing } from "./CircularProgressRing";
import { TaskActionsBar } from "./TaskActionsBar";
import { CompletedJourneyPill, LiveActivityCard, ResultCard } from "./ThreadHero";
import { journeyStops, threadState, type ThreadState } from "./threadState";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

type Props = { children?: ReactNode | ((state: { pressed: boolean }) => ReactNode); testID?: string; accessibilityLabel?: string };

vi.mock("react-native", () => ({
  StyleSheet: { create: <T extends Record<string, unknown>>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  View: ({ children, testID, accessibilityLabel }: Props) => (
    <div data-testid={testID} aria-label={accessibilityLabel}>
      {children as ReactNode}
    </div>
  ),
  Pressable: ({ children, testID, accessibilityLabel }: Props) => (
    <button type="button" data-testid={testID} aria-label={accessibilityLabel}>
      {typeof children === "function" ? children({ pressed: false }) : children}
    </button>
  ),
  Animated: {
    Value: class {},
    loop: () => ({ start: () => undefined, stop: () => undefined }),
    sequence: () => ({}),
    timing: () => ({}),
    View: ({ children }: Props) => <span data-pulse="true">{children as ReactNode}</span>,
  },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true },
}));

vi.mock("react-native-svg", () => {
  const pass = (props: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(props).filter(([k]) => k.startsWith("data-") || k === "stroke" || k === "strokeDashoffset"));
  return {
    default: ({ children, testID, ...rest }: { children?: ReactNode; testID?: string } & Record<string, unknown>) => (
      <svg data-testid={testID} {...pass(rest)}>
        {children}
      </svg>
    ),
    Circle: ({ testID, ...rest }: { testID?: string } & Record<string, unknown>) => <circle data-testid={testID} {...pass(rest)} />,
    Path: ({ testID }: { testID?: string }) => <path data-testid={testID} />,
  };
});

vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ canGoBack: () => false, goBack: () => undefined }) }));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("@/log", () => ({ inBackground: vi.fn() }));
vi.mock("@/services", () => ({ actionsStore: { getState: () => ({}) } }));
vi.mock("@/state/hooks", () => ({
  useActions: (pick: (s: { sending: Set<number>; gone: Set<number> }) => boolean) => pick({ sending: new Set(), gone: new Set() }),
}));
vi.mock("@/features/needsYou/UndoToast", () => ({ useLiftToast: () => () => undefined }));

vi.mock("@/theme", () => ({
  useTheme: () => ({
    scheme: "dark",
    colors: {
      focal: "#6E6CF0",
      statusWarning: "#F5C46B",
      statusWarningBg: "#3A2A10",
      statusWarningText: "#F5C46B",
      borderDefault: "#333333",
      borderHeavy: "#444444",
      textTertiary: "#777777",
      textSecondary: "#AAAAAA",
      surface: "#111111",
      surfaceL1: "#111111",
      controlFill: "#222222",
      border: "#333333",
    },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  }),
}));

vi.mock("@/ui", () => ({
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Chip: ({ label }: { label: string }) => <span data-chip="true">{label}</span>,
  Markdown: ({ text }: { text: string }) => <p data-markdown="true">{text}</p>,
  Button: ({ label, accessibilityLabel }: { label: string; accessibilityLabel?: string }) => (
    <button type="button" aria-label={accessibilityLabel}>
      {label}
    </button>
  ),
  ActionSheet: () => null,
}));

const html = (node: ReactNode) => renderToStaticMarkup(node).replace(/<!-- -->/g, "");

function task(fields: Partial<Issue> = {}): Issue {
  return {
    id: 7,
    key: taskKey(7),
    title: "Ship the redesign",
    owner: ASSISTANT,
    status: "working",
    priority: 2,
    today: false,
    updated: "",
    ...fields,
  };
}

describe("the circular progress ring", () => {
  it("draws done of total as an arc, breathing while it runs", () => {
    const out = html(<CircularProgressRing done={2} total={5} state="running" />);
    expect(out).toContain('data-fraction="0.40"');
    expect(out).toContain('data-pulse="true"');
    expect(out).toContain('stroke="#6E6CF0"');
  });

  it("keeps a sliver at 0/N, turns amber while waiting, and checks once done", () => {
    expect(html(<CircularProgressRing done={0} total={5} state="running" />)).toContain('data-fraction="0.12"');
    const waiting = html(<CircularProgressRing done={1} total={4} state="waiting" />);
    expect(waiting).toContain('stroke="#F5C46B"');
    expect(waiting).not.toContain('data-pulse="true"');
    const done = html(<CircularProgressRing done={5} total={5} state="done" />);
    expect(done).toContain('data-testid="progress-ring-check"');
    expect(done).not.toContain('data-testid="progress-ring-arc"');
  });
});

describe("the task thread's hero", () => {
  const plan = {
    steps: ["done", "done", "doing", "todo", "todo"].map((state, i) => ({ id: i + 1, title: `Step ${i + 1}`, state, updated: "" })),
    summary: { done: 2, total: 5 },
  };

  it("runs as a Live Activity: ring, the step it's on, its meta and the journey to the deliverable", () => {
    const out = html(
      <LiveActivityCard
        state="running"
        done={2}
        total={5}
        headline="Write component tests"
        meta="Step 3 of 5 · 14m elapsed"
        stops={journeyStops(plan, "running")}
        steps={<ol>steps</ol>}
      />,
    );
    expect(out).toContain('data-testid="thread-hero-running"');
    expect(out).toContain("Working now");
    expect(out).toContain("Write component tests");
    expect(out).toContain("Step 3 of 5 · 14m elapsed");
    expect(out).toContain('data-testid="journey-track"');
    expect(out).toContain('data-testid="journey-stop-now"');
    expect(out).toContain("Show all 5 steps");
    expect(out).not.toContain("Starting");
  });

  it("puts the result first once ready: a one-line finished journey, then what it came to", () => {
    const pill = html(<CompletedJourneyPill done={5} total={5} state="ready" />);
    expect(pill).toContain("5/5 steps completed");
    expect(pill).toContain("Show steps &amp; trace");
    const result = html(
      <ResultCard
        text={"Draft is ready.\n- [confirm] the launch date"}
        callouts={["the launch date"]}
        files={[{ id: 1, kind: "link", name: "Pull request", url: "https://example.com/pull/1", at: "" }]}
        onOpenFile={() => undefined}
      />,
    );
    expect(result).toContain('data-testid="thread-result"');
    expect(result).toContain("Draft is ready.");
    expect(result).toContain('data-testid="thread-callout"');
    expect(result).toContain("Open");
    expect(result).toContain("Copy");
  });
});

describe("the state-gated actions", () => {
  const bar = (t: Issue, state: ThreadState) =>
    html(
      <TaskActionsBar
        task={t}
        issues={[t]}
        decision={null}
        answersInPage={false}
        state={state}
        onStop={() => undefined}
        onMore={() => undefined}
      />,
    );

  it("offers Stop only while it really runs, never over a finished plan", () => {
    const live = task({ live: { state: "running", alarm: false }, plan: { done: 3, total: 5 } });
    expect(threadState(live)).toBe("running");
    const running = bar(live, threadState(live));
    expect(running).toContain(">Stop<");
    expect(running).not.toContain("Mark done");

    const finished = task({ live: { state: "running", alarm: false }, plan: { done: 5, total: 5 } });
    const ready = bar(finished, threadState(finished));
    expect(ready).not.toContain(">Stop<");
    expect(ready).toContain("Mark done");
  });

  it("keeps one main action and the rest behind …, with no Not now on the assistant's work", () => {
    const out = bar(task({ status: "todo" }), "ready");
    expect(out).toContain("Mark done");
    expect(out).toContain('aria-label="More actions"');
    expect(out).not.toContain("Not now");
    expect(out).not.toContain("Archive");
    expect(bar(task({ status: "done" }), "done")).toContain("Reopen");
  });
});
