import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ASSISTANT, taskKey, type Issue, type Plan, type PlanStep } from "@/api";
import { PlanChecklist } from "./PlanChecklist";
import { TaskLead } from "./PlanMarks";
import { countLine, planSegments } from "./planView";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

vi.mock("react-native", () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 1,
  },
  View: ({
    children,
    testID,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityLabel?: string;
    accessibilityRole?: string;
  }) => (
    <div data-testid={testID} aria-label={accessibilityLabel} role={accessibilityRole}>
      {children}
    </div>
  ),
  Pressable: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) => (
    <button type="button" aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  Animated: {
    Value: class {
      interpolate() {
        return "0deg";
      }
    },
    loop: () => ({ start: () => undefined, stop: () => undefined }),
    timing: () => ({}),
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  },
  Easing: { linear: (v: number) => v },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove: () => undefined }),
  },
  Linking: { openURL: vi.fn(async () => undefined) },
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@/log", () => ({
  inBackground: vi.fn(),
}));

vi.mock("@/theme", () => ({
  useTheme: () => ({
    scheme: "light",
    colors: {
      background: "#FFFFFF",
      surface: "#F8FAFC",
      surfaceRaised: "#FFFFFF",
      border: "#CBD5E1",
      text: "#0F172A",
      textSecondary: "#475569",
      textTertiary: "#94A3B8",
      accent: "#E0501E",
      danger: "#DC2626",
      warning: "#D97706",
      done: "#059669",
      needsYou: "#E0501E",
      running: "#2563EB",
      info: "#2563EB",
    },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  }),
}));

vi.mock("@/ui", () => ({
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  SectionHeading: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

function makeStep(id: number, state: string, fields: Partial<PlanStep> = {}): PlanStep {
  return { id, title: `Step ${id}`, state, updated: "2026-12-03T10:00:00Z", ...fields };
}

function makeTask(id: number, fields: Partial<Issue> = {}): Issue {
  return { id, key: taskKey(id), title: `Task ${id}`, owner: ASSISTANT, status: "todo", priority: 0, today: false, updated: "", ...fields };
}

describe("PlanChecklist and TaskLead live-state gating", () => {
  const staleStarted = new Date(Date.now() - 107 * 3_600_000 - 35 * 60_000).toISOString();
  const recentStarted = new Date(Date.now() - 8 * 60_000).toISOString();

  const nestedPlan: Plan = {
    steps: [
      makeStep(1, "doing", { title: "Phase 1", started: staleStarted }),
      makeStep(2, "done", { parent: 1 }),
      makeStep(3, "done", { parent: 1 }),
      makeStep(4, "done", { parent: 1 }),
      makeStep(5, "done", { parent: 1 }),
      makeStep(6, "doing", { parent: 1, title: "Active leaf", note: "Building widgets", started: recentStarted }),
      makeStep(7, "todo", { parent: 1 }),
      makeStep(8, "todo", { title: "Phase 2" }),
      makeStep(9, "todo", { parent: 8 }),
      makeStep(10, "todo", { parent: 8 }),
      makeStep(11, "todo", { parent: 8 }),
    ],
    summary: { done: 4, total: 9, current: { id: 6, title: "Active leaf", state: "doing" } },
  };

  it("renders active indicator and elapsed timer when task is live running", () => {
    const html = renderToStaticMarkup(<PlanChecklist plan={nestedPlan} running />);
    expect(html).toContain('data-testid="plan-step-active-6"');
    expect(html).toContain("Now: Building widgets");
    expect(html).toContain("so far");

    const leadHtml = renderToStaticMarkup(<TaskLead task={makeTask(1, { status: "working", live: { state: "running", alarm: false } })} />);
    expect(leadHtml).toContain('data-testid="plan-spinner"');
  });

  it("suppresses spinners, active highlights, and elapsed timers when waiting, done, canceled, or idle with a stale doing step", () => {
    const stalePlan: Plan = {
      steps: [makeStep(1, "done"), makeStep(2, "doing", { title: "Stale step", note: "Waiting on review", started: staleStarted })],
      summary: { done: 1, total: 2, current: { id: 2, title: "Stale step", state: "doing" } },
    };

    const checklistHtml = renderToStaticMarkup(<PlanChecklist plan={stalePlan} running={false} />);
    expect(checklistHtml).not.toContain("plan-step-active-");
    expect(checklistHtml).not.toContain("plan-spinner");
    expect(checklistHtml).not.toContain("Now:");
    expect(checklistHtml).not.toContain("so far");
    expect(checklistHtml).not.toContain("107h");
    expect(checklistHtml).toContain('data-testid="plan-step-paused-2"');
    expect(checklistHtml).toContain('data-icon="pause-circle-outline"');
    expect(checklistHtml).toContain("Stale step, paused");

    for (const task of [
      makeTask(2, { status: "waiting", live: { state: "waiting", alarm: false } }),
      makeTask(3, { status: "done", live: { state: "running", alarm: false } }),
      makeTask(4, { status: "canceled", live: { state: "running", alarm: false } }),
      makeTask(5, { status: "todo", live: { state: "idle", alarm: false } }),
    ]) {
      const leadHtml = renderToStaticMarkup(<TaskLead task={task} />);
      expect(leadHtml).not.toContain("plan-spinner");
    }
  });

  it("matches leaf-step counts and renders zero active segments when paused", () => {
    expect(countLine(nestedPlan)).toBe("4 of 9 done");
    const segments = planSegments(nestedPlan, false);
    expect(segments).toHaveLength(9);
    expect(segments).not.toContain("doing");
  });
});
