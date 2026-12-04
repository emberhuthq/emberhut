import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ASSISTANT, OWNER, taskKey, type Issue, type Plan } from "@/api";
import { AgentStatusBanner, LocusBar, NeedsSummaryRow } from "./LocusBar";
import { PlanHeader } from "./PlanHeader";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

vi.mock("react-native", () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 1,
  },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>,
  Pressable: ({ children, testID, accessibilityLabel }: { children?: ReactNode; testID?: string; accessibilityLabel?: string }) => (
    <button type="button" data-testid={testID} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, isError: false }),
}));

vi.mock("@/features/sessions/moveToTask", () => ({
  isMovable: () => false,
}));

vi.mock("@/features/sessions/SessionMenu", () => ({
  useMoveToTask: () => undefined,
  useSessionMenu: () => ({ press: {}, sheet: null }),
}));

vi.mock("./useMinute", () => ({
  useMinute: () => new Date("2026-12-04T06:00:00Z"),
}));

vi.mock("./PlanMarks", () => ({
  SegmentBar: () => <div data-segment-bar="true" />,
  TaskLead: () => <span data-task-lead="true" />,
}));

vi.mock("@/services", () => ({
  api: { tasks: { message: vi.fn(async () => ({ ok: true })) } },
}));

vi.mock("@/theme", () => ({
  minTap: 44,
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
      danger: "#F87171",
      warning: "#F59E0B",
      done: "#4ADE80",
      needsYou: "#818CF8",
      running: "#F59E0B",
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
  Chip: ({ label }: { label: string }) => <span data-chip={label}>{label}</span>,
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

describe("Tasks Locus of Control UI components", () => {
  it("renders All, My Tasks, and With <AgentName> segments with tabular counts", () => {
    const html = renderToStaticMarkup(
      <LocusBar
        locus="agent"
        agentName="Nova"
        counts={{ all: 9, mine: 4, agent: 5, runningAgent: 2, needsYou: 3 }}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="locus-tab-all"');
    expect(html).toContain('data-testid="locus-tab-mine"');
    expect(html).toContain('data-testid="locus-tab-agent"');
    expect(html).toContain("My Tasks");
    expect(html).toContain("With Nova");
    expect(html).toContain(">4<");
    expect(html).toContain(">5<");
  });

  it("renders NeedsSummaryRow and AgentStatusBanner cleanly", () => {
    const summaryHtml = renderToStaticMarkup(
      <NeedsSummaryRow
        needs={{ total: 5, later: 2, parts: { tasks: 3, subtasks: 0, sessions: 1, approvals: 1 } }}
        onPress={() => undefined}
      />,
    );
    expect(summaryHtml).toContain("5 need you · 2 later");
    expect(summaryHtml).toContain("3 tasks · 1 session · 1 approval");

    const bannerHtml = renderToStaticMarkup(
      <AgentStatusBanner agentName="Ember" openCount={4} runningCount={2} needsCount={1} onOpenNeeds={() => undefined} />,
    );
    expect(bannerHtml).toContain("With Ember");
    expect(bannerHtml).toContain("2 running · 4 open");
    expect(bannerHtml).toContain("1 needs you");
  });

  it("renders PlanHeader Owner locus badge for My Task and With <AgentName> + Needs you", () => {
    const plan: Plan = {
      steps: [],
      summary: { done: 0, total: 2, current: { id: 1, title: "Inspect", state: "doing" } },
    };
    const ownerTask: Issue = {
      id: 10,
      key: taskKey(10),
      title: "Sign renewal",
      owner: OWNER,
      status: "todo",
      priority: 1,
      today: true,
      updated: "2026-12-04T05:00:00Z",
    };
    const ownerHtml = renderToStaticMarkup(
      <PlanHeader task={ownerTask} plan={plan} sessions={[]} runs={[]} watched={[]} agentName="Nova" />,
    );
    expect(ownerHtml).toContain("My Task");

    const agentTask: Issue = {
      id: 11,
      key: taskKey(11),
      title: "Publish release",
      owner: ASSISTANT,
      status: "waiting",
      action: "Confirm release notes",
      priority: 1,
      today: true,
      updated: "2026-12-04T05:00:00Z",
    };
    const agentHtml = renderToStaticMarkup(
      <PlanHeader task={agentTask} plan={plan} sessions={[]} runs={[]} watched={[]} agentName="Nova" />,
    );
    expect(agentHtml).toContain("With Nova");
    expect(agentHtml).toContain("Needs you");
  });
});
